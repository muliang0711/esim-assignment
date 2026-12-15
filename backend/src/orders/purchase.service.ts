import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  ProviderClient,
  ProviderError,
} from '../integrations/provider.client.js';
import { ProviderEventsService } from './provider-events.service.js';
import {
  classify,
  delays,
  leaseSeconds,
  lookupDelay,
  type Work,
} from './retry-policy.js';

interface Claim {
  id: string;
  leaseToken: string;
  retryCount: number;
  lookupCount: number;
  providerOrderNo: string | null;
  idempotencyKey: string;
  productCode: string;
}

@Injectable()
export class PurchaseService {
  constructor(
    private readonly db: PrismaService,
    private readonly provider: ProviderClient,
    private readonly events: ProviderEventsService,
  ) {}

  // A single statement commits the claim before calling the provider. nextRetryAt
  // doubles as a lease expiry so abandoned work becomes eligible after a crash.
  private async claim(work: Work, orderId?: string) {
    const token = randomUUID();
    const scope = orderId
      ? Prisma.sql`AND i."orderId"=${orderId}::uuid`
      : Prisma.empty;
    const [row] = await this.db.$queryRaw<Claim[]>`
 WITH candidate AS (
 SELECT u.id,i."productCode" FROM "EsimUnit" u
 JOIN "OrderItem" i ON i.id=u."orderItemId"
 WHERE u.status=${work}::"UnitStatus"
 AND (u."deliveryBlockedAt" IS NULL OR u.status='PROCESSING')
 AND (u."nextRetryAt" IS NULL OR u."nextRetryAt" <= NOW() AT TIME ZONE 'UTC') ${scope}
 ORDER BY u."nextRetryAt" NULLS FIRST,u.id
 LIMIT 1 FOR UPDATE OF u SKIP LOCKED
 )
 UPDATE "EsimUnit" u SET "leaseToken"=${token}::uuid,
 "lastAttemptAt"=NOW() AT TIME ZONE 'UTC',
 "updatedAt"=NOW() AT TIME ZONE 'UTC',
 "nextRetryAt"=(NOW() AT TIME ZONE 'UTC')+make_interval(secs=>${leaseSeconds}::int)
 FROM candidate c WHERE u.id=c.id
 RETURNING u.id,u."leaseToken",u."retryCount",u."lookupCount",u."providerOrderNo",u."idempotencyKey",c."productCode"`;
    return row;
  }

  async run(work: Work, orderId?: string) {
    const limit = orderId ? 100 : 10;
    for (let i = 0; i < limit; i++) {
      const unit = await this.claim(work, orderId);
      if (!unit) break;
      await this.execute(work, unit);
    }
  }

  private async execute(work: Work, unit: Claim) {
    const where = { id: unit.id, leaseToken: unit.leaseToken, status: work };
    const save = (data: Prisma.EsimUnitUpdateManyMutationInput) =>
      this.db.esimUnit.updateMany({
        where,
        data: { leaseToken: null, nextRetryAt: null, ...data },
      });
    const purchase = work === 'PENDING';
    const attempts = purchase ? unit.retryCount : unit.lookupCount;
    // A stale claim or a refund while refreshing credentials must not submit a new purchase.
    const active = async () =>
      !!(await this.db.esimUnit.findFirst({
        where: { ...where, ...(purchase ? { deliveryBlockedAt: null } : {}) },
        select: { id: true },
      }));
    let problem: unknown;
    try {
      if (purchase) {
        const request = {
          idempotencyKey: unit.idempotencyKey,
          channelOrderNo: unit.id,
          productCode: unit.productCode,
        };
        const response = await this.authorized(async () => {
          if (!(await active())) return null;
          return this.provider.createOrder(request);
        });
        if (!response) return;
        if (!response.orderNo) throw new ProviderError('MISSING_REFERENCE');
        return await save({
          status: 'PROCESSING',
          providerOrderNo: response.orderNo,
          lastError: null,
          nextRetryAt: new Date(Date.now() + lookupDelay * 1000),
        });
      }
      if (!unit.providerOrderNo)
        return await save({
          status: 'MANUAL_REVIEW',
          lastError: 'MISSING_REFERENCE',
        });
      const result = await this.authorized(() =>
        this.provider.findOrder(
          unit.providerOrderNo!,
          unit.id,
          unit.idempotencyKey,
        ),
      );
      if (result.status === 'ISSUED' || result.status === 'FAILED') {
        await this.events.reconcile(unit.id, unit.leaseToken, result);
        return;
      }
      problem = new ProviderError(result.status);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) throw error;
      problem = error;
    }
    const { code, action } = classify(problem, work);
    if (action === 'FAIL')
      return save({ status: 'FAILED', failureCode: code, lastError: code });
    if (action === 'REVIEW' || attempts >= delays.length)
      return save({ status: 'MANUAL_REVIEW', lastError: code });
    return save({
      lastError: code,
      nextRetryAt: new Date(Date.now() + delays[attempts] * 1000),
      ...(purchase
        ? { retryCount: { increment: 1 } }
        : { lookupCount: { increment: 1 } }),
    });
  }

  private async authorized<T>(call: () => Promise<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ProviderError('TIMEOUT')), 10000);
    });
    try {
      return await Promise.race([this.withRefresh(call), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async withRefresh<T>(call: () => Promise<T>) {
    try {
      return await call();
    } catch (error) {
      if (
        !(error instanceof ProviderError) ||
        !['2003', '2004'].includes(error.code)
      )
        throw error;
      await this.provider.refreshToken();
      return call();
    }
  }
}

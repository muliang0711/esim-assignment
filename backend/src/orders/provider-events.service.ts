import { mockProfile, type Lookup } from '../integrations/provider.client.js';
import type { EsimUnit, Prisma } from '../generated/prisma/client.js';
import { applyUsage } from './usage-events.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createCipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service.js';

export function signature(body: Record<string, unknown>, secret: string) {
  const parts: string[] = [];
  function flatten(value: unknown, path: string) {
    if (value === null || value === undefined || value === '') return;
    if (typeof value === 'object') {
      for (const [key, child] of Object.entries(value))
        flatten(child, path + '.' + key);
    } else parts.push(path + String(value));
  }
  for (const [key, value] of Object.entries(body))
    if (key !== 'sign') flatten(value, key);
  return createHash('md5')
    .update(secret + parts.sort().join('') + secret)
    .digest('hex');
}
const envelope = z.object({
  code: z.string().min(1),
  data: z.object({
    eventType: z.int(),
    data: z.unknown().optional(),
    idempotencyKey: z.string().optional(),
    orderInfo: z
      .object({
        orderNo: z.string().optional(),
        channelOrderNo: z.string().optional(),
        iccid: z.string().optional(),
        qrCode: z.string().optional(),
      })
      .nullish(),
  }),
});
const ack = { code: '0000', msg: 'success' };
@Injectable()
export class ProviderEventsService {
  constructor(private readonly db: PrismaService) {}
  private get secret() {
    const value = process.env.PROVIDER_WEBHOOK_SECRET;
    if (!value) throw new Error('Missing PROVIDER_WEBHOOK_SECRET');
    return value;
  }
  private encrypt(lpa: string, unitId: string) {
    const key = Buffer.from(process.env.QR_ENCRYPTION_KEY ?? '', 'hex');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(unitId));
    const encrypted = Buffer.concat([
      cipher.update(lpa, 'utf8'),
      cipher.final(),
    ]);
    return [iv, cipher.getAuthTag(), encrypted]
      .map((b) => b.toString('base64'))
      .join('.');
  }
  async receive(raw: unknown) {
    const body = z.record(z.string(), z.unknown()).parse(raw);
    const sign = body.sign;
    if (
      typeof sign !== 'string' ||
      !/^[a-f0-9]{32}$/.test(sign) ||
      !timingSafeEqual(
        Buffer.from(sign),
        Buffer.from(signature(body, this.secret)),
      )
    )
      throw new UnauthorizedException('Invalid provider signature');
    const event = envelope.safeParse(body);
    if (!event.success) throw new BadRequestException('Invalid provider event');
    const { code, data } = event.data;
    const { eventType, idempotencyKey, orderInfo } = data;
    const eventKey = createHash('sha256').update(sign).digest('hex');
    await this.db.$transaction(
      async (tx) => {
        const created = await tx.webhookEvent.createMany({
          data: [
            {
              eventKey,
              eventType,
              code,
              providerKey: idempotencyKey,
              outcome: 'IGNORED',
            },
          ],
          skipDuplicates: true,
        });
        if (!created.count) return;
        if ((eventType === 4 || eventType === 5) && code === '0000') {
          const outcome = await applyUsage(tx, eventType, data.data);
          await tx.webhookEvent.update({
            where: { eventKey },
            data: outcome,
          });
          return;
        }
        if (eventType !== 1) return;
        if (idempotencyKey)
          await tx.$executeRaw`SELECT id FROM "EsimUnit" WHERE "idempotencyKey"=${idempotencyKey} FOR UPDATE`;
        const unit = idempotencyKey
          ? await tx.esimUnit.findUnique({ where: { idempotencyKey } })
          : null;
        const mark = (outcome: string) =>
          tx.webhookEvent.update({
            where: { eventKey },
            data: { outcome, esimUnitId: unit?.id },
          });
        if (!unit) return mark('UNKNOWN');
        if (
          (orderInfo?.orderNo &&
            unit.providerOrderNo &&
            unit.providerOrderNo !== orderInfo.orderNo) ||
          (orderInfo?.channelOrderNo && orderInfo.channelOrderNo !== unit.id)
        )
          return mark('MISMATCH');
        if (
          code === '0000' &&
          (!orderInfo?.iccid || !orderInfo.qrCode || !orderInfo.orderNo)
        )
          throw new BadRequestException('Missing issued eSIM data');
        const applied = await this.finish(
          tx,
          unit,
          code === '0000'
            ? {
                status: 'ISSUED',
                iccid: orderInfo!.iccid!,
                qrCode: orderInfo!.qrCode!,
              }
            : { status: 'FAILED', code },
          orderInfo?.orderNo,
        );
        if (!applied) return mark('DUPLICATE');
        await mark('PROCESSED');
      },
      { timeout: 7000, maxWait: 1500 },
    );
    return ack;
  }
  async reconcile(
    id: string,
    leaseToken: string,
    result: Extract<Lookup, { status: 'ISSUED' | 'FAILED' }>,
  ) {
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "EsimUnit" WHERE id=${id}::uuid FOR UPDATE`;
      const unit = await tx.esimUnit.findFirst({
        where: { id, leaseToken, status: 'PROCESSING' },
      });
      if (unit) await this.finish(tx, unit, result);
    });
  }

  // Webhooks and lookups use the same locked transition and delivery receipt.
  private async finish(
    tx: Prisma.TransactionClient,
    unit: EsimUnit,
    result: Extract<Lookup, { status: 'ISSUED' | 'FAILED' }>,
    orderNo?: string,
  ) {
    if (unit.status === 'ISSUED' || unit.status === 'FAILED') return false;
    const common = {
      nextRetryAt: null,
      leaseToken: null,
      lastError: null,
      providerOrderNo: orderNo ?? unit.providerOrderNo,
    };
    await tx.esimUnit.update({
      where: { id: unit.id },
      data:
        result.status === 'ISSUED'
          ? {
              ...common,
              status: 'ISSUED',
              iccid: result.iccid,
              usageStatus:
                unit.usageStatus === 'UNKNOWN'
                  ? 'NOT_ACTIVATED'
                  : unit.usageStatus,
              encryptedQrCode: unit.deliveryBlockedAt
                ? null
                : this.encrypt(result.qrCode, unit.id),
            }
          : { ...common, status: 'FAILED', failureCode: result.code },
    });
    if (result.status === 'ISSUED' && !unit.deliveryBlockedAt)
      await tx.delivery.create({ data: { esimUnitId: unit.id } });
    return true;
  }
  async simulateUsage(id: string, orderStatus: string) {
    const unit = await this.db.esimUnit.findUnique({ where: { id } });
    if (!unit) throw new NotFoundException('Unit not found');
    if (!unit.providerOrderNo || unit.status !== 'ISSUED')
      throw new ConflictException('Unit not issued');
    const timestamp = new Date().toISOString();
    const payload = {
      code: '0000',
      timestamp,
      data: {
        eventType: 5,
        data: [
          {
            orderNo: unit.providerOrderNo,
            orderStatus,
            statusChangeTime: timestamp,
          },
        ],
      },
    };
    return this.receive({ ...payload, sign: signature(payload, this.secret) });
  }
  async simulate(id: string, success: boolean) {
    const unit = await this.db.esimUnit.findUnique({ where: { id } });
    if (!unit) throw new NotFoundException('Unit not found');
    if (!unit.providerOrderNo)
      throw new ConflictException('Purchase not submitted yet');
    const payload = {
      code: success ? '0000' : '5044',
      timestamp: new Date().toISOString().slice(0, 19) + 'Z',
      data: {
        eventType: 1,
        businessType: 'ESIM',
        idempotencyKey: unit.idempotencyKey,
        orderInfo: {
          orderNo: unit.providerOrderNo,
          channelOrderNo: id,
          ...(success ? mockProfile(id) : {}),
        },
      },
    };
    return this.receive({ ...payload, sign: signature(payload, this.secret) });
  }
}

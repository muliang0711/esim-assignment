import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Channel } from '../generated/prisma/client.js';
import {
  RefundPolicyService,
  type Request,
  type Action,
} from './refund-policy.service.js';

@Injectable()
export class RefundsService {
  constructor(
    private readonly db: PrismaService,
    private readonly policy: RefundPolicyService,
  ) {}
  request(channel: Channel, input: Request) {
    return this.db.$transaction(async (tx) => {
      const { esimUnitId, externalRefundId } = input;
      await tx.$executeRaw`SELECT id FROM "EsimUnit" WHERE id=${esimUnitId}::uuid FOR UPDATE`;
      const unit = await tx.esimUnit.findUnique({
        where: { id: esimUnitId },
        include: { orderItem: { include: { order: true } }, refunds: true },
      });
      if (!unit || unit.orderItem.order.channel !== channel)
        throw new NotFoundException('Unit not found on this channel');
      const existing = unit.refunds.find(
        (r) => r.externalRefundId === externalRefundId,
      );
      if (existing) {
        if (
          existing.reason !== input.reason ||
          !existing.buyerRefundMyr.eq(input.buyerRefundMyr)
        )
          throw new ConflictException(
            'Refund reference reused with different details',
          );
        return existing;
      }
      if (unit.refunds.some((r) => r.status !== 'REJECTED'))
        throw new ConflictException('Unit already has a refund');
      this.policy.validateAmount(
        input.buyerRefundMyr,
        unit.orderItem.unitPrice,
      );
      return tx.refund.create({
        data: { ...input, channel, usageStatus: unit.usageStatus },
      });
    });
  }
  list() {
    return this.db.refund.findMany({ orderBy: { requestedAt: 'desc' } });
  }
  async get(id: string) {
    const refund = await this.db.refund.findUnique({
      where: { id },
      include: {
        esimUnit: {
          select: {
            usageStatus: true,
            activatedAt: true,
            deliveryBlockedAt: true,
            orderItem: {
              select: { orderId: true, sku: true, unitPrice: true },
            },
          },
        },
      },
    });
    if (!refund) throw new NotFoundException('Refund not found');
    return refund;
  }
  change(id: string, action: Action) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "Refund" WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.refund.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Refund not found');
      const data = this.policy.transition(row, action);
      if (!data) return row;
      if (action === 'approve') {
        const { esimUnitId } = row;
        const blockedAt = new Date();
        await tx.esimUnit.update({
          where: { id: esimUnitId },
          data: { deliveryBlockedAt: blockedAt, encryptedQrCode: null },
        });
        // Cancel queued purchases. An active request may already be in flight,
        // so retain its token until it returns or a provider event resolves it.
        await tx.esimUnit.updateMany({
          where: { id: esimUnitId, status: 'PENDING', leaseToken: null },
          data: { nextRetryAt: null },
        });
        await tx.delivery.updateMany({
          where: { esimUnitId },
          data: { revokedAt: blockedAt },
        });
      }
      return tx.refund.update({ where: { id }, data });
    });
  }
}

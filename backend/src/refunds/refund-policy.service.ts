import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type Refund } from '../generated/prisma/client.js';
import { z } from 'zod';

const money = z
  .number()
  .nonnegative()
  .lte(Number.MAX_SAFE_INTEGER / 100)
  .multipleOf(0.01);
export const refundRequest = z.strictObject({
  externalRefundId: z.string().trim().min(1).max(100),
  esimUnitId: z.uuid(),
  reason: z.string().trim().min(1).max(1000),
  buyerRefundMyr: money.positive(),
});
export const creditRequest = z.strictObject({
  providerCreditUsd: money,
  exchangeRate: z.number().positive().lt(1e8).multipleOf(0.000001),
});
export type Request = z.infer<typeof refundRequest>;
export type Credit = z.infer<typeof creditRequest>;
export type Action = 'approve' | 'reject' | 'complete' | Credit;

@Injectable()
export class RefundPolicyService {
  validateAmount(amount: number, paid: Prisma.Decimal) {
    if (new Prisma.Decimal(amount).gt(paid))
      throw new UnprocessableEntityException(
        'Refund exceeds the unit price paid',
      );
  }
  // An identical retry is a no-op, including approval replayed after completion.
  transition(row: Refund, action: Action): Prisma.RefundUpdateInput | null {
    const now = new Date();
    const approved = row.status === 'APPROVED' || row.status === 'COMPLETED';
    if (action === 'approve') {
      if (approved) return null;
      if (row.status === 'REQUESTED')
        return {
          status: 'APPROVED',
          approvedAt: now,
          providerCreditStatus: 'PENDING',
        };
    } else if (action === 'reject') {
      if (row.status === 'REJECTED') return null;
      if (row.status === 'REQUESTED')
        return { status: 'REJECTED', rejectedAt: now };
    } else if (action === 'complete') {
      if (row.status === 'COMPLETED') return null;
      if (row.status === 'APPROVED')
        return { status: 'COMPLETED', completedAt: now };
    } else if (approved) {
      if (row.providerCreditStatus === 'RECORDED') {
        if (
          row.providerCreditUsd?.eq(action.providerCreditUsd) &&
          row.creditExchangeRate?.eq(action.exchangeRate)
        )
          return null;
        throw new ConflictException('Provider credit already recorded');
      }
      return {
        providerCreditUsd: action.providerCreditUsd,
        creditExchangeRate: action.exchangeRate,
        providerCreditStatus: 'RECORDED',
        creditedAt: now,
      };
    }
    throw new ConflictException('Invalid refund transition from ' + row.status);
  }
}

import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service.js';
import { Channel, Prisma } from '../generated/prisma/client.js';
import { financialFields, profit, summarize } from './profit.js';

const amount = z
  .number()
  .min(-Number.MAX_SAFE_INTEGER / 100)
  .max(Number.MAX_SAFE_INTEGER / 100)
  .multipleOf(0.01);
export const settlementInput = z.strictObject({
  referenceId: z.string().trim().min(1).max(120),
  netAmountMyr: amount,
  platformFeeMyr: amount.nonnegative().optional(),
  includedRefundMyr: amount.nonnegative().default(0),
  settledAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
});
export const filters = z
  .strictObject({
    channel: z.enum(Channel).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, 'from must not follow to');

type Filter = z.infer<typeof filters>;
export function orderFilter({
  from,
  to,
  channel,
}: Filter): Prisma.OrderWhereInput {
  const midnight = (day: string) => new Date(day + 'T00:00:00+08:00');
  return {
    channel,
    createdAt: {
      gte: from ? midnight(from) : undefined,
      lt: to ? new Date(midnight(to).getTime() + 86400000) : undefined,
    },
  };
}
@Injectable()
export class ReportsService {
  constructor(private readonly db: PrismaService) {}
  async record(orderId: string, input: z.infer<typeof settlementInput>) {
    return this.db.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: { channel: true, totalAmount: true },
      });
      if (!order) throw new NotFoundException('Order not found');
      const { channel } = order;
      if (order.totalAmount.lt(input.includedRefundMyr))
        throw new UnprocessableEntityException(
          'Included refunds exceed original order total',
        );
      const key = { channel, referenceId: input.referenceId };
      // The two unique keys serialize concurrent references and effective times.
      await tx.settlement.createMany({
        data: [{ ...input, channel, orderId }],
        skipDuplicates: true,
      });
      const row = await tx.settlement.findUnique({
        where: { channel_referenceId: key },
      });
      if (
        !row ||
        row.orderId !== orderId ||
        !row.netAmountMyr.eq(input.netAmountMyr) ||
        (row.platformFeeMyr === null
          ? input.platformFeeMyr !== undefined
          : input.platformFeeMyr === undefined ||
            !row.platformFeeMyr.eq(input.platformFeeMyr)) ||
        !row.includedRefundMyr.eq(input.includedRefundMyr) ||
        row.settledAt.getTime() !== input.settledAt.getTime()
      )
        throw new ConflictException(
          'Conflicting settlement reference or timestamp',
        );
      return row;
    });
  }
  async detail(id: string) {
    const row = await this.db.order.findUnique({
      where: { id },
      select: financialFields,
    });
    if (!row) throw new NotFoundException('Order not found');
    return profit(row);
  }
  async orders(query: Filter) {
    const orders = await this.db.order.findMany({
      where: orderFilter(query),
      select: financialFields,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return orders.map(profit);
  }
  async report(query: Filter) {
    const rows = await this.orders(query);
    const channels = query.channel ? [query.channel] : Object.values(Channel);
    return {
      currency: 'MYR',
      timeZone: 'Asia/Kuala_Lumpur',
      filters: query,
      amountsInclude: 'FINAL orders only',
      channels: channels.map((channel) => ({
        channel,
        ...summarize(rows.filter((r) => r.channel === channel)),
      })),
      total: summarize(rows),
    };
  }
}

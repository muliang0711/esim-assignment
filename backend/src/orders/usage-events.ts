import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, UsageStatus } from '../generated/prisma/client.js';

const entry = z.object({
  iccid: z.string().min(1).optional(),
  orderNo: z.string().min(1).optional(),
  state: z.string().optional(),
  orderStatus: z.string().optional(),
  updateTime: z.iso.datetime().optional(),
  statusChangeTime: z.iso.datetime().optional(),
});
const profile: Record<string, UsageStatus> = {
  Installed: 'INSTALLED',
  Enabled: 'INSTALLED',
  Released: 'NOT_ACTIVATED',
};
const plan: Record<string, UsageStatus> = {
  NOTACTIVE: 'NOT_ACTIVATED',
  ACTIVATED: 'ACTIVATED',
  INUSE: 'IN_USE',
  USED: 'IN_USE',
  EXPIRED: 'EXPIRED',
};

export async function applyUsage(
  tx: Prisma.TransactionClient,
  type: number,
  raw: unknown,
) {
  const batch = z.array(entry).nonempty().safeParse(raw);
  if (!batch.success)
    throw new BadRequestException('Invalid provider status batch');
  const matched = new Set<string>();
  for (const item of batch.data) {
    const name = type === 4 ? item.state : item.orderStatus;
    const map = type === 4 ? profile : plan;
    if (!name || !Object.hasOwn(map, name)) continue;
    const time = type === 4 ? item.updateTime : item.statusChangeTime;
    if (!time || (!item.iccid && !item.orderNo))
      throw new BadRequestException('Missing unit reference or time');
    const at = new Date(time);
    const status = map[name];
    const where: Prisma.EsimUnitWhereInput = {
      iccid: item.iccid,
      providerOrderNo: item.orderNo,
    };
    // Installation alone is not evidence of carrier activation.
    if (type === 4)
      where.usageStatus = { in: ['UNKNOWN', 'NOT_ACTIVATED', 'INSTALLED'] };
    const updated = await tx.esimUnit.updateManyAndReturn({
      select: { id: true },
      where: {
        ...where,
        OR: [{ usageUpdatedAt: null }, { usageUpdatedAt: { lte: at } }],
      },
      data: { usageStatus: status, usageUpdatedAt: at },
    });
    for (const unit of updated) matched.add(unit.id);
    if (updated.length && (status === 'ACTIVATED' || status === 'IN_USE')) {
      await tx.esimUnit.updateMany({
        where: { ...where, activatedAt: null },
        data: { activatedAt: at },
      });
    }
  }
  return {
    outcome: matched.size ? 'PROCESSED' : 'UNMATCHED_OR_STALE',
    esimUnitId: matched.size === 1 ? [...matched][0] : null,
  };
}

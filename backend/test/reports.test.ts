import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/database/prisma.service.js';
import {
  profit,
  summarize,
  type FinancialOrder,
} from '../src/reports/profit.js';
import {
  filters,
  orderFilter,
  ReportsService,
  settlementInput,
} from '../src/reports/reports.service.js';

const D = Prisma.Decimal;
const date = new Date('2026-12-14T01:00:00Z');
function fixture(): FinancialOrder {
  return {
    id: 'o',
    channel: 'SHOPEE',
    externalOrderId: 'a',
    createdAt: date,
    totalAmount: new D(100),
    settlements: [
      {
        id: 's',
        orderId: 'o',
        channel: 'SHOPEE',
        referenceId: 'ref',
        settledAt: date,
        recordedAt: date,
        netAmountMyr: new D(92),
        platformFeeMyr: new D(8),
        includedRefundMyr: new D(0),
      },
    ],
    items: [
      {
        units: [
          {
            costUsd: new D(15),
            exchangeRate: new D(4),
            status: 'ISSUED',
            deliveryBlockedAt: date,
            refunds: [
              {
                status: 'COMPLETED',
                buyerRefundMyr: new D(40),
                providerCreditStatus: 'RECORDED',
                providerCreditUsd: new D(1),
                creditExchangeRate: new D(4.5),
              },
            ],
          },
        ],
      },
    ],
  };
}
test('a refund deducted separately or included in settlement gives identical losses', () => {
  const row = fixture();
  for (const included of [0, 10, 40]) {
    row.settlements[0].netAmountMyr = new D(92 - included);
    row.settlements[0].includedRefundMyr = new D(included);
    const result = profit(row);
    assert.equal(result.platformFeeMyr?.toString(), '8');
    assert.equal(result.profitMarginPct?.toString(), '-6.73');
    assert.equal(result.revenueMyr?.toString(), '52');
    assert.equal(result.netCostMyr.toString(), '55.5');
    assert.equal(result.profitMyr?.toString(), '-3.5');
  }
});
test('pending and missing amounts stay out of confirmed totals, recorded zero is final', () => {
  const row = fixture();
  const refund = row.items[0].units[0].refunds[0];
  refund.providerCreditStatus = 'PENDING';
  refund.providerCreditUsd = null;
  const provisional = profit(row);
  assert.equal(provisional.profitMyr, null);
  assert.equal(provisional.provisionalProfitMyr?.toString(), '-8');
  refund.providerCreditStatus = 'RECORDED';
  refund.providerCreditUsd = new D(0);
  const final = profit(row);
  row.settlements = [];
  const unsettled = profit(row);
  assert.equal(unsettled.status, 'UNSETTLED');
  assert.equal(unsettled.profitMyr, null);
  const report = summarize([provisional, unsettled, final]);
  assert.equal(report.profitMyr.toString(), '-8');
  assert.equal(report.finalOrders, 1);
  assert.equal(report.grossMyr.toString(), '100');
  assert.equal(report.platformFeeMyr?.toString(), '8');
  assert.equal(report.costMyr.toString(), '60');
  assert.equal(provisional.profitMarginPct, null);
  assert.equal(unsettled.profitMarginPct, null);
  assert.equal(report.unsettledOrders, 1);
  assert.equal(report.provisionalOrders, 1);
});
test('channel margin uses total profit over total revenue, including losses', () => {
  const row = fixture();
  const loss = profit(row);
  row.items[0].units[0].refunds = [];
  row.settlements[0].platformFeeMyr = new D(0);
  row.settlements[0].netAmountMyr = new D(100);
  const report = summarize([loss, profit(row)]);
  assert.equal(report.grossMyr.toString(), '200');
  assert.equal(report.platformFeeMyr?.toString(), '8');
  assert.equal(report.buyerRefundMyr.toString(), '40');
  assert.equal(report.revenueMyr.toString(), '152');
  assert.equal(report.costMyr.toString(), '120');
  assert.equal(report.providerCreditMyr.toString(), '4.5');
  assert.equal(report.profitMyr.toString(), '36.5');
  assert.equal(report.profitMarginPct?.toString(), '24.01');
});

test('unknown fees do not hide profit or produce a partial fee total', () => {
  const row = fixture();
  const known = profit(row);
  row.settlements[0].platformFeeMyr = null;
  const report = summarize([known, profit(row)]);
  assert.equal(report.missingFeeOrders, 1);
  assert.equal(report.platformFeeMyr, null);
  assert.equal(report.profitMyr.toString(), '-7');
  assert.equal(summarize([]).profitMarginPct, null);
  for (const payout of [40, 39]) {
    row.settlements[0].netAmountMyr = new D(payout);
    assert.equal(profit(row).profitMarginPct, null);
    assert.equal(summarize([profit(row)]).profitMarginPct, null);
  }
});

test('settlement fees allow omission and zero, rejecting negative or fractional sen', () => {
  const base = {
    referenceId: 'r',
    netAmountMyr: 90,
    settledAt: date.toISOString(),
  };
  assert.ok(settlementInput.safeParse(base).success);
  assert.ok(settlementInput.safeParse({ ...base, platformFeeMyr: 0 }).success);
  for (const platformFeeMyr of [-1, 0.001])
    assert.ok(!settlementInput.safeParse({ ...base, platformFeeMyr }).success);
});

test('issuance pending and unreconciled settlement are flagged, failed units cost zero', () => {
  const row = fixture();
  const unit = row.items[0].units[0];
  unit.refunds = [];
  unit.status = 'PROCESSING';
  assert.deepEqual(profit(row).pending, ['ISSUANCE']);
  unit.status = 'FAILED';
  assert.equal(profit(row).costMyr.toString(), '0');
  row.settlements[0].includedRefundMyr = new D(1);
  assert.deepEqual(profit(row).pending, ['REFUND_RECONCILIATION']);
});
test('date bounds follow inclusive Malaysia calendar days and malformed input fails', () => {
  assert.deepEqual(
    orderFilter({ from: '2026-12-14', to: '2026-12-14', channel: 'LAZADA' }),
    {
      channel: 'LAZADA',
      createdAt: {
        gte: new Date('2026-12-13T16:00Z'),
        lt: new Date('2026-12-14T16:00Z'),
      },
    },
  );
  assert.ok(
    !filters.safeParse({ to: '2026-12-10', from: '2026-12-12' }).success,
  );
  assert.ok(
    !settlementInput.safeParse({
      referenceId: 'a',
      netAmountMyr: 0.001,
      settledAt: date.toISOString(),
    }).success,
  );
});

test(
  'settlements are immutable and retry-safe, newest snapshot wins and channels stay separate',
  { skip: process.env.TEST_ORDERS_DB !== '1' },
  async () => {
    const db = new PrismaService();
    const reports = new ReportsService(db);
    const ref = randomUUID();
    try {
      for (const channel of ['SHOPEE', 'WEBSITE', 'LAZADA'] as const) {
        const row = await db.order.create({
          data: {
            channel,
            requestHash: ref,
            externalOrderId: ref,
            totalAmount: 100,
          },
        });
        const data = {
          referenceId: ref,
          netAmountMyr: 90,
          platformFeeMyr: 10,
          includedRefundMyr: 0,
          settledAt: date,
        };
        const [a, b] = await Promise.all([
          reports.record(row.id, data),
          reports.record(row.id, data),
        ]);
        assert.equal(a.id, b.id);
        assert.equal(a.platformFeeMyr?.toString(), '10');
        await assert.rejects(
          reports.record(row.id, { ...data, platformFeeMyr: 0 }),
          ConflictException,
        );
        await assert.rejects(
          reports.record(row.id, { ...data, netAmountMyr: 99 }),
          ConflictException,
        );
        await assert.rejects(
          reports.record(row.id, { ...data, referenceId: 'other-' + ref }),
          ConflictException,
        );
        await reports.record(row.id, {
          ...data,
          referenceId: ref + '-old',
          netAmountMyr: 30,
          settledAt: new Date(date.getTime() - 1000),
        });
        assert.equal(
          (await reports.detail(row.id)).profitMyr?.toString(),
          '90',
        );
      }
    } finally {
      await db.$transaction([
        db.settlement.deleteMany({
          where: { order: { externalOrderId: ref } },
        }),
        db.order.deleteMany({ where: { externalOrderId: ref } }),
      ]);
      await db.$disconnect();
    }
  },
);

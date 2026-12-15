import { PurchaseService } from '../src/orders/purchase.service.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../src/database/prisma.service.js';
import { ProviderClient } from '../src/integrations/provider.client.js';
import { PricingService } from '../src/listings/pricing.service.js';
import { OrdersService } from '../src/orders/orders.service.js';
import {
  ProviderEventsService,
  signature,
} from '../src/orders/provider-events.service.js';
import {
  RefundPolicyService,
  creditRequest,
  refundRequest,
} from '../src/refunds/refund-policy.service.js';
import { RefundsService } from '../src/refunds/refunds.service.js';

test('refund inputs require positive MYR and distinguish zero credit from missing credit', () => {
  const input = {
    externalRefundId: 'ref',
    esimUnitId: randomUUID(),
    reason: 'cancel',
  };
  for (const buyerRefundMyr of [0, -1, 1.123])
    assert.equal(
      refundRequest.safeParse({ ...input, buyerRefundMyr }).success,
      false,
    );
  for (const providerCreditUsd of [null, -1, 1.111])
    assert.equal(
      creditRequest.safeParse({ providerCreditUsd, exchangeRate: 4 }).success,
      false,
    );
  assert.ok(
    creditRequest.safeParse({ providerCreditUsd: 0, exchangeRate: 4 }).success,
  );
});

const integration = { skip: process.env.TEST_ORDERS_DB !== '1' };
async function scenario(
  run: (ctx: ReturnType<typeof context>) => Promise<void>,
) {
  const ctx = context();
  const { db, externalOrderId } = ctx;
  try {
    await run(ctx);
  } finally {
    const order = { externalOrderId },
      orderItem = { order },
      esimUnit = { orderItem };
    await db.$transaction([
      db.refund.deleteMany({ where: { esimUnit } }),
      db.webhookEvent.deleteMany({ where: { esimUnit } }),
      db.delivery.deleteMany({ where: { esimUnit } }),
      db.esimUnit.deleteMany({ where: { orderItem } }),
      db.orderItem.deleteMany({ where: { order } }),
      db.order.deleteMany({ where: order }),
    ]);
    await db.$disconnect();
  }
}
function context() {
  const db = new PrismaService();
  return {
    db,
    externalOrderId: randomUUID(),
    orders: new OrdersService(
      db,
      new PricingService(),
      new PurchaseService(
        db,
        new ProviderClient(),
        new ProviderEventsService(db),
      ),
    ),
    refunds: new RefundsService(db, new RefundPolicyService()),
    events: new ProviderEventsService(db),
  };
}
for (const channel of ['WEBSITE', 'SHOPEE', 'LAZADA'] as const)
  test(
    channel + ' partial, concurrent, late and after-use refunds',
    integration,
    () =>
      scenario(async ({ db, orders, events, refunds, externalOrderId }) => {
        const { sku } = await db.variation.findFirstOrThrow({
          where: { listing: { channel } },
        });
        const order = await orders.place(channel, {
          externalOrderId,
          items: [{ sku, quantity: 3 }],
        });
        const [a, b, c] = order.items[0].units;
        const amount = order.items[0].unitPrice.toNumber();
        const input = {
          externalRefundId: 'R1',
          esimUnitId: a.id,
          reason: 'Cancelled trip',
          buyerRefundMyr: amount,
        };
        await events.simulate(a.id, true);
        await events.simulate(b.id, true);
        await assert.rejects(
          refunds.request(channel === 'WEBSITE' ? 'LAZADA' : 'WEBSITE', input),
          NotFoundException,
        );
        await assert.rejects(
          refunds.request(channel, { ...input, buyerRefundMyr: amount + 1 }),
          UnprocessableEntityException,
        );
        const [one, two] = await Promise.all([
          refunds.request(channel, input),
          refunds.request(channel, input),
        ]);
        assert.equal(one.id, two.id);
        assert.equal(one.usageStatus, 'NOT_ACTIVATED');
        await assert.rejects(
          refunds.request(channel, { ...input, reason: 'changed' }),
          ConflictException,
        );
        await assert.rejects(
          refunds.change(one.id, 'complete'),
          ConflictException,
        );
        await refunds.change(one.id, 'reject');
        assert.equal(
          (await refunds.get(one.id)).esimUnit.deliveryBlockedAt,
          null,
        );
        const attempts = await Promise.allSettled(
          ['R2', 'R3'].map((externalRefundId) =>
            refunds.request(channel, { ...input, externalRefundId }),
          ),
        );
        assert.equal(
          attempts.filter((r) => r.status === 'fulfilled').length,
          1,
        );
        const winning = attempts.find((r) => r.status === 'fulfilled')!.value;
        await refunds.change(winning.id, 'approve');
        const complete = await refunds.change(winning.id, 'complete');
        assert.equal(complete.providerCreditUsd, null);
        assert.equal(complete.providerCreditStatus, 'PENDING');
        const credit = { providerCreditUsd: 0, exchangeRate: 4 };
        const recorded = await refunds.change(winning.id, credit);
        assert.ok(recorded.providerCreditUsd?.eq(0));
        assert.deepEqual(await refunds.change(winning.id, credit), recorded);
        await assert.rejects(
          refunds.change(winning.id, { ...credit, providerCreditUsd: 1 }),
          ConflictException,
        );
        await assert.rejects(
          refunds.request(channel, { ...input, externalRefundId: 'new' }),
          ConflictException,
        );
        const result = await orders.get(order.id);
        assert.equal(result.refundStatus, 'PARTIALLY_REFUNDED');
        assert.ok(result.refundedMyr.eq(amount));
        const [first, second, third] = result.items[0].units;
        assert.ok(first.delivery?.revokedAt);
        assert.equal(second.deliveryBlockedAt, null);
        assert.equal(third.deliveryBlockedAt, null);
        const installed = {
          code: '0000',
          data: {
            eventType: 4,
            data: [
              {
                iccid: (
                  await db.esimUnit.findUniqueOrThrow({ where: { id: b.id } })
                ).iccid,
                state: 'Installed',
                updateTime: '2025-01-01T00:00:00Z',
              },
            ],
          },
        };
        await events.receive({
          ...installed,
          sign: signature(installed, process.env.PROVIDER_WEBHOOK_SECRET!),
        });
        assert.equal(
          (await orders.get(order.id)).items[0].units[1].usageStatus,
          'INSTALLED',
        );
        await events.simulateUsage(b.id, 'INUSE');
        const used = await refunds.request(channel, {
          ...input,
          esimUnitId: b.id,
          buyerRefundMyr: 0.01,
        });
        assert.equal(used.usageStatus, 'IN_USE');
        await Promise.all([
          refunds.change(used.id, 'approve'),
          events.simulate(b.id, true),
        ]);
        await refunds.change(used.id, {
          providerCreditUsd: 0.01,
          exchangeRate: 4.25,
        });
        await refunds.change(used.id, 'complete');
        const early = await refunds.request(channel, {
          ...input,
          esimUnitId: c.id,
        });
        await refunds.change(early.id, 'approve');
        await events.simulate(c.id, true);
        const rows = await db.esimUnit.findMany({
          where: { orderItem: { orderId: order.id } },
          include: { delivery: true },
        });
        assert.ok(
          rows.every(
            (r) =>
              r.status === 'ISSUED' &&
              r.deliveryBlockedAt &&
              !r.encryptedQrCode,
          ),
        );
        assert.equal(rows.find((r) => r.id === c.id)!.delivery, null);
      }),
  );

test(
  'approval races first issuance and pending purchase retries stop',
  integration,
  () =>
    scenario(async ({ db, events, refunds, orders, externalOrderId }) => {
      const { sku } = await db.variation.findFirstOrThrow({
        where: { listing: { channel: 'WEBSITE' } },
      });
      const input = { externalOrderId, items: [{ sku, quantity: 2 }] };
      const failing = new OrdersService(
        db,
        new PricingService(),
        new PurchaseService(
          db,
          Object.assign(new ProviderClient(), {
            async createOrder() {
              throw new Error('timeout');
            },
          }),
          events,
        ),
      );
      const initial = await failing.place('WEBSITE', input);
      await db.esimUnit.updateMany({
        where: { orderItem: { orderId: initial.id } },
        data: { nextRetryAt: new Date(0) },
      });
      const [a, b] = await db.esimUnit.findMany({
        where: { orderItem: { order: { externalOrderId } } },
      });
      const request = (esimUnitId: string) =>
        refunds.request('WEBSITE', {
          esimUnitId,
          externalRefundId: 'pending',
          buyerRefundMyr: 0.01,
          reason: 'Cancelled',
        });
      await refunds.change((await request(a.id)).id, 'approve');
      await orders.place('WEBSITE', input);
      assert.equal(
        (await db.esimUnit.findUniqueOrThrow({ where: { id: a.id } }))
          .providerOrderNo,
        null,
      );
      const row = await request(b.id);
      await Promise.all([
        events.simulate(b.id, true),
        refunds.change(row.id, 'approve'),
      ]);
      const saved = await db.esimUnit.findUniqueOrThrow({
        where: { id: b.id },
        include: { delivery: true },
      });
      assert.ok(saved.deliveryBlockedAt && !saved.encryptedQrCode);
      assert.ok(!saved.delivery || saved.delivery.revokedAt);
    }),
);

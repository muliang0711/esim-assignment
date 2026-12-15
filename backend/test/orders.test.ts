// Run the numbered walkthrough with npm run test:orders after generating listings.
// These tests exercise Nest services and PostgreSQL. The marketplace and provider are mocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID, createDecipheriv } from 'node:crypto';
import {
  ConflictException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../src/database/prisma.service.js';
import {
  ProviderClient,
  type Purchase,
  mockProfile,
} from '../src/integrations/provider.client.js';
import { PricingService } from '../src/listings/pricing.service.js';
import {
  ProviderEventsService,
  signature,
} from '../src/orders/provider-events.service.js';
import { OrdersService, paidOrder } from '../src/orders/orders.service.js';
import { PurchaseService } from '../src/orders/purchase.service.js';

const trace = process.env.ORDER_TRACE === '1';
const cases: {
  title: string;
  database: boolean;
  run: (step: Step) => Promise<void> | void;
}[] = [];
type Step = (message: string) => void;
const ack = { code: '0000', msg: 'success' };

class MockProvider extends ProviderClient {
  calls: Purchase[] = [];
  timeoutAt?: number;
  async createOrder(request: Purchase) {
    this.calls.push({ ...request });
    const confirmation = await super.createOrder(request);
    // The provider accepted the purchase, but its response never reached our server.
    if (this.calls.length === this.timeoutAt)
      throw new Error('Simulated lost purchase response');
    return confirmation;
  }
}

async function fixture(db: PrismaService, externalOrderId: string) {
  const provider = new MockProvider();
  const events = new ProviderEventsService(db);
  const purchases = new PurchaseService(db, provider, events);
  const orders = new OrdersService(db, new PricingService(), purchases);
  const products = await db.variation.findMany({
    where: {
      listing: { channel: 'SHOPEE', status: { not: 'INACTIVE' } },
      isActive: true,
      providerProduct: { isActive: true },
    },
    orderBy: { sku: 'asc' },
    take: 2,
    select: { sku: true },
  });
  assert.equal(
    products.length,
    2,
    'Seed the database and POST /api/listings/generate first',
  );
  const items = products.map(({ sku }, i) => ({ sku, quantity: i + 1 }));
  const input = { externalOrderId, items };
  const place = (lines = items) =>
    orders.place('SHOPEE', { externalOrderId, items: lines });
  return { db, provider, events, orders, input, place };
}

function scenario(
  title: string,
  run: (ctx: Awaited<ReturnType<typeof fixture>>, step: Step) => Promise<void>,
) {
  cases.push({
    title,
    database: true,
    async run(step) {
      const db = new PrismaService();
      const externalOrderId = 'order-test-' + randomUUID();
      const order = { externalOrderId },
        orderItem = { order },
        esimUnit = { orderItem };
      try {
        await run(await fixture(db, externalOrderId), step);
      } finally {
        try {
          await db.$transaction([
            db.webhookEvent.deleteMany({
              where: { OR: [{ providerKey: externalOrderId }, { esimUnit }] },
            }),
            db.delivery.deleteMany({ where: { esimUnit } }),
            db.esimUnit.deleteMany({ where: { orderItem } }),
            db.orderItem.deleteMany({ where: { order } }),
            db.order.deleteMany({ where: order }),
          ]);
        } finally {
          await db.$disconnect();
        }
      }
    },
  });
}

// 1. A lost marketplace ACK is different from a lost provider response.
scenario(
  'Shopee retries after losing our order acknowledgement',
  async ({ db, place, input, provider }, step) => {
    const first = await place();
    assert.equal(first.items.length, 2);
    assert.equal(provider.calls.length, 3);
    step(
      'Shopee sends A × 1 and B × 2. The server saves two lines and submits three purchases.',
    );
    const [a, b] = input.items;
    const replay = await place([
      { ...b, quantity: 1 },
      a,
      { ...b, quantity: 1 },
    ]);
    assert.equal(replay.id, first.id);
    assert.equal(
      await db.order.count({
        where: { channel: 'SHOPEE', externalOrderId: input.externalOrderId },
      }),
      1,
    );
    step(
      'Simulate a lost ACK. Shopee resends B, A, B. Merging quantities and sorting SKUs gives the same request hash.',
    );
    assert.deepEqual(replay.items, first.items);
    assert.equal(provider.calls.length, 3);
    step(
      'The original order and all three units are reused. Extra purchase requests = 0.',
    );
  },
);

// 2–4. Move the timeout across all three purchase positions.
for (const failAt of [1, 2, 3]) {
  scenario(
    'Provider timeout on purchase ' + failAt + ' of 3 for a Shopee order',
    async ({ db, place, provider }, step) => {
      provider.timeoutAt = failAt;
      const first = await place();
      const units = first.items.flatMap((item) => item.units);
      const pending = units.filter((u) => u.status === 'PENDING');
      assert.equal(provider.calls.length, 3);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].id, provider.calls[failAt - 1].channelOrderNo);
      assert.equal(units.filter((u) => u.status === 'PROCESSING').length, 2);
      step(
        'Drop response ' +
          failAt +
          '. Only that unit stays PENDING. The other two are PROCESSING.',
      );
      assert.equal(pending[0].retryCount, 1);
      assert.ok(pending[0].nextRetryAt);
      await place();
      assert.equal(provider.calls.length, 3);
      step(
        'An immediate replay respects the retry deadline. No new request is sent.',
      );
      // Advance only this test unit's deadline. No sleep or live scheduler is required.
      await db.esimUnit.update({
        where: { id: pending[0].id },
        data: { nextRetryAt: new Date(0) },
      });
      const [a, b] = await Promise.all([place(), place()]);
      assert.equal(a.id, first.id);
      assert.equal(b.id, first.id);
      assert.equal(provider.calls.length, 4);
      assert.deepEqual(provider.calls[3], provider.calls[failAt - 1]);
      step(
        'Advance the deadline and replay twice concurrently. Only one retry uses the original purchase key.',
      );
      const final = await db.esimUnit.findMany({
        where: { orderItem: { orderId: first.id } },
      });
      assert.equal(final.length, 3);
      assert.ok(
        final.every((u) => u.status === 'PROCESSING' && u.providerOrderNo),
      );
      assert.equal(
        new Set(provider.calls.map((c) => c.idempotencyKey)).size,
        3,
      );
      step(
        'Four requests used three distinct keys. All three units now have provider references.',
      );
    },
  );
}

// 5–7. Check order identity, channel boundaries and simultaneous first submissions.
scenario(
  'Same Shopee order ID with different quantities returns 409',
  async ({ place, input, provider, orders }, step) => {
    const first = await place();
    step('Save the original order with A × 1 and B × 2.');
    const changed = input.items.map(({ sku }, i) => ({ sku, quantity: 2 - i }));
    await assert.rejects(
      place(changed),
      (e) => e instanceof ConflictException && e.getStatus() === 409,
    );
    step(
      'Resend A × 2 and B × 1. Total quantity is still three, but the hash differs. The server rejects the conflict.',
    );
    assert.deepEqual(await orders.get(first.id), first);
    assert.equal(provider.calls.length, 3);
    step('The original items and purchase count are unchanged.');
  },
);

scenario(
  'Shopee and Lazada can share an external order number',
  async ({ db, place, input, orders, provider }, step) => {
    await assert.rejects(
      orders.place('LAZADA', input),
      (e) => e instanceof UnprocessableEntityException && e.getStatus() === 422,
    );
    assert.equal(provider.calls.length, 0);
    step(
      'Reject Shopee SKUs submitted to Lazada before buying anything (422).',
    );
    const shopee = await place();
    const { sku } = await db.variation.findFirstOrThrow({
      where: {
        listing: { channel: 'LAZADA', status: { not: 'INACTIVE' } },
        isActive: true,
        providerProduct: { isActive: true },
      },
    });
    const lazada = await orders.place('LAZADA', {
      externalOrderId: input.externalOrderId,
      items: [{ sku, quantity: 1 }],
    });
    assert.notEqual(shopee.id, lazada.id);
    assert.equal(shopee.externalOrderId, lazada.externalOrderId);
    assert.equal(provider.calls.length, 4);
    step(
      'Use a Lazada SKU with the same external number. The channel and number identify two independent orders.',
    );
  },
);

scenario(
  'Two Shopee requests arrive before either has replied',
  async ({ place, provider, orders }, step) => {
    const [a, b] = await Promise.all([place(), place()]);
    assert.equal(a.id, b.id);
    step(
      'Submit the same new order concurrently. Both requests return the same internal ID.',
    );
    const result = await orders.get(a.id);
    assert.equal(provider.calls.length, 3);
    assert.equal(new Set(provider.calls.map((c) => c.idempotencyKey)).size, 3);
    assert.equal(result.items.flatMap((i) => i.units).length, 3);
    step(
      'The transaction lock and unique constraint protect one order. Only three purchase keys are used.',
    );
  },
);

// 8–10. Verify both layers of webhook deduplication, then inspect delivery and QR storage.
scenario(
  'Invalid signatures and unknown provider orders',
  async ({ events, db, input }, step) => {
    const callback = {
      code: '5044',
      data: { eventType: 1, idempotencyKey: input.externalOrderId },
    };
    await assert.rejects(
      events.receive({ ...callback, sign: '0'.repeat(32) }),
      (e) => e instanceof UnauthorizedException && e.getStatus() === 401,
    );
    assert.equal(
      await db.webhookEvent.count({
        where: { providerKey: input.externalOrderId },
      }),
      0,
    );
    step('A forged signature returns 401 before any event is saved.');
    assert.deepEqual(
      await events.receive({
        ...callback,
        sign: signature(callback, process.env.PROVIDER_WEBHOOK_SECRET!),
      }),
      ack,
    );
    const event = await db.webhookEvent.findFirstOrThrow({
      where: { providerKey: input.externalOrderId },
    });
    assert.equal(event.outcome, 'UNKNOWN');
    assert.equal(event.esimUnitId, null);
    step(
      'A valid signature with an unknown purchase key is logged as UNKNOWN and acknowledged successfully.',
    );
  },
);

scenario(
  'Repeated provider webhooks produce one mock delivery',
  async ({ place, db, events, provider }, step) => {
    await place();
    const { channelOrderNo: id, idempotencyKey } = provider.calls[0];
    const unit = await db.esimUnit.findUniqueOrThrow({ where: { id } });
    const send = (timestamp: string) => {
      const body = {
        timestamp,
        code: '0000',
        data: {
          eventType: 1,
          idempotencyKey,
          orderInfo: {
            orderNo: unit.providerOrderNo,
            channelOrderNo: id,
            ...mockProfile(id),
          },
        },
      };
      return events.receive({
        ...body,
        sign: signature(body, process.env.PROVIDER_WEBHOOK_SECRET!),
      });
    };
    const time = '2026-01-01T00:00:00Z';
    assert.deepEqual(await Promise.all([send(time), send(time)]), [ack, ack]);
    const where = { esimUnitId: id };
    assert.equal(await db.webhookEvent.count({ where }), 1);
    step(
      'Send the same signed success twice concurrently. Both receive ACKs, only one event is stored.',
    );
    assert.deepEqual(await send('2026-01-01T00:00:05Z'), ack);
    assert.equal(
      await db.webhookEvent.count({
        where: { ...where, outcome: 'DUPLICATE' },
      }),
      1,
    );
    step(
      'Change the timestamp and re-sign. The event key changes, but the unit is already ISSUED.',
    );
    await events.simulate(id, false);
    assert.equal(
      (await db.esimUnit.findUniqueOrThrow({ where: { id } })).status,
      'ISSUED',
    );
    assert.equal(await db.delivery.count({ where }), 1);
    step(
      'A late failure cannot reverse issuance. Exactly one delivery receipt exists for this unit.',
    );
  },
);

scenario(
  'Two successful units and one failure give a partial order',
  async ({ place, events, orders, db }, step) => {
    const first = await place();
    const [a, b, c] = first.items.flatMap((i) => i.units);
    await events.simulate(a.id, true);
    await events.simulate(b.id, true);
    await events.simulate(c.id, false);
    const final = await orders.get(first.id);
    assert.equal(final.status, 'PARTIAL');
    assert.equal(final.issued, 2);
    assert.equal(final.failed, 1);
    assert.equal(
      final.items.flatMap((i) => i.units).filter((u) => u.delivery).length,
      2,
    );
    step(
      'Process two successes and one failure. The order is PARTIAL with two mock deliveries.',
    );
    const saved = await db.esimUnit.findUniqueOrThrow({ where: { id: a.id } });
    const [iv, tag, encrypted] = saved
      .encryptedQrCode!.split('.')
      .map((v) => Buffer.from(v, 'base64'));
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(process.env.QR_ENCRYPTION_KEY!, 'hex'),
      iv,
    );
    decipher.setAAD(Buffer.from(saved.id));
    decipher.setAuthTag(tag);
    const lpa = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString();
    assert.equal(lpa, mockProfile(saved.id).qrCode);
    assert.ok(!JSON.stringify(final).includes('encryptedQrCode'));
    assert.ok(!JSON.stringify(final).includes(lpa));
    step(
      'Decrypt the stored QR for its own unit. Neither the LPA nor the encrypted field appears in the order response.',
    );
  },
);

// 11–12. These two checks also run without PostgreSQL.
cases.push({
  title: 'Provider signature follows the documented ordering rules',
  database: false,
  run(step) {
    const body = {
      foo: 1,
      bar: 2,
      foo_bar: 3,
      foobar: 4,
      sign: 'x',
      a: null,
      b: '',
      z: [{ c: 0 }],
    };
    assert.equal(
      signature(body, 's'),
      createHash('md5').update('sbar2foo1foo_bar3foobar4z.0.c0s').digest('hex'),
    );
    step(
      'Check sorted fields, dotted array indices, omitted empty values and exclusion of sign.',
    );
  },
});
cases.push({
  title: 'Reject empty orders and invalid quantities',
  database: false,
  run(step) {
    for (const items of [
      [],
      [{ sku: 'X', quantity: 0 }],
      [{ sku: 'X', quantity: 1.5 }],
    ]) {
      assert.equal(
        paidOrder.safeParse({ externalOrderId: 'x', items }).success,
        false,
      );
    }
    step(
      'The request schema rejects an empty cart, zero units and fractional quantities.',
    );
  },
});

// Show verified milestones only in the presentation command. Normal npm test stays concise.
if (trace)
  console.log(
    'Order walkthrough | ' +
      cases.length +
      ' tests | Mock provider + local PostgreSQL',
  );
cases.forEach(({ title, database, run }, index) => {
  const label = 'Test ' + (index + 1) + '/' + cases.length + ' — ' + title;
  const skip =
    database && process.env.TEST_ORDERS_DB !== '1'
      ? 'Run npm run test:orders with a seeded database'
      : false;
  test(label, { skip }, async (t) => {
    let n = 0;
    await run((message) => {
      if (trace) t.diagnostic('  ✓ Step ' + ++n + '  ' + message);
    });
  });
});

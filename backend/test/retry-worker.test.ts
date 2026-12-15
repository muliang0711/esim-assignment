import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/database/prisma.service.js';
import {
  ProviderClient,
  ProviderError,
  type Purchase,
} from '../src/integrations/provider.client.js';
import { ProviderEventsService } from '../src/orders/provider-events.service.js';
import { PurchaseService } from '../src/orders/purchase.service.js';
import { classify, delays } from '../src/orders/retry-policy.js';

test('classifies provider errors and distinguishes lookup failures from purchase failures', () => {
  assert.deepEqual(delays, [10, 30, 60, 120, 300]);
  for (const code of ['4001', '4009', '4013']) {
    assert.equal(
      classify(new ProviderError('5000', code), 'PENDING').action,
      'FAIL',
    );
    assert.equal(
      classify(new ProviderError('5000', code), 'PROCESSING').action,
      'RETRY',
    );
  }
  for (const code of ['0429', '2000', '5000'])
    assert.equal(classify(new ProviderError(code), 'PENDING').action, 'RETRY');
  assert.equal(
    classify(new ProviderError('5000', '4010'), 'PENDING').action,
    'REVIEW',
  );
});

function scenario(
  name: string,
  run: (fixture: ReturnType<typeof fixtureFor>) => Promise<void>,
) {
  test(name, { skip: process.env.TEST_ORDERS_DB !== '1' }, async () => {
    const db = new PrismaService();
    const id = randomUUID();
    try {
      const product = await db.variation.findFirstOrThrow({
        where: { listing: { channel: 'WEBSITE' } },
        include: { providerProduct: true },
      });
      await db.order.create({
        data: {
          id,
          externalOrderId: id,
          channel: 'WEBSITE',
          requestHash: id,
          totalAmount: 6,
          items: {
            create: {
              variationId: product.id,
              sku: product.sku,
              productCode: product.providerProduct.productCode,
              productName: 'test',
              quantity: 1,
              unitPrice: 6,
              units: {
                create: {
                  id,
                  unitIndex: 1,
                  costUsd: 1,
                  exchangeRate: 4,
                  nextRetryAt: new Date(Date.now() + 60000),
                },
              },
            },
          },
        },
      });
      await run(fixtureFor(db, id));
    } finally {
      await db.$transaction([
        db.webhookEvent.deleteMany({ where: { esimUnitId: id } }),
        db.delivery.deleteMany({ where: { esimUnitId: id } }),
        db.esimUnit.deleteMany({ where: { id } }),
        db.orderItem.deleteMany({ where: { orderId: id } }),
        db.order.deleteMany({ where: { id } }),
      ]);
      await db.$disconnect();
    }
  });
}
function fixtureFor(db: PrismaService, id: string) {
  const provider = new ProviderClient();
  const events = new ProviderEventsService(db);
  const worker = new PurchaseService(db, provider, events);
  const read = () =>
    db.esimUnit.findUniqueOrThrow({
      where: { id },
      include: { delivery: true },
    });
  const due = () =>
    db.esimUnit.update({ where: { id }, data: { nextRetryAt: new Date(0) } });
  return { db, id, provider, events, worker, read, due };
}

scenario(
  'two claimants submit once and stale leases are recovered without repurchase',
  async ({ id, provider, worker, db, events, read, due }) => {
    let calls = 0;
    const initial = provider.createOrder.bind(provider);
    provider.createOrder = async (request) => {
      calls++;
      return initial(request);
    };
    await worker.run('PENDING', id);
    assert.equal(calls, 0);
    await db.esimUnit.update({
      where: { id },
      data: { leaseToken: randomUUID(), nextRetryAt: new Date(0) },
    });
    await Promise.all([
      worker.run('PENDING', id),
      new PurchaseService(db, provider, events).run('PENDING', id),
    ]);
    assert.equal(calls, 1);
    assert.equal((await read()).status, 'PROCESSING');
    await due();
    await worker.run('PROCESSING', id);
    const issued = await read();
    assert.equal(issued.status, 'ISSUED');
    assert.ok(issued.delivery && issued.encryptedQrCode);
    await events.simulate(id, true);
    assert.equal((await read()).delivery?.id, issued.delivery.id);
    assert.equal(calls, 1);
  },
);

scenario(
  'temporary failures back off then stop for manual review',
  async ({ id, worker, read, due, provider }) => {
    const keys: string[] = [];
    provider.createOrder = async (request) => {
      keys.push(request.idempotencyKey);
      throw new ProviderError('0429');
    };
    for (const delay of delays) {
      await due();
      const before = Date.now();
      await worker.run('PENDING', id);
      const unit = await read();
      assert.equal(unit.status, 'PENDING');
      assert.ok(unit.nextRetryAt!.getTime() >= before + delay * 1000);
      assert.equal(unit.lastError, '0429');
    }
    await due();
    await worker.run('PENDING', id);
    await worker.run('PENDING', id);
    assert.equal(keys.length, 6);
    assert.equal(new Set(keys).size, 1);
    const last = await read();
    assert.equal(last.status, 'MANUAL_REVIEW');
    assert.equal(last.nextRetryAt, null);
  },
);

scenario(
  'token refresh keeps purchase key and unknown results only schedule lookups',
  async ({ id, provider, worker, due, read }) => {
    const requests: Purchase[] = [];
    const initial = provider.createOrder.bind(provider);
    let refresh = 0;
    provider.refreshToken = async () => {
      refresh++;
    };
    provider.createOrder = async (request) => {
      requests.push(request);
      if (requests.length === 1) throw new ProviderError('2003');
      return initial(request);
    };
    await due();
    await worker.run('PENDING', id);
    assert.equal(refresh, 1);
    assert.deepEqual(requests[0], requests[1]);
    provider.findOrder = async () => ({ status: 'UNKNOWN' });
    await due();
    await worker.run('PROCESSING', id);
    assert.equal((await read()).lookupCount, 1);
    provider.findOrder = async () => ({ status: 'FAILED', code: '5044' });
    await due();
    await worker.run('PROCESSING', id);
    assert.equal((await read()).status, 'FAILED');
    assert.equal(requests.length, 2);
  },
);

scenario(
  'webhook arriving during lookup wins over stale lookup failure',
  async ({ id, worker, provider, events, due, read }) => {
    await due();
    await worker.run('PENDING', id);
    provider.findOrder = async () => {
      await events.simulate(id, true);
      return { status: 'FAILED', code: '5044' };
    };
    await due();
    await worker.run('PROCESSING', id);
    const saved = await read();
    assert.equal(saved.status, 'ISSUED');
    assert.ok(saved.delivery);
    assert.equal(saved.leaseToken, null);
  },
);

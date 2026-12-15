// Run with a local server on this DB. The test process never invokes a worker tick.
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { PrismaService } from '../dist/database/prisma.service.js';
import { OrdersService } from '../dist/orders/orders.service.js';
import { ProviderEventsService } from '../dist/orders/provider-events.service.js';
import { PurchaseService } from '../dist/orders/purchase.service.js';
import { PricingService } from '../dist/listings/pricing.service.js';
import { ProviderClient } from '../dist/integrations/provider.client.js';

const db = new PrismaService();
const externalOrderId = 'worker-check-' + randomUUID();
const provider = new ProviderClient();
provider.createOrder = async () => {
  throw new Error('simulated network timeout');
};
const purchases = new PurchaseService(
  db,
  provider,
  new ProviderEventsService(db),
);
const orders = new OrdersService(db, new PricingService(), purchases);
try {
  const { sku } = await db.variation.findFirstOrThrow({
    where: { listing: { channel: 'WEBSITE' } },
  });
  const order = await orders.place('WEBSITE', {
    externalOrderId,
    items: [{ sku, quantity: 1 }],
  });
  const unit = order.items[0].units[0];
  assert.equal(unit.status, 'PENDING');
  assert.equal(unit.retryCount, 1);
  const where = { id: unit.id };
  async function until(status) {
    const end = Date.now() + 30000;
    do {
      const current = await db.esimUnit.findUniqueOrThrow({
        where,
        include: { delivery: true },
      });
      if (current.status === status) return current;
      await wait(500);
    } while (Date.now() < end);
    throw new Error(
      'Timed out waiting for ' +
        status +
        '. Check that the local API and workers are running.',
    );
  }
  console.log('Simulated timeout. Waiting for the scheduled purchase retry.');
  const accepted = await until('PROCESSING');
  assert.ok(accepted.providerOrderNo);
  console.log(
    'Purchase accepted. Advancing the lookup deadline to simulate a missing webhook.',
  );
  await db.esimUnit.update({ where, data: { nextRetryAt: new Date(0) } });
  const issued = await until('ISSUED');
  assert.equal(issued.providerOrderNo, accepted.providerOrderNo);
  assert.ok(issued.delivery && issued.encryptedQrCode);
  console.log('Reconciled the original purchase and confirmed mock delivery.');
} finally {
  const order = { externalOrderId },
    orderItem = { order },
    esimUnit = { orderItem };
  await db.$transaction([
    db.webhookEvent.deleteMany({ where: { esimUnit } }),
    db.delivery.deleteMany({ where: { esimUnit } }),
    db.esimUnit.deleteMany({ where: { orderItem } }),
    db.orderItem.deleteMany({ where: { order } }),
    db.order.deleteMany({ where: order }),
  ]);
  await db.$disconnect();
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCatalogue } from '../prisma/catalogue.js';
import { Channel, Prisma } from '../src/generated/prisma/client.js';
import { GroupingService } from '../src/listings/grouping.service.js';
import { PricingService } from '../src/listings/pricing.service.js';
const service = new GroupingService(new PricingService());
const cells = readCatalogue().map((p) => ({
  ...p,
  providerProductId: p.productCode,
  sku: p.productCode,
  days: p.usagePeriod,
  data: p.dataTotal ? p.dataTotal + p.dataUnit! : (p.highSpeed ?? 'Unlimited'),
  price: new Prisma.Decimal(p.netPrice).mul(6),
}));
for (const channel of Object.values(Channel))
  test(
    channel + ' covers all products exactly once with complete grids',
    () => {
      const grids = service.groupProducts(cells, channel);
      if (channel === 'SHOPEE') assert.equal(grids.length, 35);
      if (channel !== 'SHOPEE')
        assert.equal(grids.length, channel === 'WEBSITE' ? 10 : 11);
      assert.deepEqual(
        grids.flatMap((g) => g.cells.map((c) => c.productCode)).sort(),
        cells.map((c) => c.productCode).sort(),
      );
      assert.deepEqual(
        service.groupProducts([...cells].reverse(), channel),
        grids,
      );
      for (const grid of grids) {
        const summary = service.summarize(grid);
        assert.ok(summary.isValid);
        assert.equal(
          summary.dataOptions.length * summary.daysOptions.length,
          grid.cells.length,
        );
        assert.ok(
          grid.cells.every(
            (c) =>
              c.productType === grid.productType &&
              c.destination === grid.destination,
          ),
        );
        if (channel === 'SHOPEE') {
          assert.ok(grid.cells.length <= 50);
          assert.ok(
            Math.round(summary.maxPrice * 100) <=
              6 * Math.round(summary.minPrice * 100),
          );
        }
        if (channel === 'LAZADA') assert.ok(grid.cells.length <= 60);
      }
    },
  );
test('exactly 6x passes, one sen more splits even when displayed ratio rounds to 6', () => {
  const a = { ...cells[0], price: new Prisma.Decimal(1000) };
  const b = { ...a, days: 99, price: new Prisma.Decimal(6000) };
  assert.equal(service.groupProducts([a, b], 'SHOPEE').length, 1);
  b.price = b.price.add('0.01');
  assert.equal(service.groupProducts([a, b], 'SHOPEE').length, 2);
});
test('missing combinations split and duplicates fail', () => {
  const a = cells[0];
  assert.equal(
    service.groupProducts([a, { ...a, data: '9GB', days: 99 }], 'WEBSITE')
      .length,
    2,
  );
  assert.throws(() => service.groupProducts([a, a], 'WEBSITE'));
});

// Run on a seeded local database. Roll back every write, including test overrides.
test(
  'regeneration preserves variation identity and overrides after a forced split',
  { skip: process.env.TEST_LISTINGS_DB !== '1' },
  async () => {
    const { PrismaService } = await import('../src/database/prisma.service.js');
    const { ListingsService } =
      await import('../src/listings/listings.service.js');
    const db = new PrismaService();
    const rollback = new Error('Intentional rollback');
    try {
      await assert.rejects(
        db.$transaction(
          async (tx) => {
            // Keep every service call inside this test's transaction.
            const scoped = Object.create(db, {
              $transaction: {
                value: (fn: (client: Prisma.TransactionClient) => unknown) =>
                  fn(tx),
              },
            });
            const listings = new ListingsService(
              scoped,
              service,
              new PricingService(),
            );
            const filter = { channel: Channel.SHOPEE, destination: 'TH' };
            await listings.plan(filter, true);
            const read = () =>
              tx.variation.findMany({
                where: { listing: filter },
                orderBy: { sku: 'asc' },
              });
            const before = await read();
            assert.equal(before.length, 102);
            const target = before.find(
              (v) =>
                before.filter((other) => other.listingId === v.listingId)
                  .length > 1,
            )!;
            await tx.variation.update({
              where: { id: target.id },
              data: { overridePrice: '99999.99' },
            });
            const preview = await listings.plan(filter);
            assert.deepEqual(await listings.plan(filter, true), preview);
            const after = await read();
            const changed = after.find((v) => v.id === target.id)!;
            assert.equal(changed.sku, target.sku);
            assert.equal(changed.overridePrice?.toFixed(2), '99999.99');
            assert.equal(
              after.filter((v) => v.listingId === changed.listingId).length,
              1,
            );
            await listings.plan(filter, true);
            assert.deepEqual(await read(), after);
            throw rollback;
          },
          { timeout: 30000 },
        ),
        (error) => error === rollback,
      );
    } finally {
      await db.$disconnect();
    }
  },
);

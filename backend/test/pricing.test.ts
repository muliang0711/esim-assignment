import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../src/generated/prisma/client.js';
import { PricingService } from '../src/listings/pricing.service.js';
const D = Prisma.Decimal;
const pricing = new PricingService();
test('MYR pricing rounds half up and honours channel overrides', () => {
  const config = { exchangeRate: new D(4), markupMultiplier: new D(1.5) };
  assert.equal(
    pricing.calculateSellingPrice(new D('3.01'), config).toString(),
    '18.06',
  );
  assert.equal(
    pricing.calculateSellingPrice(new D(3), config, new D('25.99')).toString(),
    '25.99',
  );
  assert.equal(
    pricing
      .calculateSellingPrice(new D('0.01'), {
        ...config,
        exchangeRate: new D(1),
      })
      .toString(),
    '0.02',
  );
  assert.throws(() => pricing.calculateSellingPrice(new D(0), config));
});

import { PricingManagementService } from '../src/listings/pricing-management.service.js';
import { PricingController } from '../src/listings/pricing.controller.js';
import type { PrismaService } from '../src/database/prisma.service.js';
import type { PriceUpdate } from '../src/integrations/marketplace.interface.js';
import {
  UnprocessableEntityException,
  NotFoundException,
} from '@nestjs/common';

function fixture() {
  const config = { exchangeRate: new D(4), markupMultiplier: new D(1.5) };
  const row = (id: string, cost: number, override: number | null = null) => ({
    id,
    sku: id,
    providerProduct: { netPrice: new D(cost) },
    overridePrice: override === null ? null : new D(override),
  });
  const low = row('low', 2),
    high = row('high', 6);
  const pages = [
    { id: 's', channel: 'SHOPEE', variations: [low, high] },
    { id: 'l', channel: 'LAZADA', variations: [row('laz', 1)] },
    { id: 'w', channel: 'WEBSITE', variations: [row('web', 1)] },
  ];
  const tx = {
    $executeRaw: async () => {},
    pricingConfig: {
      findUniqueOrThrow: async () => config,
      update: async ({ data }: { data: typeof config }) =>
        Object.assign(config, data),
    },
    listing: {
      findMany: async ({
        where,
      }: {
        where: { variations?: { some: { id: string } } };
      }) =>
        pages.filter(
          (p) =>
            !where.variations ||
            p.variations.some((v) => v.id === where.variations?.some.id),
        ),
    },
    variation: {
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { overridePrice: number | null };
      }) => {
        const item = pages
          .flatMap((p) => p.variations)
          .find((v) => v.id === where.id)!;
        item.overridePrice =
          data.overridePrice === null ? null : new D(data.overridePrice);
      },
    },
  };
  const db = {
    ...tx,
    $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaService;
  const pushed: PriceUpdate[] = [];
  const client = {
    updatePrices: async (batch: PriceUpdate[]) => {
      pushed.push(...batch);
      return batch.length;
    },
  };
  const api = new PricingController(
    new PricingManagementService(db, pricing, client, client),
  );
  return { api, high, low, pushed };
}
test('6x is safe, 7x warns, one extra sen rejects without writes or pushes', async () => {
  const { api, high, pushed } = fixture();
  assert.equal(
    (await api.override('high', { overridePrice: 72 })).warnings.length,
    0,
  );
  assert.equal(
    (await api.override('high', { overridePrice: 84 })).warnings.length,
    1,
  );
  await assert.rejects(
    api.override('high', { overridePrice: 84.01 }),
    UnprocessableEntityException,
  );
  await assert.rejects(
    api.updateConfig({ exchangeRate: 3 }),
    UnprocessableEntityException,
  );
  assert.equal((await api.config()).exchangeRate, 4);
  assert.equal(high.overridePrice?.toNumber(), 84);
  assert.equal(pushed.length, 2);
  await api.reset('high');
  assert.equal(high.overridePrice, null);
  assert.deepEqual(pushed.at(-1), { sku: 'high', priceMyr: '36.00' });
});
test('reset cannot violate the hard limit, global changes skip overrides and website', async () => {
  const { api, low, high, pushed } = fixture();
  low.overridePrice = new D(20);
  high.overridePrice = new D(100);
  await assert.rejects(api.reset('low'), UnprocessableEntityException);
  assert.equal(low.overridePrice.toNumber(), 20);
  assert.equal(pushed.length, 0);
  assert.deepEqual((await api.updateConfig({ exchangeRate: 5 })).sync, {
    mode: 'mock',
    SHOPEE: 0,
    LAZADA: 1,
  });
  assert.deepEqual(pushed, [{ sku: 'laz', priceMyr: '7.50' }]);
  assert.equal((await api.config()).markupMultiplier, 1.5);
});
test('invalid inputs and missing SKUs are rejected', async () => {
  const { api } = fixture();
  for (const input of [
    {},
    { exchangeRate: 0 },
    { unexpected: 3 },
    { markupMultiplier: -1 },
  ])
    assert.throws(() => api.updateConfig(input));
  for (const overridePrice of [0, -1, 1.333, null, '12'])
    assert.throws(() => api.override('high', { overridePrice }));
  await assert.rejects(api.reset('missing'), NotFoundException);
});

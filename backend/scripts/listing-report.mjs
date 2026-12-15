import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Channel, Prisma } from '../dist/generated/prisma/client.js';
import { GroupingService } from '../dist/listings/grouping.service.js';
import { PricingService } from '../dist/listings/pricing.service.js';
import { PLATFORM_RULES } from '../dist/listings/platform-rules.js';

const {
  data: { list, total },
} = JSON.parse(
  readFileSync(
    new URL('../../data/provider-products.json', import.meta.url),
    'utf8',
  ),
);
const pricing = new PricingService();
const grouping = new GroupingService(pricing);
const config = {
  exchangeRate: new Prisma.Decimal(4),
  markupMultiplier: new Prisma.Decimal(1.5),
};
const lines = [
  '# Listing plan at default prices',
  '',
  'Each combination of data and duration in one row is a purchasable variation. Daily allowances reset each day. Standard plans share the displayed allowance over the entire trip. Prices are in MYR using 4.00 MYR/USD and a 1.50 multiplier.',
  '',
  'Regenerate from the catalogue with `npm run --silent report:listings` in backend/ after building.',
  '',
  '| Channel | Listings | Distinct products | Largest listing | Highest ratio |',
  '| --- | ---: | ---: | ---: | ---: |',
];
const details = [];
for (const channel of Object.values(Channel)) {
  const cells = list.map((p) => ({
    providerProductId: p.productCode,
    productCode: p.productCode,
    sku: channel + '-' + p.productCode,
    destination: [...p.countryCodeList].sort().join('_'),
    productType: p.productType,
    days: p.usagePeriod,
    data:
      p.productType === 'DAILY_PACK'
        ? (p.highSpeed ?? 'Unlimited')
        : p.dataTotal + p.dataUnit,
    price: pricing.calculateSellingPrice(
      new Prisma.Decimal(p.netPrice),
      config,
    ),
  }));
  const groups = grouping.groupProducts(cells, channel);
  const codes = groups.flatMap((g) => g.cells.map((c) => c.productCode));
  assert.equal(codes.length, total);
  assert.equal(new Set(codes).size, total);
  const rows = groups.map((g) => grouping.summarize(g));
  const rules = PLATFORM_RULES[channel];
  assert.ok(
    rows.every((r) => r.isValid && r.priceRatio <= rules.groupingPriceRatio),
  );
  lines.push(
    '| ' +
      [
        channel,
        rows.length,
        total,
        Math.max(...rows.map((r) => r.variationCount)),
        Math.max(...rows.map((r) => r.priceRatio)).toFixed(4) + '×',
      ].join(' | ') +
      ' |',
  );
  details.push(
    '',
    '## ' + channel,
    '',
    channel === 'SHOPEE'
      ? 'Two tiers, up to 50 SKUs. The internal target is 6× and the hard limit is 7×.'
      : channel === 'LAZADA'
        ? 'Two tiers, up to 60 SKUs. No price ratio cap.'
        : 'One page per destination and plan type.',
    '',
    '| Destination | Plan | Data | Days | SKUs | MYR | Ratio |',
    '| --- | --- | --- | --- | ---: | ---: | ---: |',
  );
  for (const r of rows)
    details.push(
      '| ' +
        [
          r.destination,
          r.productType === 'DAILY_PACK' ? 'Daily' : 'Standard',
          r.dataOptions.join(', '),
          r.daysOptions.join(', '),
          r.variationCount,
          r.minPrice.toFixed(2) + '–' + r.maxPrice.toFixed(2),
          r.priceRatio.toFixed(4) + '×',
        ].join(' | ') +
        ' |',
    );
}
console.log([...lines, ...details].join('\n'));

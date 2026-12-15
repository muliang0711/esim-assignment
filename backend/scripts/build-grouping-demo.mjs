import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Prisma } from '../dist/generated/prisma/client.js';
import { GroupingService } from '../dist/listings/grouping.service.js';
import { PricingService } from '../dist/listings/pricing.service.js';
import { PLATFORM_RULES } from '../dist/listings/platform-rules.js';

const pricing = new PricingService();
const service = new GroupingService(pricing);
const config = {
  exchangeRate: new Prisma.Decimal(4),
  markupMultiplier: new Prisma.Decimal(1.5),
};
const catalogue = JSON.parse(
  readFileSync(
    new URL('../../data/provider-products.json', import.meta.url),
    'utf8',
  ),
).data.list;
const products = catalogue.map((p) => ({
  productCode: p.productCode,
  destination: [...p.countryCodeList].sort().join('_'),
  productType: p.productType,
  days: p.usagePeriod,
  data:
    p.productType === 'DAILY_PACK'
      ? (p.highSpeed ?? 'Unlimited')
      : p.dataTotal + p.dataUnit,
  price: pricing.calculateSellingPrice(new Prisma.Decimal(p.netPrice), config),
}));
const scenarios = {
  SHOPEE: { ...PLATFORM_RULES.SHOPEE },
  LAZADA: PLATFORM_RULES.LAZADA,
  WEBSITE: PLATFORM_RULES.WEBSITE,
  SHOPEE5: { ...PLATFORM_RULES.SHOPEE, groupingPriceRatio: 5 },
  SHOPEE7: { ...PLATFORM_RULES.SHOPEE, groupingPriceRatio: 7 },
};
const totals = Object.fromEntries(Object.keys(scenarios).map((k) => [k, 0]));
const groups = {};

// Replay the recurrence in integer sen to retain the cut tree and first-cut scores.
// Assert every leaf against the production service before publishing the demo.
function solveGrid(prices, rules) {
  const memo = new Map(),
    candidates = [];
  let hits = 0;
  function solve(t, b, l, r) {
    const key = [t, b, l, r].join(',');
    if (memo.has(key)) {
      hits++;
      return memo.get(key);
    }
    const cells = prices.slice(t, b).flatMap((row) => row.slice(l, r));
    const count = cells.length;
    let best;
    if (
      count <= rules.maxSkus &&
      Math.max(...cells) <= rules.groupingPriceRatio * Math.min(...cells)
    ) {
      best = { count: 1, score: count * count, tree: null };
    } else {
      function compare(axis, at, a, other) {
        const n = a.count + other.count,
          score = a.score + other.score;
        if (t === 0 && b === prices.length && l === 0 && r === prices[0].length)
          candidates.push([axis, at, n, score]);
        if (!best || n < best.count || (n === best.count && score < best.score))
          best = { count: n, score, tree: [axis, at, a.tree, other.tree] };
      }
      for (let i = l + 1; i < r; i++)
        compare('days', i, solve(t, b, l, i), solve(t, b, i, r));
      for (let i = t + 1; i < b; i++)
        compare('data', i, solve(t, i, l, r), solve(i, b, l, r));
    }
    memo.set(key, best);
    return best;
  }
  const result = solve(0, prices.length, 0, prices[0].length);
  return {
    tree: result.tree,
    candidates,
    count: result.count,
    computed: memo.size,
    hits,
  };
}

for (const group of service.groupProducts(products, 'WEBSITE')) {
  const { destination, productType, cells } = group;
  const { dataOptions: data, daysOptions: days } = service.summarize(group);
  const matrix = data.map((d) =>
    days.map((day) => cells.find((c) => c.data === d && c.days === day)),
  );
  const prices = matrix.map((row) =>
    row.map((c) => c.price.mul(100).toNumber()),
  );
  const plans = {};
  for (const [key, rules] of Object.entries(scenarios)) {
    const channel = key.startsWith('SHOPEE') ? 'SHOPEE' : key;
    const plan = solveGrid(prices, rules);
    const leaves = [];
    function walk(tree, t, b, l, r) {
      if (!tree) {
        leaves.push(
          matrix
            .slice(t, b)
            .flatMap((row) => row.slice(l, r))
            .map((c) => c.productCode),
        );
        return;
      }
      const [axis, at, left, right] = tree;
      if (axis === 'days') {
        walk(left, t, b, l, at);
        walk(right, t, b, at, r);
      } else {
        walk(left, t, at, l, r);
        walk(right, at, b, l, r);
      }
    }
    walk(plan.tree, 0, data.length, 0, days.length);
    // Only the isolated build process varies the target. The running API is untouched.
    const old = PLATFORM_RULES[channel];
    try {
      PLATFORM_RULES[channel] = rules;
      const expected = service.groupProducts(cells, channel);
      assert.deepEqual(
        leaves,
        expected.map((g) => g.cells.map((c) => c.productCode)),
      );
      assert.ok(expected.every((g) => service.summarize(g).isValid));
    } finally {
      PLATFORM_RULES[channel] = old;
    }
    totals[key] += plan.count;
    plans[key] = plan;
  }
  groups[destination + '-' + productType] = { data, days, prices, plans };
}
const output = new URL('../../docs/grouping-demo.html', import.meta.url);
const source = readFileSync(output, 'utf8');
const slot =
  /(<script id="catalogue" type="application\/json">)[\s\S]*?(<\/script>)/;
assert.ok(slot.test(source));
const payload = JSON.stringify({
  totals,
  groups,
  scenarios,
  total: catalogue.length,
}).replaceAll('<', '\\u003c');
writeFileSync(
  output,
  source.replace(slot, (_, a, b) => a + payload + b),
);
console.log(
  'Verified all',
  Object.keys(groups).length,
  'groups against GroupingService.',
  totals,
);

import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { Channel } from '../generated/prisma/client.js';
import type { Cell, Grid } from './listing.types.js';
import { PLATFORM_RULES } from './platform-rules.js';
import { PricingService } from './pricing.service.js';

const names: Record<string, string> = {
  TH: 'Thailand',
  CN: 'China',
  SG: 'Singapore',
  VN: 'Vietnam',
  HK_MO: 'Hong Kong & Macau',
};
const options = (cells: Cell[]) => ({
  dataOptions: [...new Set(cells.map((c) => c.data))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  ),
  daysOptions: [...new Set(cells.map((c) => c.days))].sort((a, b) => a - b),
});

@Injectable()
export class GroupingService {
  constructor(private readonly pricing: PricingService) {}
  groupProducts(products: Cell[], channel: Channel): Grid[] {
    const groups = new Map<string, Cell[]>();
    for (const cell of products) {
      const key = cell.destination + ':' + cell.productType;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(cell);
    }
    return [...groups.keys()].sort().flatMap((key) =>
      this.splitGrid(groups.get(key)!, channel).map((cells) => {
        const { destination, productType } = cells[0];
        const { dataOptions, daysOptions } = options(cells);
        const duration =
          daysOptions.length === 1
            ? daysOptions[0]
            : daysOptions[0] + '–' + daysOptions.at(-1);
        const title = [
          names[destination] ?? destination,
          productType === 'DAILY_PACK' ? 'Daily' : 'Data Plan',
          dataOptions.join('/'),
          duration,
          duration === 1 ? 'Day' : 'Days',
        ].join(' ');
        return { channel, destination, productType, title, cells };
      }),
    );
  }

  summarize({ channel, destination, productType, title, cells }: Grid) {
    const { dataOptions, daysOptions } = options(cells);
    const { minPrice, maxPrice, priceRatio } = this.pricing.range(
      cells.map((c) => c.price),
    );
    const rules = PLATFORM_RULES[channel];
    const isValid =
      cells.length === dataOptions.length * daysOptions.length &&
      new Set(cells.map((c) => c.data + ':' + c.days)).size === cells.length &&
      cells.every(
        (c) => c.destination === destination && c.productType === productType,
      ) &&
      rules.maxTiers >= 2 &&
      cells.length <= rules.maxSkus &&
      maxPrice.lte(minPrice.mul(rules.maxPriceRatio));
    return {
      channel,
      destination,
      productType,
      title,
      dataOptions,
      daysOptions,
      variationCount: cells.length,
      minPrice: minPrice.toNumber(),
      maxPrice: maxPrice.toNumber(),
      priceRatio,
      isValid,
    };
  }

  // Try every straight cut along data or duration. Memoize subrectangles.
  private splitGrid(cells: Cell[], channel: Channel) {
    const { dataOptions, daysOptions } = options(cells);
    const { maxSkus, groupingPriceRatio } = PLATFORM_RULES[channel];
    const matrix = dataOptions.map(() =>
      Array<Cell | undefined>(daysOptions.length),
    );
    for (const c of cells) {
      const row = matrix[dataOptions.indexOf(c.data)],
        col = daysOptions.indexOf(c.days);
      if (row[col])
        throw new UnprocessableEntityException(
          'Duplicate data/day option: ' + c.productCode,
        );
      row[col] = c;
    }
    const memo = new Map<string, Cell[][]>();
    function solve(
      top: number,
      bottom: number,
      left: number,
      right: number,
    ): Cell[][] {
      const key = [top, bottom, left, right].join(',');
      const cached = memo.get(key);
      if (cached) return cached;
      const block: Cell[] = [];
      for (let r = top; r < bottom; r++)
        for (let d = left; d < right; d++) {
          const c = matrix[r][d];
          if (c) block.push(c);
        }
      let best: Cell[][] = [];
      if (block.length) {
        const full = block.length === (bottom - top) * (right - left);
        let min = block[0].price,
          max = min;
        for (const c of block) {
          if (c.price.lt(min)) min = c.price;
          if (c.price.gt(max)) max = c.price;
        }
        if (
          full &&
          block.length <= maxSkus &&
          max.lte(min.mul(groupingPriceRatio))
        )
          best = [block];
        else {
          // Prefer balanced listings when two partitions have the same count.
          let score = Infinity;
          function consider(a: Cell[][], b: Cell[][]) {
            const count = a.length + b.length;
            if (best.length && count > best.length) return;
            const candidate = a.concat(b);
            const imbalance = candidate.reduce(
              (sum, g) => sum + g.length ** 2,
              0,
            );
            if (!best.length || count < best.length || imbalance < score) {
              best = candidate;
              score = imbalance;
            }
          }
          for (let i = left + 1; i < right; i++)
            consider(solve(top, bottom, left, i), solve(top, bottom, i, right));
          for (let i = top + 1; i < bottom; i++)
            consider(solve(top, i, left, right), solve(i, bottom, left, right));
        }
      }
      memo.set(key, best);
      return best;
    }
    return solve(0, dataOptions.length, 0, daysOptions.length);
  }
}

import type { Channel } from '../generated/prisma/client.js';
export const PLATFORM_RULES = {
  SHOPEE: { maxTiers: 2, maxSkus: 50, groupingPriceRatio: 6, maxPriceRatio: 7 },
  LAZADA: {
    maxTiers: 2,
    maxSkus: 60,
    groupingPriceRatio: Infinity,
    maxPriceRatio: Infinity,
  },
  WEBSITE: {
    maxTiers: Infinity,
    maxSkus: Infinity,
    groupingPriceRatio: Infinity,
    maxPriceRatio: Infinity,
  },
} satisfies Record<
  Channel,
  {
    maxTiers: number;
    maxSkus: number;
    groupingPriceRatio: number;
    maxPriceRatio: number;
  }
>;

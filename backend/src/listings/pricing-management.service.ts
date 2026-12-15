import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type PricingConfig } from '../generated/prisma/client.js';
import type { PriceUpdate } from '../integrations/marketplace.interface.js';
import { ShopeeClient } from '../integrations/shopee.client.js';
import { LazadaClient } from '../integrations/lazada.client.js';
import { PricingService } from './pricing.service.js';
import { PLATFORM_RULES } from './platform-rules.js';

type Change =
  | { id: string; overridePrice: number | null }
  | { config: { exchangeRate?: number; markupMultiplier?: number } };
function settings(config: PricingConfig) {
  return {
    exchangeRate: config.exchangeRate.toNumber(),
    markupMultiplier: config.markupMultiplier.toNumber(),
  };
}
@Injectable()
export class PricingManagementService {
  constructor(
    private readonly db: PrismaService,
    private readonly pricing: PricingService,
    private readonly shopee: ShopeeClient,
    private readonly lazada: LazadaClient,
  ) {}
  async getConfig() {
    return settings(
      await this.db.pricingConfig.findUniqueOrThrow({ where: { id: 1 } }),
    );
  }

  async change(change: Change) {
    const { result, warnings, batches } = await this.db.$transaction(
      async (tx) => {
        // Serialize price edits with draft generation so two valid edits cannot jointly break the cap.
        await tx.$executeRaw`LOCK TABLE "Listing", "Variation" IN SHARE ROW EXCLUSIVE MODE`;
        const current = await tx.pricingConfig.findUniqueOrThrow({
          where: { id: 1 },
        });
        const edit = 'id' in change ? change : undefined;
        const proposed =
          'config' in change
            ? { ...settings(current), ...change.config }
            : settings(current);
        const next = {
          exchangeRate: new Prisma.Decimal(proposed.exchangeRate),
          markupMultiplier: new Prisma.Decimal(proposed.markupMultiplier),
        };
        const pages = await tx.listing.findMany({
          where: edit ? { variations: { some: { id: edit.id } } } : {},
          include: {
            variations: {
              include: { providerProduct: { select: { netPrice: true } } },
            },
          },
        });
        if (edit && !pages.length)
          throw new NotFoundException('Variation not found');
        const batches: Record<'SHOPEE' | 'LAZADA', PriceUpdate[]> = {
          SHOPEE: [],
          LAZADA: [],
        };
        const warnings = [];
        let price: number | undefined;
        for (const page of pages) {
          if (!page.variations.length) continue;
          const prices = page.variations.map((v) => {
            const target = edit && edit.id === v.id;
            const override = target
              ? edit.overridePrice === null
                ? null
                : new Prisma.Decimal(edit.overridePrice)
              : v.overridePrice;
            const cost = v.providerProduct.netPrice;
            const value = this.pricing.calculateSellingPrice(
              cost,
              next,
              override,
            );
            if (target) price = value.toNumber();
            if (
              page.channel !== 'WEBSITE' &&
              !value.eq(
                this.pricing.calculateSellingPrice(
                  cost,
                  current,
                  v.overridePrice,
                ),
              )
            ) {
              batches[page.channel].push({
                sku: v.sku,
                priceMyr: value.toFixed(2),
              });
            }
            return value;
          });
          const { groupingPriceRatio, maxPriceRatio } =
            PLATFORM_RULES[page.channel];
          if (!Number.isFinite(maxPriceRatio)) continue;
          const { minPrice, maxPrice, priceRatio } = this.pricing.range(prices);
          const details = {
            listingId: page.id,
            title: page.title,
            minPrice: minPrice.toNumber(),
            maxPrice: maxPrice.toNumber(),
            priceRatio,
            groupingPriceRatio,
            maxPriceRatio,
          };
          if (maxPrice.gt(minPrice.mul(maxPriceRatio))) {
            const others = prices.filter(
              (_, i) => page.variations[i].id !== edit?.id,
            );
            const bounds =
              edit && others.length
                ? {
                    minimumAllowedPrice: Prisma.Decimal.max(...others)
                      .div(maxPriceRatio)
                      .toDecimalPlaces(2, Prisma.Decimal.ROUND_CEIL)
                      .toNumber(),
                    maximumAllowedPrice: Prisma.Decimal.min(...others)
                      .mul(maxPriceRatio)
                      .toNumber(),
                  }
                : {};
            throw new UnprocessableEntityException({
              statusCode: 422,
              message: 'Proposed prices exceed the Shopee price ratio limit',
              ...details,
              ...bounds,
            });
          }
          if (maxPrice.gt(minPrice.mul(groupingPriceRatio)))
            warnings.push({
              ...details,
              message: 'Price ratio exceeds the grouping target',
            });
        }
        if (edit)
          await tx.variation.update({
            where: { id: edit.id },
            data: { overridePrice: edit.overridePrice },
          });
        else await tx.pricingConfig.update({ where: { id: 1 }, data: next });
        return {
          result: edit ? { ...edit, price } : proposed,
          warnings,
          batches,
        };
      },
      { timeout: 30000 },
    );
    // Only dispatch changed MYR prices once the complete local edit commits.
    const sync = {
      mode: 'mock',
      SHOPEE: batches.SHOPEE.length
        ? await this.shopee.updatePrices(batches.SHOPEE)
        : 0,
      LAZADA: batches.LAZADA.length
        ? await this.lazada.updatePrices(batches.LAZADA)
        : 0,
    };
    return { ...result, warnings, sync };
  }
}

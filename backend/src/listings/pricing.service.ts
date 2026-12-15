import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type PricingConfig } from '../generated/prisma/client.js';
@Injectable()
export class PricingService {
  calculateSellingPrice(
    cost: Prisma.Decimal,
    config: Pick<PricingConfig, 'exchangeRate' | 'markupMultiplier'>,
    override?: Prisma.Decimal | null,
  ) {
    const price = (
      override ?? cost.mul(config.exchangeRate).mul(config.markupMultiplier)
    ).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (!price.isPositive() || price.isZero())
      throw new UnprocessableEntityException(
        'Selling price must be at least RM0.01',
      );
    return price;
  }
  range(prices: Prisma.Decimal[]) {
    const minPrice = Prisma.Decimal.min(...prices),
      maxPrice = Prisma.Decimal.max(...prices);
    return {
      minPrice,
      maxPrice,
      priceRatio: maxPrice.div(minPrice).toDecimalPlaces(4).toNumber(),
    };
  }
}

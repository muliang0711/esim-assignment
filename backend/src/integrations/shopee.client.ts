import { Injectable, Logger } from '@nestjs/common';
import type {
  MarketplaceClient,
  PriceUpdate,
} from './marketplace.interface.js';

@Injectable()
export class ShopeeClient implements MarketplaceClient {
  async updatePrices(changes: PriceUpdate[]) {
    Logger.log(
      { mode: 'mock', count: changes.length, sample: changes[0] },
      'ShopeeClient',
    );
    return changes.length;
  }
}

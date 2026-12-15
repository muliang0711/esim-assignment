import { Injectable, Logger } from '@nestjs/common';
import type {
  MarketplaceClient,
  PriceUpdate,
} from './marketplace.interface.js';

@Injectable()
export class LazadaClient implements MarketplaceClient {
  async updatePrices(changes: PriceUpdate[]) {
    Logger.log(
      { mode: 'mock', count: changes.length, sample: changes[0] },
      'LazadaClient',
    );
    return changes.length;
  }
}

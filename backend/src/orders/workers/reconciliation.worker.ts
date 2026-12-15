import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PurchaseService } from '../purchase.service.js';

@Injectable()
export class ReconciliationWorker {
  constructor(private readonly purchases: PurchaseService) {}
  @Cron('*/10 * * * * *', {
    waitForCompletion: true,
    disabled: process.env.ORDER_WORKERS_ENABLED === 'false',
  })
  async tick() {
    await this.purchases.run('PROCESSING');
  }
}

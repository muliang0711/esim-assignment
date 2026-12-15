import { ScheduleModule } from '@nestjs/schedule';
import { PurchaseService } from './purchase.service.js';
import { PurchaseWorker } from './workers/purchase.worker.js';
import { ReconciliationWorker } from './workers/reconciliation.worker.js';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module.js';
import { ListingsModule } from '../listings/listings.module.js';
import { ProviderClient } from '../integrations/provider.client.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { ProviderEventsService } from './provider-events.service.js';

@Module({
  imports: [ScheduleModule.forRoot(), PrismaModule, ListingsModule],
  controllers: [OrdersController],
  providers: [
    PurchaseService,
    PurchaseWorker,
    ReconciliationWorker,
    ProviderClient,
    OrdersService,
    ProviderEventsService,
  ],
})
export class OrdersModule {}

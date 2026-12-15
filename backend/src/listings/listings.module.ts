import { PricingManagementService } from './pricing-management.service.js';
import { PricingController } from './pricing.controller.js';
import { ShopeeClient } from '../integrations/shopee.client.js';
import { LazadaClient } from '../integrations/lazada.client.js';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module.js';
import { ListingsController } from './listings.controller.js';
import { ListingsService } from './listings.service.js';
import { GroupingService } from './grouping.service.js';
import { PricingService } from './pricing.service.js';

@Module({
  imports: [PrismaModule],
  exports: [PricingService],
  controllers: [ListingsController, PricingController],
  providers: [
    ListingsService,
    GroupingService,
    PricingService,
    PricingManagementService,
    ShopeeClient,
    LazadaClient,
  ],
})
export class ListingsModule {}

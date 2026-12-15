import { ReportsModule } from './reports/reports.module.js';
import { RefundsModule } from './refunds/refunds.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { ListingsModule } from './listings/listings.module.js';
import {
  Controller,
  Get,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaModule } from './database/prisma.module.js';
import { PrismaService } from './database/prisma.service.js';
import { ProductsModule } from './products/products.module.js';

@Controller()
class HealthController {
  constructor(private readonly prisma: PrismaService) {}
  @Get('health')
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
    return { status: 'ok' };
  }
}
@Module({
  imports: [
    PrismaModule,
    ProductsModule,
    ListingsModule,
    OrdersModule,
    RefundsModule,
    ReportsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}

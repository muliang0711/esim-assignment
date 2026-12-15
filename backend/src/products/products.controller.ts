import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';

@Controller('products')
export class ProductsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get('summary')
  async summary() {
    const groups = await this.prisma.providerProduct.groupBy({
      by: ['destination', 'productType'],
      _count: true,
      orderBy: [{ destination: 'asc' }, { productType: 'asc' }],
    });
    return { total: groups.reduce((sum, row) => sum + row._count, 0), groups };
  }
}

import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module.js';
import { ProductsController } from './products.controller.js';
@Module({ imports: [PrismaModule], controllers: [ProductsController] })
export class ProductsModule {}

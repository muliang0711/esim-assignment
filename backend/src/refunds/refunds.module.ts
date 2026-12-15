import { Module } from '@nestjs/common';
import { PrismaModule } from '../database/prisma.module.js';
import { RefundPolicyService } from './refund-policy.service.js';
import { RefundsController } from './refunds.controller.js';
import { RefundsService } from './refunds.service.js';
@Module({
  imports: [PrismaModule],
  controllers: [RefundsController],
  providers: [RefundsService, RefundPolicyService],
})
export class RefundsModule {}

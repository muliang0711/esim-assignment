import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { refundRequest, creditRequest } from './refund-policy.service.js';
import { RefundsService } from './refunds.service.js';

const example = {
  schema: {
    type: 'object',
    example: {
      externalRefundId: 'refund-001',
      esimUnitId: 'Replace with unit UUID',
      reason: 'Trip cancelled',
      buyerRefundMyr: 1,
    },
  },
};
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException(result.error.issues);
  return result.data;
}
@ApiTags('Refunds')
@Controller()
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}
  @Post('refunds')
  @ApiBody(example)
  website(@Body() body: unknown) {
    return this.refunds.request('WEBSITE', parse(refundRequest, body));
  }
  @Post('mock/webhooks/:channel/refunds')
  @ApiBody(example)
  marketplace(@Param('channel') channel: string, @Body() body: unknown) {
    return this.refunds.request(
      parse(z.enum(['SHOPEE', 'LAZADA']), channel),
      parse(refundRequest, body),
    );
  }
  @Get('refunds')
  list() {
    return this.refunds.list();
  }
  @Get('refunds/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.get(id);
  }
  @Patch('refunds/:id/approve')
  approve(@Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.change(id, 'approve');
  }
  @Patch('refunds/:id/reject')
  reject(@Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.change(id, 'reject');
  }
  @Patch('refunds/:id/complete')
  complete(@Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.change(id, 'complete');
  }
  @Patch('refunds/:id/provider-credit')
  @ApiBody({
    schema: {
      type: 'object',
      example: { providerCreditUsd: 0, exchangeRate: 4 },
    },
  })
  credit(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.refunds.change(id, parse(creditRequest, body));
  }
}

import {
  applyDecorators,
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBody, ApiTags, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';
import { Channel } from '../generated/prisma/client.js';
import { ReportsService, filters, settlementInput } from './reports.service.js';
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException(parsed.error.issues);
  return parsed.data;
}
function ReportFilters() {
  return applyDecorators(
    ApiQuery({ name: 'channel', enum: Channel, required: false }),
    ...['from', 'to'].map((name) =>
      ApiQuery({
        name,
        type: String,
        format: 'date',
        description: 'Order date in Malaysia, inclusive',
        required: false,
      }),
    ),
  );
}
@ApiTags('Profit and reporting')
@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}
  @Post('orders/:id/settlements')
  @ApiBody({
    schema: {
      type: 'object',
      description:
        'Net payout already includes platform fees. Omit platformFeeMyr if unknown. Enter zero only for confirmed zero fees.',
      example: {
        referenceId: 'payout-001',
        netAmountMyr: 92,
        platformFeeMyr: 8,
        includedRefundMyr: 0,
        settledAt: '2026-12-14T12:00:00+08:00',
      },
    },
  })
  record(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.reports.record(id, parse(settlementInput, body));
  }
  @Get('orders/:id/profit')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.reports.detail(id);
  }
  @Get('reports/orders')
  @ReportFilters()
  orders(@Query() query: unknown) {
    return this.reports.orders(parse(filters, query));
  }
  @Get('reports/profit-by-channel')
  @ReportFilters()
  channels(@Query() query: unknown) {
    return this.reports.report(parse(filters, query));
  }
}

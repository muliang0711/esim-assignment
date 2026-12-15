import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { OrdersService, paidOrder } from './orders.service.js';
import { ProviderEventsService } from './provider-events.service.js';

const example = {
  schema: {
    type: 'object',
    example: {
      externalOrderId: 'demo-001',
      items: [
        { sku: 'Replace with a channel SKU from listing detail', quantity: 2 },
      ],
    },
  },
};
function parse<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException(result.error.issues);
  return result.data;
}
@ApiTags('Orders')
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly events: ProviderEventsService,
  ) {}
  @Post('orders')
  @ApiBody(example)
  website(@Body() body: unknown) {
    return this.orders.place('WEBSITE', parse(paidOrder, body));
  }
  @Post('mock/webhooks/:channel/orders')
  @ApiBody(example)
  marketplace(@Param('channel') channel: string, @Body() body: unknown) {
    return this.orders.place(
      parse(z.enum(['SHOPEE', 'LAZADA']), channel),
      parse(paidOrder, body),
    );
  }
  @Get('orders/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(id);
  }
  @Post('webhooks/provider')
  @HttpCode(200)
  provider(@Body() body: unknown) {
    return this.events.receive(parse(z.record(z.string(), z.unknown()), body));
  }
  @Post('mock/units/:id/usage')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', example: { orderStatus: 'INUSE' } } })
  usage(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.events.simulateUsage(
      id,
      parse(
        z.strictObject({
          orderStatus: z.enum([
            'NOTACTIVE',
            'ACTIVATED',
            'INUSE',
            'USED',
            'EXPIRED',
          ]),
        }),
        body,
      ).orderStatus,
    );
  }
  @Post('mock/units/:id/result')
  @HttpCode(200)
  @ApiBody({ schema: { type: 'object', example: { success: true } } })
  simulate(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.events.simulate(
      id,
      parse(z.strictObject({ success: z.boolean() }), body).success,
    );
  }
}

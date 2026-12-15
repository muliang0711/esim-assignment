import {
  applyDecorators,
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Channel } from '../generated/prisma/client.js';
import { ListingsService } from './listings.service.js';

const querySchema = z.strictObject({
  channel: z.enum(Channel).optional(),
  destination: z
    .string()
    .regex(/^[A-Z]{2}(_[A-Z]{2})*$/)
    .optional(),
});
function filters(query: unknown) {
  const result = querySchema.safeParse(query);
  if (!result.success) throw new BadRequestException(result.error.issues);
  return result.data;
}
function FilterOptions() {
  return applyDecorators(
    ApiQuery({ name: 'channel', enum: Channel, required: false }),
    ApiQuery({
      name: 'destination',
      type: String,
      required: false,
      description: 'CN, HK_MO, SG, TH or VN',
    }),
  );
}

@ApiTags('Listings')
@Controller('listings')
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}
  @Get('preview')
  @FilterOptions()
  preview(@Query() query: unknown) {
    return this.listings.plan(filters(query));
  }
  @Post('generate')
  @FilterOptions()
  generate(@Query() query: unknown) {
    return this.listings.plan(filters(query), true);
  }
  @Get()
  @FilterOptions()
  list(@Query() query: unknown) {
    return this.listings.list(filters(query));
  }
  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.listings.detail(id);
  }
}

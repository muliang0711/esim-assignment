import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { ApiTags, ApiBody } from '@nestjs/swagger';
import { z } from 'zod';
import { PricingManagementService } from './pricing-management.service.js';

const factor = z.number().positive().lt(1e8).multipleOf(0.000001);
const configSchema = z
  .strictObject({
    exchangeRate: factor.optional(),
    markupMultiplier: factor.optional(),
  })
  .refine(
    (v) => Object.keys(v).length > 0,
    'Provide at least one pricing setting',
  );
const overrideSchema = z.strictObject({
  overridePrice: z
    .number()
    .positive()
    .multipleOf(0.01)
    .lte(Number.MAX_SAFE_INTEGER / 100),
});
function parse<T>(schema: z.ZodType<T>, body: unknown) {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException(result.error.issues);
  return result.data;
}
@ApiTags('Pricing')
@Controller()
export class PricingController {
  constructor(private readonly pricing: PricingManagementService) {}
  @Get('pricing/config')
  config() {
    return this.pricing.getConfig();
  }
  @Patch('pricing/config')
  @ApiBody({
    schema: {
      type: 'object',
      minProperties: 1,
      additionalProperties: false,
      properties: {
        exchangeRate: { type: 'number', example: 4.5 },
        markupMultiplier: { type: 'number', example: 1.6 },
      },
    },
  })
  updateConfig(@Body() body: unknown) {
    return this.pricing.change({ config: parse(configSchema, body) });
  }
  @Patch('variations/:id/price')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['overridePrice'],
      additionalProperties: false,
      properties: {
        overridePrice: {
          type: 'number',
          example: 29.9,
          minimum: 0.01,
          multipleOf: 0.01,
        },
      },
    },
  })
  override(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.pricing.change({ id, ...parse(overrideSchema, body) });
  }
  @Delete('variations/:id/price')
  reset(@Param('id', ParseUUIDPipe) id: string) {
    return this.pricing.change({ id, overridePrice: null });
  }
}

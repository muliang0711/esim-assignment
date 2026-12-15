import { readFileSync } from 'node:fs';
import { z } from 'zod';

const product = z
  .object({
    productCode: z.string().min(1),
    productName: z.string().min(1),
    countryCodeList: z.array(z.string().regex(/^[A-Z]{2}$/)).nonempty(),
    usagePeriod: z.int().positive(),
    validityPeriod: z.int().positive(),
    netPrice: z.number().nonnegative(),
    activeType: z.string(),
    ruleDesc: z.string(),
  })
  .and(
    z.discriminatedUnion('productType', [
      z.object({
        productType: z.literal('DAILY_PACK'),
        dataLimited: z.literal('N'),
        highSpeed: z.string().optional(),
      }),
      z.object({
        productType: z.literal('DATA_PACK'),
        dataLimited: z.literal('Y'),
        dataTotal: z.int().positive(),
        dataUnit: z.string().min(1),
      }),
    ]),
  );

export function parseCatalogue(input: unknown) {
  const {
    data: { total, list },
  } = z
    .object({
      code: z.literal('0000'),
      data: z.object({ total: z.int().positive(), list: z.array(product) }),
    })
    .parse(input);
  if (total !== list.length) throw new Error('Incomplete catalogue');
  if (new Set(list.map((row) => row.productCode)).size !== total)
    throw new Error('Duplicate productCode');
  return list.map((row) => ({
    ...row,
    destination: [...row.countryCodeList].sort().join('_'),
    dataLimited: row.dataLimited === 'Y',
    dataTotal: row.productType === 'DATA_PACK' ? row.dataTotal : null,
    dataUnit: row.productType === 'DATA_PACK' ? row.dataUnit : null,
    highSpeed:
      row.productType === 'DAILY_PACK' ? (row.highSpeed ?? null) : null,
  }));
}
export function readCatalogue() {
  return parseCatalogue(
    JSON.parse(
      readFileSync(
        new URL('../../data/provider-products.json', import.meta.url),
        'utf8',
      ),
    ),
  );
}

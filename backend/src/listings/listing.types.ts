import type {
  Channel,
  ProductType,
  Prisma,
} from '../generated/prisma/client.js';
export interface Cell {
  providerProductId: string;
  productCode: string;
  destination: string;
  productType: ProductType;
  data: string;
  days: number;
  price: Prisma.Decimal;
  sku: string;
}
export interface Grid {
  channel: Channel;
  destination: string;
  productType: ProductType;
  title: string;
  cells: Cell[];
}
export type Filters = { channel?: Channel; destination?: string };

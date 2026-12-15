import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import {
  Channel,
  type Prisma,
  type PricingConfig,
  type ProviderProduct,
} from '../generated/prisma/client.js';
import { GroupingService } from './grouping.service.js';
import { PricingService } from './pricing.service.js';
import type { Cell, Filters, Grid } from './listing.types.js';

const include = {
  variations: { include: { providerProduct: true }, orderBy: { sku: 'asc' } },
} as const;
type Stored = Prisma.ListingGetPayload<{ include: typeof include }>;
type Existing = Stored['variations'][number];

@Injectable()
export class ListingsService {
  constructor(
    private readonly db: PrismaService,
    private readonly grouping: GroupingService,
    private readonly pricing: PricingService,
  ) {}

  private cell(
    product: ProviderProduct,
    channel: Channel,
    config: PricingConfig,
    variation?: Existing,
  ): Cell {
    const { id, productCode, productType, destination, usagePeriod, netPrice } =
      product;
    return {
      providerProductId: id,
      productCode,
      destination,
      productType,
      days: usagePeriod,
      data:
        productType === 'DAILY_PACK'
          ? (product.highSpeed ?? 'Unlimited')
          : String(product.dataTotal) + product.dataUnit,
      price: this.pricing.calculateSellingPrice(
        netPrice,
        config,
        variation?.overridePrice,
      ),
      sku: variation?.sku ?? channel + '-' + productCode,
    };
  }

  async plan(filters: Filters, save = false) {
    return this.db.$transaction(
      async (tx) => {
        if (save)
          await tx.$executeRaw`LOCK TABLE "Listing", "Variation" IN SHARE ROW EXCLUSIVE MODE`;
        const config = await tx.pricingConfig.findUniqueOrThrow({
          where: { id: 1 },
        });
        const products = await tx.providerProduct.findMany({
          where: { isActive: true, destination: filters.destination },
        });
        const reports = [];
        for (const channel of filters.channel
          ? [filters.channel]
          : Object.values(Channel)) {
          const stored = await tx.listing.findMany({
            where: { channel, destination: filters.destination },
            include,
          });
          const variations = stored.flatMap((l) => l.variations);
          const existing = new Map(
            variations.map((v) => [v.providerProductId, v]),
          );
          if (existing.size !== variations.length)
            throw new ConflictException(
              'Multiple variations for one channel product',
            );
          const cells = products.map((p) =>
            this.cell(p, channel, config, existing.get(p.id)),
          );
          const grids = this.grouping.groupProducts(cells, channel);
          const listings = grids.map((g) => this.grouping.summarize(g));
          const totalVariations = grids.reduce((n, g) => n + g.cells.length, 0);
          const unique = new Set(
            grids.flatMap((g) => g.cells.map((c) => c.providerProductId)),
          );
          if (
            totalVariations !== products.length ||
            unique.size !== products.length ||
            listings.some((l) => !l.isValid)
          )
            throw new ConflictException('Invalid catalogue partition');
          if (save) await this.persist(tx, grids, stored, existing, unique);
          reports.push({
            channel,
            totalProducts: products.length,
            totalListings: listings.length,
            totalVariations,
            coverage: products.length ? 100 : 0,
            listings,
          });
        }
        return filters.channel ? reports[0] : reports;
      },
      { timeout: 30000 },
    );
  }

  // Reuse draft pages by title. Move existing variations without rewriting
  // their IDs, channel-specific prices or SKUs.
  private async persist(
    tx: Prisma.TransactionClient,
    grids: Grid[],
    stored: Stored[],
    existing: Map<string, Existing>,
    active: Set<string>,
  ) {
    if (
      stored.some(
        (l) =>
          l.status !== 'DRAFT' ||
          l.externalListingId !== null ||
          l.variations.some(
            (v) =>
              v.externalVariationId !== null ||
              !v.isActive ||
              !active.has(v.providerProductId),
          ),
      )
    )
      throw new ConflictException(
        'Automatic regeneration requires local drafts with active products and variations',
      );
    const remaining = new Map(stored.map((l) => [l.id, l]));
    const inserts: Prisma.VariationCreateManyInput[] = [];
    for (const { cells, ...page } of grids) {
      const match = [...remaining.values()].find(
        (l) =>
          l.title === page.title &&
          l.destination === page.destination &&
          l.productType === page.productType,
      );
      const listingId =
        match?.id ?? (await tx.listing.create({ data: page })).id;
      remaining.delete(listingId);
      const move: string[] = [];
      for (const { providerProductId, sku } of cells) {
        const current = existing.get(providerProductId);
        if (!current) inserts.push({ listingId, providerProductId, sku });
        else if (current.listingId !== listingId) move.push(current.id);
      }
      if (move.length)
        await tx.variation.updateMany({
          where: { id: { in: move } },
          data: { listingId },
        });
    }
    if (inserts.length) await tx.variation.createMany({ data: inserts });
    if (remaining.size)
      await tx.listing.deleteMany({
        where: { id: { in: [...remaining.keys()] }, variations: { none: {} } },
      });
  }

  private describe(row: Stored, config: PricingConfig) {
    const { variations, ...listing } = row;
    const cells = variations.map((v) =>
      this.cell(v.providerProduct, row.channel, config, v),
    );
    if (!cells.length) return { ...listing, variationCount: 0, isValid: false };
    return { ...listing, ...this.grouping.summarize({ ...listing, cells }) };
  }

  async list(where: Filters) {
    const config = await this.db.pricingConfig.findUniqueOrThrow({
      where: { id: 1 },
    });
    const rows = await this.db.listing.findMany({
      where,
      include,
      orderBy: [{ channel: 'asc' }, { title: 'asc' }],
    });
    return rows.map((row) => this.describe(row, config));
  }

  async detail(id: string) {
    const row = await this.db.listing.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Listing not found');
    const config = await this.db.pricingConfig.findUniqueOrThrow({
      where: { id: 1 },
    });
    return {
      ...this.describe(row, config),
      variations: row.variations.map(({ providerProduct, ...v }) => {
        const { productCode, data, days, price } = this.cell(
          providerProduct,
          row.channel,
          config,
          { ...v, providerProduct },
        );
        return { ...v, productCode, data, days, price: price.toNumber() };
      }),
    };
  }
}

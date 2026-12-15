import {
  Injectable,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";
import { PrismaService } from "../database/prisma.service.js";
import { Channel, Prisma } from "../generated/prisma/client.js";
import { PricingService } from "../listings/pricing.service.js";
import { PurchaseService } from "./purchase.service.js";

export const paidOrder = z
  .strictObject({
    externalOrderId: z.string().trim().min(1).max(100),
    items: z
      .array(
        z.strictObject({
          sku: z.string().trim().min(1),
          quantity: z.int().positive(),
        }),
      )
      .min(1),
  })
  .refine(
    (o) => o.items.reduce((n, i) => n + i.quantity, 0) <= 100,
    "Local demo supports up to 100 units per request",
  );
type Input = z.infer<typeof paidOrder>;

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly pricing: PricingService,
    private readonly purchases: PurchaseService,
  ) {}

  async place(channel: Channel, input: Input) {
    const { externalOrderId } = input;
    const quantities = new Map<string, number>();
    for (const i of input.items)
      quantities.set(i.sku, (quantities.get(i.sku) ?? 0) + i.quantity);
    const skus = [...quantities.keys()].sort();
    const requestHash = createHash("sha256")
      .update(JSON.stringify(skus.map((s) => [s, quantities.get(s)])))
      .digest("hex");
    const id = await this.db.$transaction(async (tx) => {
      const key = channel + ":" + externalOrderId;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
      const existing = await tx.order.findUnique({
        where: { channel_externalOrderId: { channel, externalOrderId } },
      });
      if (existing) {
        if (existing.requestHash !== requestHash)
          throw new ConflictException(
            "Order ID already used with different items",
          );
        return existing.id;
      }
      const variations = await tx.variation.findMany({
        where: {
          sku: { in: skus },
          isActive: true,
          listing: { channel, status: { not: "INACTIVE" } },
          providerProduct: { isActive: true },
        },
        include: { providerProduct: true },
      });
      if (variations.length !== skus.length)
        throw new UnprocessableEntityException(
          "Unknown, inactive or wrong-channel SKU",
        );
      const config = await tx.pricingConfig.findUniqueOrThrow({
        where: { id: 1 },
      });
      let totalAmount = new Prisma.Decimal(0);
      const items = variations.map((v) => {
        const { netPrice, productName, productCode } = v.providerProduct;
        const quantity = quantities.get(v.sku)!;
        const unitPrice = this.pricing.calculateSellingPrice(
          netPrice,
          config,
          v.overridePrice,
        );
        totalAmount = totalAmount.add(unitPrice.mul(quantity));
        return {
          sku: v.sku,
          variationId: v.id,
          productCode,
          productName,
          quantity,
          unitPrice,
          units: {
            create: Array.from({ length: quantity }, (_, i) => ({
              unitIndex: i + 1,
              costUsd: netPrice,
              exchangeRate: config.exchangeRate,
            })),
          },
        };
      });
      const order = await tx.order.create({
        data: {
          channel,
          externalOrderId,
          requestHash,
          totalAmount,
          items: { create: items },
        },
      });
      return order.id;
    });
    await this.purchases.run("PENDING", id);
    return this.get(id);
  }

  async get(id: string) {
    const order = await this.db.order.findUnique({
      where: { id },
      select: {
        id: true,
        channel: true,
        externalOrderId: true,
        totalAmount: true,
        createdAt: true,
        items: {
          orderBy: { sku: "asc" },
          select: {
            id: true,
            sku: true,
            productName: true,
            quantity: true,
            unitPrice: true,
            units: {
              orderBy: { unitIndex: "asc" },
              select: {
                id: true,
                unitIndex: true,
                status: true,
                providerOrderNo: true,
                failureCode: true,
                retryCount: true,
                lookupCount: true,
                nextRetryAt: true,
                lastAttemptAt: true,
                lastError: true,
                usageStatus: true,
                activatedAt: true,
                deliveryBlockedAt: true,
                refunds: {
                  select: {
                    id: true,
                    status: true,
                    buyerRefundMyr: true,
                    providerCreditStatus: true,
                  },
                },
                delivery: {
                  select: { method: true, deliveredAt: true, revokedAt: true },
                },
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException("Order not found");
    const units = order.items.flatMap((i) => i.units);
    const issued = units.filter((u) => u.status === "ISSUED").length;
    const failed = units.filter((u) => u.status === "FAILED").length;
    const blocked = units.filter((u) => u.deliveryBlockedAt).length;
    const refundedMyr = units
      .flatMap((u) => u.refunds)
      .filter((r) => r.status === "COMPLETED")
      .reduce((sum, r) => sum.add(r.buyerRefundMyr), new Prisma.Decimal(0));
    const refundStatus = refundedMyr.eq(order.totalAmount)
      ? "REFUNDED"
      : refundedMyr.gt(0)
        ? "PARTIALLY_REFUNDED"
        : blocked
          ? "APPROVED"
          : units.some((u) => u.refunds.some((r) => r.status === "REQUESTED"))
            ? "REQUESTED"
            : "NONE";
    const stopped = units.filter(
      (u) => u.status === "PENDING" && u.deliveryBlockedAt,
    ).length;
    const status = units.some((u) => u.status === "MANUAL_REVIEW")
      ? "MANUAL_REVIEW"
      : stopped === units.length
        ? "CANCELLED"
        : issued + failed + stopped < units.length
          ? "PROCESSING"
          : issued === units.length
            ? "COMPLETED"
            : failed === units.length
              ? "FAILED"
              : "PARTIAL";
    return { ...order, status, issued, failed, refundStatus, refundedMyr };
  }
}

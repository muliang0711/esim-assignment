-- CreateEnum
CREATE TYPE "UsageStatus" AS ENUM ('UNKNOWN', 'NOT_ACTIVATED', 'INSTALLED', 'ACTIVATED', 'IN_USE', 'EXPIRED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ProviderCreditStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'RECORDED');

-- AlterTable
ALTER TABLE "EsimUnit" ADD COLUMN     "activatedAt" TIMESTAMP(3),
ADD COLUMN     "deliveryBlockedAt" TIMESTAMP(3),
ADD COLUMN     "usageStatus" "UsageStatus" NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "usageUpdatedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Delivery" ADD COLUMN     "revokedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Refund" (
    "id" UUID NOT NULL,
    "esimUnitId" UUID NOT NULL,
    "channel" "Channel" NOT NULL,
    "externalRefundId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "usageStatus" "UsageStatus" NOT NULL,
    "buyerRefundMyr" DECIMAL(28,2) NOT NULL,
    "providerCreditUsd" DECIMAL(28,2),
    "creditExchangeRate" DECIMAL(14,6),
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "providerCreditStatus" "ProviderCreditStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "creditedAt" TIMESTAMP(3),

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Refund_esimUnitId_idx" ON "Refund"("esimUnitId");

-- CreateIndex
CREATE INDEX "Refund_requestedAt_idx" ON "Refund"("requestedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_channel_externalRefundId_esimUnitId_key" ON "Refund"("channel", "externalRefundId", "esimUnitId");

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_esimUnitId_fkey" FOREIGN KEY ("esimUnitId") REFERENCES "EsimUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE UNIQUE INDEX "Refund_one_non_rejected_per_unit"
ON "Refund" ("esimUnitId") WHERE "status" <> 'REJECTED';

ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amounts"
 CHECK ("buyerRefundMyr" > 0 AND "providerCreditUsd" >= 0 AND "creditExchangeRate" > 0);

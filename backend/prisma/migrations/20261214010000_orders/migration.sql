-- CreateEnum
CREATE TYPE "UnitStatus" AS ENUM ('PENDING', 'PROCESSING', 'ISSUED', 'FAILED');

-- CreateTable
CREATE TABLE "Order" (
    "id" UUID NOT NULL,
    "channel" "Channel" NOT NULL,
    "externalOrderId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "totalAmount" DECIMAL(28,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "variationId" UUID NOT NULL,
    "productCode" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(28,2) NOT NULL,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EsimUnit" (
    "id" UUID NOT NULL,
    "orderItemId" UUID NOT NULL,
    "unitIndex" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "providerOrderNo" TEXT,
    "costUsd" DECIMAL(28,2) NOT NULL,
    "exchangeRate" DECIMAL(14,6) NOT NULL,
    "status" "UnitStatus" NOT NULL DEFAULT 'PENDING',
    "failureCode" TEXT,
    "iccid" TEXT,
    "encryptedQrCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EsimUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Delivery" (
    "id" UUID NOT NULL,
    "esimUnitId" UUID NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'MOCK',
    "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "eventKey" TEXT NOT NULL,
    "eventType" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "providerKey" TEXT,
    "esimUnitId" UUID,
    "outcome" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("eventKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_channel_externalOrderId_key" ON "Order"("channel", "externalOrderId");

-- CreateIndex
CREATE INDEX "OrderItem_variationId_idx" ON "OrderItem"("variationId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderItem_orderId_variationId_key" ON "OrderItem"("orderId", "variationId");

-- CreateIndex
CREATE UNIQUE INDEX "EsimUnit_idempotencyKey_key" ON "EsimUnit"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "EsimUnit_providerOrderNo_key" ON "EsimUnit"("providerOrderNo");

-- CreateIndex
CREATE UNIQUE INDEX "EsimUnit_iccid_key" ON "EsimUnit"("iccid");

-- CreateIndex
CREATE UNIQUE INDEX "EsimUnit_orderItemId_unitIndex_key" ON "EsimUnit"("orderItemId", "unitIndex");

-- CreateIndex
CREATE UNIQUE INDEX "Delivery_esimUnitId_key" ON "Delivery"("esimUnitId");

-- CreateIndex
CREATE INDEX "WebhookEvent_esimUnitId_idx" ON "WebhookEvent"("esimUnitId");

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_variationId_fkey" FOREIGN KEY ("variationId") REFERENCES "Variation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EsimUnit" ADD CONSTRAINT "EsimUnit_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_esimUnitId_fkey" FOREIGN KEY ("esimUnitId") REFERENCES "EsimUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookEvent" ADD CONSTRAINT "WebhookEvent_esimUnitId_fkey" FOREIGN KEY ("esimUnitId") REFERENCES "EsimUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CreateTable
CREATE TABLE "Settlement" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "channel" "Channel" NOT NULL,
    "referenceId" TEXT NOT NULL,
    "netAmountMyr" DECIMAL(28,2) NOT NULL,
    "includedRefundMyr" DECIMAL(28,2) NOT NULL DEFAULT 0,
    "settledAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Settlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Settlement_channel_referenceId_key" ON "Settlement"("channel", "referenceId");

-- CreateIndex
CREATE UNIQUE INDEX "Settlement_orderId_settledAt_key" ON "Settlement"("orderId", "settledAt");

-- CreateIndex
CREATE INDEX "Order_createdAt_idx" ON "Order"("createdAt");

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Settlement" ADD CONSTRAINT "nonnegative_included_refund" CHECK ("includedRefundMyr" >= 0);

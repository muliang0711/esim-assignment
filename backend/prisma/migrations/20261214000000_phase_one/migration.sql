-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Channel" AS ENUM ('WEBSITE', 'SHOPEE', 'LAZADA');

-- CreateEnum
CREATE TYPE "ProductType" AS ENUM ('DAILY_PACK', 'DATA_PACK');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "ProviderProduct" (
    "id" UUID NOT NULL,
    "productCode" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "countryCodeList" TEXT[],
    "productType" "ProductType" NOT NULL,
    "usagePeriod" INTEGER NOT NULL,
    "validityPeriod" INTEGER NOT NULL,
    "dataLimited" BOOLEAN NOT NULL,
    "dataTotal" INTEGER,
    "dataUnit" TEXT,
    "highSpeed" TEXT,
    "netPrice" DECIMAL(28,2) NOT NULL,
    "activeType" TEXT NOT NULL,
    "ruleDesc" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" UUID NOT NULL,
    "channel" "Channel" NOT NULL,
    "title" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "productType" "ProductType" NOT NULL,
    "externalListingId" TEXT,
    "status" "ListingStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Variation" (
    "id" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "providerProductId" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "externalVariationId" TEXT,
    "overridePrice" DECIMAL(28,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Variation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingConfig" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "exchangeRate" DECIMAL(14,6) NOT NULL DEFAULT 4.00,
    "markupMultiplier" DECIMAL(14,6) NOT NULL DEFAULT 1.50,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PricingConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProviderProduct_productCode_key" ON "ProviderProduct"("productCode");

-- CreateIndex
CREATE INDEX "ProviderProduct_destination_productType_idx" ON "ProviderProduct"("destination", "productType");

-- CreateIndex
CREATE INDEX "Listing_channel_destination_productType_idx" ON "Listing"("channel", "destination", "productType");

-- CreateIndex
CREATE UNIQUE INDEX "Listing_channel_externalListingId_key" ON "Listing"("channel", "externalListingId");

-- CreateIndex
CREATE UNIQUE INDEX "Variation_sku_key" ON "Variation"("sku");

-- CreateIndex
CREATE INDEX "Variation_providerProductId_idx" ON "Variation"("providerProductId");

-- CreateIndex
CREATE UNIQUE INDEX "Variation_listingId_providerProductId_key" ON "Variation"("listingId", "providerProductId");

-- CreateIndex
CREATE UNIQUE INDEX "Variation_listingId_externalVariationId_key" ON "Variation"("listingId", "externalVariationId");

-- AddForeignKey
ALTER TABLE "Variation" ADD CONSTRAINT "Variation_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Variation" ADD CONSTRAINT "Variation_providerProductId_fkey" FOREIGN KEY ("providerProductId") REFERENCES "ProviderProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "PricingConfig" ADD CONSTRAINT "single_positive_config"
 CHECK (id = 1 AND "exchangeRate" > 0 AND "markupMultiplier" > 0);
ALTER TABLE "ProviderProduct" ADD CONSTRAINT "valid_product"
 CHECK ("netPrice" >= 0 AND "usagePeriod" > 0 AND "validityPeriod" > 0);
ALTER TABLE "Variation" ADD CONSTRAINT "positive_override" CHECK ("overridePrice" > 0);

-- AlterEnum
ALTER TYPE "UnitStatus" ADD VALUE 'MANUAL_REVIEW';

-- AlterTable
ALTER TABLE "EsimUnit" ADD COLUMN     "lastAttemptAt" TIMESTAMP(3),
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "leaseToken" UUID,
ADD COLUMN     "lookupCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "nextRetryAt" TIMESTAMP(3),
ADD COLUMN     "retryCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "EsimUnit_status_nextRetryAt_idx" ON "EsimUnit"("status", "nextRetryAt");


UPDATE "EsimUnit" SET "nextRetryAt" = CURRENT_TIMESTAMP + interval '2 minutes'
WHERE status = 'PROCESSING' AND "deliveryBlockedAt" IS NULL;

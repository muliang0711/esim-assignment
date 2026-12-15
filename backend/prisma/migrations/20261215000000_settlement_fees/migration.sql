-- A missing fee breakdown is distinct from an explicitly fee-free payout.
ALTER TABLE "Settlement"
  ADD COLUMN "platformFeeMyr" DECIMAL(28,2),
  ADD CONSTRAINT "Settlement_platformFeeMyr_nonnegative" CHECK ("platformFeeMyr" >= 0);

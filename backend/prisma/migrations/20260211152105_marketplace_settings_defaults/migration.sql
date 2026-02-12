/*
  Warnings:

  - Made the column `serviceFee` on table `MarketplaceSettings` required. This step will fail if there are existing NULL values in that column.
  - Made the column `commissionRate` on table `MarketplaceSettings` required. This step will fail if there are existing NULL values in that column.
  - Made the column `shippingRules` on table `MarketplaceSettings` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "MarketplaceSettings" ADD COLUMN     "currency" "CurrencyCode" NOT NULL DEFAULT 'TRY',
ALTER COLUMN "serviceFee" SET NOT NULL,
ALTER COLUMN "serviceFee" SET DEFAULT 0,
ALTER COLUMN "commissionRate" SET NOT NULL,
ALTER COLUMN "commissionRate" SET DEFAULT 0,
ALTER COLUMN "shippingRules" SET NOT NULL,
ALTER COLUMN "shippingRules" SET DEFAULT '{}';

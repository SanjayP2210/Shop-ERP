-- City, postal code and country of the billing address, and notes, for suppliers and customers.
-- Only nullable columns: existing rows stay valid and are not rewritten. The grants and Row-Level
-- Security policies of both tables cover new columns.

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "city" VARCHAR(100),
ADD COLUMN     "country" CHAR(2),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "postal_code" VARCHAR(10);

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "city" VARCHAR(100),
ADD COLUMN     "country" CHAR(2),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "postal_code" VARCHAR(10);

-- Not expressible in the Prisma schema.
ALTER TABLE "customers" ADD CONSTRAINT "customers_country_check" CHECK ("country" ~ '^[A-Z]{2}$');
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_country_check" CHECK ("country" ~ '^[A-Z]{2}$');

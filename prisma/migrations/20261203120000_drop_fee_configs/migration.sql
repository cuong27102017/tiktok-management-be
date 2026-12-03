-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_fee_config_id_fkey";

-- AlterTable
ALTER TABLE "orders"
DROP COLUMN IF EXISTS "fee_config_id",
ALTER COLUMN "transaction_fee_rate_snap" SET DEFAULT 0,
ALTER COLUMN "processing_fee_snap" SET DEFAULT 0,
ALTER COLUMN "packaging_fee_snap" SET DEFAULT 0,
ALTER COLUMN "other_program_fee_snap" SET DEFAULT 0;

-- DropTable
DROP TABLE IF EXISTS "category_commission_rates";

-- DropTable
DROP TABLE IF EXISTS "fee_configs";

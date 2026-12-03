-- AlterTable
ALTER TABLE "orders"
ADD COLUMN "gross_amount" BIGINT,
ADD COLUMN "settlement_status" INTEGER,
ADD COLUMN "settlement_synced_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "order_items"
DROP CONSTRAINT "order_items_category_id_fkey",
ALTER COLUMN "category_id" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "order_items"
ADD CONSTRAINT "order_items_category_id_fkey"
FOREIGN KEY ("category_id") REFERENCES "product_categories"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

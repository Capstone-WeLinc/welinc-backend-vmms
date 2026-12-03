ALTER TABLE "outsourced_providers"
ADD COLUMN "deleted_at" TIMESTAMPTZ(6);

CREATE INDEX "outsourced_providers_deleted_at_idx"
ON "outsourced_providers"("deleted_at");

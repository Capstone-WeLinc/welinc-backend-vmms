DROP INDEX IF EXISTS "checklist_templates_type_key";

ALTER TABLE "checklist_templates"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "active_type" VARCHAR(100);

UPDATE "checklist_templates"
SET "active_type" = "type"
WHERE "deleted_at" IS NULL;
UPDATE "checklist_templates"
SET "is_active" = false
WHERE "deleted_at" IS NOT NULL;

CREATE UNIQUE INDEX "checklist_templates_active_type_key"
  ON "checklist_templates"("active_type");
CREATE UNIQUE INDEX "checklist_templates_type_version_key"
  ON "checklist_templates"("type", "version");

ALTER TABLE "checklist_items"
  ADD COLUMN "instruction" TEXT,
  ADD COLUMN "expected_result" TEXT,
  ADD COLUMN "requires_note" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "requires_photo" BOOLEAN NOT NULL DEFAULT false;

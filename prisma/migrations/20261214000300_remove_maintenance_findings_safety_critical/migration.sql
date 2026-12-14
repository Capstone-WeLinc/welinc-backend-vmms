DROP TABLE IF EXISTS "maintenance_findings";

ALTER TABLE "checklist_items"
  DROP COLUMN IF EXISTS "safety_critical";

DROP TYPE IF EXISTS "MaintenanceFindingStatus";
DROP TYPE IF EXISTS "MaintenanceFindingSeverity";

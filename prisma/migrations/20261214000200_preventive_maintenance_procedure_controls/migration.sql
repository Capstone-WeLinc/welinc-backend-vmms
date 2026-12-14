CREATE TYPE "MaintenanceFindingSeverity" AS ENUM (
  'ROUTINE',
  'IMPORTANT',
  'SAFETY_CRITICAL'
);

CREATE TYPE "MaintenanceFindingStatus" AS ENUM (
  'OPEN',
  'AWAITING_VERIFICATION',
  'VERIFIED'
);

ALTER TABLE "checklist_items"
  ADD COLUMN "safety_critical" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "measurement_label" VARCHAR(100),
  ADD COLUMN "measurement_unit" VARCHAR(30),
  ADD COLUMN "measurement_minimum" DECIMAL(12,4),
  ADD COLUMN "measurement_maximum" DECIMAL(12,4),
  ADD CONSTRAINT "checklist_items_measurement_configuration_check"
    CHECK (
      ("measurement_label" IS NULL AND "measurement_unit" IS NULL AND "measurement_minimum" IS NULL AND "measurement_maximum" IS NULL)
      OR
      ("measurement_label" IS NOT NULL AND "measurement_unit" IS NOT NULL AND ("measurement_minimum" IS NOT NULL OR "measurement_maximum" IS NOT NULL)
        AND ("measurement_minimum" IS NULL OR "measurement_maximum" IS NULL OR "measurement_minimum" <= "measurement_maximum"))
    );

CREATE TABLE "maintenance_findings" (
  "id" UUID NOT NULL,
  "schedule_id" UUID NOT NULL,
  "vehicle_id" UUID NOT NULL,
  "checklist_item_id" UUID NOT NULL,
  "severity" "MaintenanceFindingSeverity" NOT NULL,
  "status" "MaintenanceFindingStatus" NOT NULL DEFAULT 'OPEN',
  "finding" TEXT NOT NULL,
  "reported_by_id" UUID NOT NULL,
  "reported_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verified_by_id" UUID,
  "verified_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "maintenance_findings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "maintenance_findings_schedule_id_fkey"
    FOREIGN KEY ("schedule_id") REFERENCES "maintenance_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "maintenance_findings_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "maintenance_findings_checklist_item_id_fkey"
    FOREIGN KEY ("checklist_item_id") REFERENCES "checklist_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "maintenance_findings_verified_pair_check"
    CHECK (("verified_by_id" IS NULL) = ("verified_at" IS NULL))
);

CREATE UNIQUE INDEX "maintenance_findings_schedule_id_checklist_item_id_key"
  ON "maintenance_findings"("schedule_id", "checklist_item_id");
CREATE INDEX "maintenance_findings_vehicle_id_status_severity_idx"
  ON "maintenance_findings"("vehicle_id", "status", "severity");
CREATE INDEX "maintenance_findings_status_severity_reported_at_idx"
  ON "maintenance_findings"("status", "severity", "reported_at");

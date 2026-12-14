ALTER TABLE "fuel_anomalies"
ADD COLUMN "notified_last_followup_at" TIMESTAMPTZ(6);

UPDATE "fuel_anomalies"
SET "notified_last_followup_at" = "notified_day_7_at"
WHERE "notified_day_7_at" IS NOT NULL;

ALTER TABLE "maintenance_notifications"
  ADD COLUMN "channels_queued_at" TIMESTAMPTZ(6);

-- Do not enqueue historical in-app alerts for email or push delivery.
UPDATE "maintenance_notifications"
SET "channels_queued_at" = CURRENT_TIMESTAMP
WHERE "channels_queued_at" IS NULL;

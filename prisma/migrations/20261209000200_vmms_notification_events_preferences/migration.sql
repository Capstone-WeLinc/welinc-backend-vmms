ALTER TABLE "notifications"
  ADD COLUMN "event_code" VARCHAR(60),
  ADD COLUMN "channels_queued_at" TIMESTAMPTZ(6);

CREATE TABLE "vmms_notification_preferences" (
  "user_id" UUID NOT NULL,
  "odometer_reminder_email" BOOLEAN NOT NULL DEFAULT false,
  "odometer_reminder_push" BOOLEAN NOT NULL DEFAULT false,
  "scheduled_report_email" BOOLEAN NOT NULL DEFAULT false,
  "scheduled_report_push" BOOLEAN NOT NULL DEFAULT false,
  "system_announcement_email" BOOLEAN NOT NULL DEFAULT false,
  "system_announcement_push" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vmms_notification_preferences_pkey" PRIMARY KEY ("user_id")
);

CREATE TABLE "vmms_push_devices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "expo_token" VARCHAR(255) NOT NULL,
  "platform" VARCHAR(10) NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vmms_push_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vmms_push_devices_expo_token_key" ON "vmms_push_devices"("expo_token");
CREATE INDEX "vmms_push_devices_user_id_idx" ON "vmms_push_devices"("user_id");

CREATE TABLE "notification_deliveries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "notification_id" UUID,
  "maintenance_notification_id" UUID,
  "channel" VARCHAR(10) NOT NULL,
  "status" VARCHAR(12) NOT NULL DEFAULT 'QUEUED',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_error" VARCHAR(100),
  "delivered_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_deliveries_notification_id_fkey"
    FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notification_deliveries_maintenance_notification_id_fkey"
    FOREIGN KEY ("maintenance_notification_id") REFERENCES "maintenance_notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notification_deliveries_exactly_one_notification_check"
    CHECK (("notification_id" IS NULL) <> ("maintenance_notification_id" IS NULL))
);
CREATE UNIQUE INDEX "notification_deliveries_notification_id_channel_key"
  ON "notification_deliveries"("notification_id", "channel");
CREATE UNIQUE INDEX "notification_deliveries_maintenance_notification_id_channel_key"
  ON "notification_deliveries"("maintenance_notification_id", "channel");
CREATE INDEX "notification_deliveries_status_next_attempt_at_idx"
  ON "notification_deliveries"("status", "next_attempt_at");

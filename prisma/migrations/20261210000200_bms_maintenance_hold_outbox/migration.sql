CREATE TABLE "bms_maintenance_holds" (
    "id" UUID NOT NULL,
    "hold_request_id" UUID NOT NULL,
    "hold_id" UUID,
    "schedule_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'REQUESTED',
    "conflicts" JSONB NOT NULL DEFAULT '[]',
    "conflict_hash" CHAR(64),
    "last_error_code" VARCHAR(80),
    "confirmed_at" TIMESTAMPTZ(6),
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bms_maintenance_holds_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bms_maintenance_events" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "hold_id" UUID,
    "event_version" INTEGER NOT NULL,
    "event_type" VARCHAR(24) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_attempt_at" TIMESTAMPTZ(6),
    "last_error_code" VARCHAR(80),
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bms_maintenance_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bms_maintenance_holds_hold_request_id_key" ON "bms_maintenance_holds"("hold_request_id");
CREATE UNIQUE INDEX "bms_maintenance_holds_hold_id_key" ON "bms_maintenance_holds"("hold_id");
CREATE INDEX "bms_maintenance_holds_schedule_id_created_at_idx" ON "bms_maintenance_holds"("schedule_id", "created_at");
CREATE INDEX "bms_maintenance_holds_status_updated_at_idx" ON "bms_maintenance_holds"("status", "updated_at");
CREATE UNIQUE INDEX "bms_maintenance_events_event_id_key" ON "bms_maintenance_events"("event_id");
CREATE UNIQUE INDEX "bms_maintenance_events_schedule_id_event_version_key" ON "bms_maintenance_events"("schedule_id", "event_version");
CREATE INDEX "bms_maintenance_events_status_next_attempt_at_schedule_id_event_version_idx" ON "bms_maintenance_events"("status", "next_attempt_at", "schedule_id", "event_version");

ALTER TABLE "bms_maintenance_holds" ADD CONSTRAINT "bms_maintenance_holds_vehicle_id_fkey"
  FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bms_maintenance_events" ADD CONSTRAINT "bms_maintenance_events_hold_id_fkey"
  FOREIGN KEY ("hold_id") REFERENCES "bms_maintenance_holds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

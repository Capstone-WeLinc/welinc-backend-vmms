CREATE TABLE "bms_operational_handoffs" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "handoff_type" VARCHAR(32) NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "summary_id" VARCHAR(120),
    "revision" INTEGER,
    "payload" JSONB NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "decision_reason" VARCHAR(1000),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bms_operational_handoffs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bms_operational_handoffs_event_id_key"
    ON "bms_operational_handoffs"("event_id");
CREATE UNIQUE INDEX "bms_operational_handoffs_summary_id_revision_key"
    ON "bms_operational_handoffs"("summary_id", "revision");
CREATE INDEX "bms_operational_handoffs_type_status_received_idx"
    ON "bms_operational_handoffs"("handoff_type", "status", "received_at");
CREATE INDEX "bms_operational_handoffs_vehicle_received_idx"
    ON "bms_operational_handoffs"("vehicle_id", "received_at");

ALTER TABLE "bms_operational_handoffs"
    ADD CONSTRAINT "bms_operational_handoffs_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

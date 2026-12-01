CREATE TYPE "VrmsVehicleRegisterRequestStatus" AS ENUM ('WAITING', 'READY');

ALTER TABLE "vrms_retirement_decision_outbox"
ADD COLUMN "failed_at" TIMESTAMPTZ(6);

CREATE TABLE "vrms_vehicle_register_requests" (
    "event_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "plate_number" VARCHAR(20) NOT NULL,
    "normalized_plate" VARCHAR(20) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "garage_id" UUID,
    "note" TEXT,
    "requested_by_name" VARCHAR(150) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "VrmsVehicleRegisterRequestStatus" NOT NULL DEFAULT 'WAITING',
    "vehicle_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vrms_vehicle_register_requests_pkey" PRIMARY KEY ("request_id")
);

CREATE UNIQUE INDEX "vrms_vehicle_register_requests_event_id_key"
ON "vrms_vehicle_register_requests"("event_id");

CREATE INDEX "vrms_vehicle_register_requests_status_created_at_request_id_idx"
ON "vrms_vehicle_register_requests"("status", "created_at", "request_id");

CREATE INDEX "vrms_vehicle_register_requests_normalized_plate_status_idx"
ON "vrms_vehicle_register_requests"("normalized_plate", "status");

ALTER TABLE "vrms_vehicle_register_requests"
ADD CONSTRAINT "vrms_vehicle_register_requests_vehicle_id_fkey"
FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

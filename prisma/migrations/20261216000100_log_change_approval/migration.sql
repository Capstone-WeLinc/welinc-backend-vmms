ALTER TABLE "maintenance_schedule_cancellations"
ADD COLUMN "actor_role" VARCHAR(30);

CREATE TABLE "fuel_change_requests" (
    "id" UUID NOT NULL,
    "fill_up_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_email" VARCHAR(255) NOT NULL,
    "actor_role" VARCHAR(30) NOT NULL,
    "reason" TEXT NOT NULL,
    "review_status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "reviewed_by_id" UUID,
    "reviewed_by_email" VARCHAR(255),
    "review_reason" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "activated_at" TIMESTAMPTZ(6),
    "consumed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fuel_change_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "fuel_change_requests_fill_up_id_kind_created_at_idx"
ON "fuel_change_requests"("fill_up_id", "kind", "created_at");

CREATE INDEX "fuel_change_requests_review_status_created_at_idx"
ON "fuel_change_requests"("review_status", "created_at");

ALTER TABLE "fuel_change_requests"
ADD CONSTRAINT "fuel_change_requests_fill_up_id_fkey"
FOREIGN KEY ("fill_up_id") REFERENCES "fuel_fill_ups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

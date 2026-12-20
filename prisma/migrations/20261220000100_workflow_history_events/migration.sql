CREATE TABLE "workflow_history_events" (
    "id" UUID NOT NULL,
    "subject_type" VARCHAR(32) NOT NULL,
    "subject_id" UUID NOT NULL,
    "event_type" VARCHAR(48) NOT NULL,
    "actor_id" UUID,
    "actor_email" VARCHAR(255),
    "actor_role" VARCHAR(30),
    "source" VARCHAR(32) NOT NULL DEFAULT 'VMMS',
    "reason" TEXT,
    "from_status" VARCHAR(32),
    "to_status" VARCHAR(32),
    "details" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_history_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "workflow_history_events_subject_type_subject_id_created_at_id_idx"
    ON "workflow_history_events"("subject_type", "subject_id", "created_at", "id");
CREATE INDEX "workflow_history_events_subject_type_created_at_idx"
    ON "workflow_history_events"("subject_type", "created_at");
CREATE INDEX "workflow_history_events_actor_id_created_at_idx"
    ON "workflow_history_events"("actor_id", "created_at");

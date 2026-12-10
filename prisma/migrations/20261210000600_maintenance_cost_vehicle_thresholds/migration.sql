CREATE TABLE "maintenance_costing_vehicle_thresholds" (
    "vehicle_id" UUID NOT NULL,
    "threshold" DECIMAL(12,2) NOT NULL,
    "updated_by_id" UUID,
    "updated_by_email" VARCHAR(255),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_costing_vehicle_thresholds_pkey" PRIMARY KEY ("vehicle_id"),
    CONSTRAINT "maintenance_costing_vehicle_thresholds_threshold_positive_check"
        CHECK ("threshold" > 0),
    CONSTRAINT "maintenance_costing_vehicle_thresholds_vehicle_id_fkey"
        FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "maintenance_costing_vehicle_threshold_audit" (
    "id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "vehicle_plate" VARCHAR(20) NOT NULL,
    "action" VARCHAR(10) NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_email" VARCHAR(255) NOT NULL,
    "previous_threshold" DECIMAL(12,2),
    "new_threshold" DECIMAL(12,2),
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_costing_vehicle_threshold_audit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "maintenance_costing_vehicle_threshold_audit_action_check"
        CHECK ("action" IN ('SET', 'CLEAR')),
    CONSTRAINT "maintenance_costing_vehicle_threshold_audit_values_check"
        CHECK (
            (
                "action" = 'SET'
                AND "new_threshold" IS NOT NULL
                AND "new_threshold" > 0
            )
            OR (
                "action" = 'CLEAR'
                AND "previous_threshold" IS NOT NULL
                AND "previous_threshold" > 0
                AND "new_threshold" IS NULL
            )
        )
);

CREATE INDEX "maintenance_costing_vehicle_threshold_audit_changed_at_idx"
    ON "maintenance_costing_vehicle_threshold_audit"("changed_at");
CREATE INDEX "maintenance_costing_vehicle_threshold_audit_vehicle_id_changed_at_idx"
    ON "maintenance_costing_vehicle_threshold_audit"("vehicle_id", "changed_at");
CREATE INDEX "maintenance_costing_vehicle_threshold_audit_actor_id_changed_at_idx"
    ON "maintenance_costing_vehicle_threshold_audit"("actor_id", "changed_at");

CREATE TRIGGER vmms_protect_append_only
BEFORE UPDATE OR DELETE ON "maintenance_costing_vehicle_threshold_audit"
FOR EACH ROW EXECUTE FUNCTION vmms_protect_immutable_audit('actor_id', '', 'actor_email');

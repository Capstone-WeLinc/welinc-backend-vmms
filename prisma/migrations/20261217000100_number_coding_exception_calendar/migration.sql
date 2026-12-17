CREATE TYPE "NumberCodingExceptionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'REVOKED');
CREATE TYPE "NumberCodingExceptionScope" AS ENUM ('ALL_ROUTES', 'MAKATI_ONLY');
CREATE TYPE "NumberCodingCalendarAuditAction" AS ENUM ('CREATED', 'UPDATED', 'PUBLISHED', 'REVOKED');

CREATE TABLE "number_coding_calendar_state" (
    "id" VARCHAR(40) NOT NULL DEFAULT 'default',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "number_coding_calendar_state_pkey" PRIMARY KEY ("id")
);

INSERT INTO "number_coding_calendar_state" ("id", "revision") VALUES ('default', 0);

CREATE TABLE "number_coding_exceptions" (
    "id" UUID NOT NULL,
    "service_date" DATE NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "scope" "NumberCodingExceptionScope" NOT NULL,
    "suspend_from" VARCHAR(5),
    "suspend_until" VARCHAR(5),
    "authority" VARCHAR(120) NOT NULL,
    "authority_reference" VARCHAR(160) NOT NULL,
    "source_url" VARCHAR(2048) NOT NULL,
    "status" "NumberCodingExceptionStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID NOT NULL,
    "created_by_name" VARCHAR(255) NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "updated_by_name" VARCHAR(255) NOT NULL,
    "published_by_id" UUID,
    "published_by_name" VARCHAR(255),
    "review_note" VARCHAR(1000),
    "published_at" TIMESTAMPTZ(6),
    "revoked_by_id" UUID,
    "revoked_by_name" VARCHAR(255),
    "revoke_reason" VARCHAR(1000),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "number_coding_exceptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "number_coding_exceptions_suspend_from_format" CHECK ("suspend_from" IS NULL OR "suspend_from" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT "number_coding_exceptions_suspend_until_format" CHECK ("suspend_until" IS NULL OR "suspend_until" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT "number_coding_exceptions_interval_order" CHECK ("suspend_from" IS NULL OR "suspend_until" IS NULL OR "suspend_from" < "suspend_until"),
    CONSTRAINT "number_coding_exceptions_source_https" CHECK ("source_url" ~ '^https://'),
    CONSTRAINT "number_coding_exceptions_label_nonempty" CHECK (length(trim("label")) > 0),
    CONSTRAINT "number_coding_exceptions_authority_nonempty" CHECK (length(trim("authority")) > 0),
    CONSTRAINT "number_coding_exceptions_reference_nonempty" CHECK (length(trim("authority_reference")) > 0)
);

CREATE TABLE "number_coding_calendar_audits" (
    "id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "action" "NumberCodingCalendarAuditAction" NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_name" VARCHAR(255) NOT NULL,
    "reason" VARCHAR(1000),
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "number_coding_calendar_audits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "number_coding_calendar_audits_exception_id_fkey" FOREIGN KEY ("exception_id") REFERENCES "number_coding_exceptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "number_coding_exceptions_service_date_status_idx" ON "number_coding_exceptions"("service_date", "status");
CREATE INDEX "number_coding_exceptions_status_created_at_idx" ON "number_coding_exceptions"("status", "created_at");
CREATE INDEX "number_coding_calendar_audits_exception_id_created_at_idx" ON "number_coding_calendar_audits"("exception_id", "created_at");
CREATE INDEX "number_coding_calendar_audits_actor_id_created_at_idx" ON "number_coding_calendar_audits"("actor_id", "created_at");

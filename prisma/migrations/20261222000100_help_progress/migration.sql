CREATE TABLE "help_progress" (
  "auth_user_id" UUID NOT NULL,
  "welcome_dismissed_at" TIMESTAMPTZ(6),
  "steps_done" VARCHAR(30)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(30)[],
  "tips_seen" VARCHAR(30)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(30)[],
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "help_progress_pkey" PRIMARY KEY ("auth_user_id")
);

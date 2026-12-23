-- Grounded runs left after "...Get Off the Gate!" (owner, 2026-12-23).
ALTER TABLE "TimerUserSettings" ADD COLUMN "groundedRuns" INTEGER NOT NULL DEFAULT 0;

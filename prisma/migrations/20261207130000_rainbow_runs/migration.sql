-- Rainbow box borders left after a failed 3 AM Experiment (owner, 2026-12-07).
ALTER TABLE "TimerUserSettings" ADD COLUMN "rainbowRuns" INTEGER NOT NULL DEFAULT 0;

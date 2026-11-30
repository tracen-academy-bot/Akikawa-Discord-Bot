-- Owner, 2026-11-30: a quota change applies from the day it is made unless
-- told to cover the whole month, so each change is kept with its first day.
-- Also: the rank cutoffs' points, kept per game day for /club trend.

CREATE TABLE "QuotaChange" (
    "id" TEXT NOT NULL,
    "trackedCircleId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "day" INTEGER NOT NULL,
    "quota" BIGINT NOT NULL,
    "period" "QuotaPeriod" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuotaChange_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QuotaChange_trackedCircleId_year_month_day_key" ON "QuotaChange"("trackedCircleId", "year", "month", "day");

ALTER TABLE "QuotaChange" ADD CONSTRAINT "QuotaChange_trackedCircleId_fkey" FOREIGN KEY ("trackedCircleId") REFERENCES "TrackedCircle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CutoffReading" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "day" INTEGER NOT NULL,
    "cutoff" INTEGER NOT NULL,
    "points" BIGINT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CutoffReading_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CutoffReading_year_month_day_cutoff_key" ON "CutoffReading"("year", "month", "day", "cutoff");
CREATE INDEX "CutoffReading_year_month_idx" ON "CutoffReading"("year", "month");

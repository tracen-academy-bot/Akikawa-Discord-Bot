-- 2026-11-30: uma.moe's monthly points are through the day before the one in
-- progress, but the first readings were stored under the day in progress, a
-- day late. They are only hours old; the next cutoff refresh refills the
-- last 7 days from the circles around each cutoff, under the right day.
DELETE FROM "CutoffReading";

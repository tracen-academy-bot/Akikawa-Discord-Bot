-- Ungrounded (owner, 2026-12-24): trainer 457773317739380738's grounding from
-- "...Get Off the Gate!" is lifted, in every guild. Tracen After Dark lines
-- can come up for them again from their next ping, and the "Grounded" +2%
-- ends with it. One time only: finding the gate line again grounds them
-- again, as for anyone.
UPDATE "TimerUserSettings"
SET "groundedRuns" = 0, "updatedAt" = NOW()
WHERE "discordUserId" = '457773317739380738' AND "groundedRuns" > 0;

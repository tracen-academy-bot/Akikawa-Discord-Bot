-- Ungrounded again (owner, 2026-12-25): trainer 457773317739380738 found
-- "...Get Off the Gate!" again after 20261224100000_unground_trainer, so
-- their grounding is lifted once more, in every guild. One time only, as
-- before: the gate line still grounds them if it comes up again.
UPDATE "TimerUserSettings"
SET "groundedRuns" = 0, "updatedAt" = NOW()
WHERE "discordUserId" = '457773317739380738' AND "groundedRuns" > 0;

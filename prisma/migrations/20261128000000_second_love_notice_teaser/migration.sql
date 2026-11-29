-- Owner, 2026-11-28: a Second Love win was added under the notice while the
-- pre-win teaser stayed above it. Where a panel's notice has both, the teaser
-- (and the blank line after it) goes; the panel shows it on its next re-post.
UPDATE "TimerPanel"
SET "notice" = REPLACE("notice", E'*"To offer a perfect and complete victory – that is the proof of my love."* Show up and perform with Ramonu, or be made to try again. After all, it''s a special day at the Estate, and Ramonu accepts nothing less than perfection.\n\n', '')
WHERE "notice" LIKE '%To Ramonu, she''s always cared about the track.%'
  AND "notice" LIKE '%Show up and perform with Ramonu%';

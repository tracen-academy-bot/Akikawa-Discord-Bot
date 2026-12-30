-- Neo Universe's takeover of the notice when a server's first trainer
-- finishes Set 5.3 (owner, 2026-12-30): once per server, for 24 hours.
ALTER TABLE "TimerSettings" ADD COLUMN "tirelessNoticeAt" TIMESTAMP(3);
ALTER TABLE "TimerPanel" ADD COLUMN "heldNotice" TEXT;
ALTER TABLE "TimerPanel" ADD COLUMN "heldNoticeUntil" TIMESTAMP(3);
ALTER TABLE "TimerPanel" ADD COLUMN "takeoverText" TEXT;

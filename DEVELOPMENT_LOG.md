# Development Log

Newest first. Each entry records what changed and, more importantly, why.

---



## 2026-12-28: Set 5.3 notice: the role sits right after Neo's last sentence

Owner's ask: the sentence added earlier today ("See the night through to the end to earn (role).") is gone. The notice now ends "...Neo Universe will be waiting. (role mention)", as the Second Love notice does. `ScheduledNotice.role` no longer has a line of its own; `earlier` lists the endings a notice went out with before, so `postScheduledNotices` rewrites a panel still showing one of those (or no role at all) to the current form, once. A notice edited by hand is left alone. Tests in `scripts/test-timer.ts`.

## 2026-12-30: the takeover is off until the owner's text is in; its heading

Owner: "i'll handle the writing", then "i did say use the Neo Universe's thing ... FV up sure", and that the DM is their private cue to send the text and image. So First Victor and the DM ship now, and the takeover ships switched off.

- `TIRELESS_TAKEOVER_LIVE = false` (livePanel.ts): the scheduler does not call `runTirelessTakeover`. The code, tests and migration ship; the columns sit unused. `TIRELESS_TAKEOVER` is Claude's placeholder, to be replaced by the owner's text before this is turned on.
- Heading: during the takeover the box's heading is `TIRELESS_TAKEOVER_HEADING`, "Neo Universe's Heartfelt 『Signal』" (the owner's phrase; the last word is Claude's placeholder), not "Notice". `noticeBoxFor` picks it while the takeover's text is in the notice; `isStickyPiece` knows both headings. The takeover now marks the panel before setting the notice, so the first draw has the heading.
- Still to come from the owner: the text, the last word of the heading, a line for taking the notice back, an image with its source.

## 2026-12-30: a DM to the owner when a trainer reaches chapter 9 of Set 5.3

Owner: "set up a dm to me once someone is at 9/12 of 5.3". The set has 13 chapters, so this is chapter 9 of 13 (The Night Watch), 4 before the role. `storyHeadsUp` (rares.ts) returns the text only on a first find that brings the trainer to exactly nine chapters; the scheduler sends it to `STORY_HEADS_UP.owner` right after the find is saved, with the trainer's server name in small text, and logs a failed DM (DMs closed). Once per trainer; a trainer already past chapter 9 when this ships gets none.

## 2026-12-30: Neo Universe takes the notice for 24 hours on the first Set 5.3 finish

Owner: "we should fix the notice once someone has the role", then, after several rounds on her voice, "i like the long version and i lowk want it to hijack the notice for 24 hours... maybe 'takeover' complete". Text and who wrote which part: docs/special-sets/after-dark.md.

- `runTirelessTakeover` (livePanel.ts), from the scheduler's minute check. Start: the server has a first finisher (`firstTireless`, now exported from rares.ts) and `TimerSettings.tirelessNoticeAt` is null. Each panel's notice is kept in `TimerPanel.heldNotice`, replaced by `TIRELESS_TAKEOVER`, and `heldNoticeUntil` is set 24 hours on. `tirelessNoticeAt` is then set, so it happens once per server.
- End: at `heldNoticeUntil`, the takeover's text (`takeoverText`, as saved) is swapped back for the kept notice wherever it still is in the notice, so text added under it survives; a notice rewritten by hand is left alone.
- It is a poll, not a hook on the finishing ping, so a finish from before this shipped starts it too, within a minute of the deploy. That is intended, but means the "first" may be someone who finished a day or two earlier.
- Migration `20261230100000_tireless_takeover`: `TimerSettings.tirelessNoticeAt`; `TimerPanel.heldNotice`, `heldNoticeUntil`, `takeoverText`.
- Test note: the fake clients in test-timer.ts now answer only for their own channel. Before, every panel in the test database shared one fake channel, so a repost of another panel swept this one's pieces, and whether the restart check passed hung on row order.

## 2026-12-30: First Victor on Set 5.3

Owner: "first victor whenge". My reading: Set 3.5 shows its First Victor (Ramonu's Second Love) and Set 5.3 showed nothing. Now the Set 5.3 Specials page, personal and server, ends with `First Victor (『Late Night Darling』): @trainer, when` once anyone has found Signatures. `firstTireless` (rares.ts) takes the earliest find, or the kept first finder (`TimerFirstFinder`) when earlier, so no new table and no migration, and a finish made before this shipped counts. It shows on a locked Set 5.3 page too: the role is public since the launch notice. No notice is posted on the first finish; the owner has not asked for one.

## 2026-12-28: a restart no longer moves the sticky

Owner, with a screenshot of the board posted at 16:04 right under their own 15:47 post ("okay buddy wtf"); 16:04 is the minute PR 120's deploy started the bot. My reading, not confirmed by the owner: every startup reposted the sticky at the bottom, which put it under the owner's post, the one thing `STICKY_EXEMPT` exists to prevent. With six deploys that day it happened each time.

- `refreshPanelInPlace` (livePanel.ts): the board, panel and notice are edited where they are from the saved row, and pieces left behind are swept. It returns false, changing nothing, when a piece is missing or cannot be edited.
- `repostAllPanels` (startup) uses it first and reposts only on false. The 2026-12-07 purpose (a notice changed in the database shows after a restart) is kept; whether the sticky then has to move is still `checkAllStickies`' call, by the usual rules.

## 2026-12-28: the sticky is changed by one thing at a time

Owner, with a screenshot of the Set 5.3 notice without the role: "it showed up once then it didn't delete and overrode". Cause: at startup `repostAllPanels` and the first scheduler tick (`postScheduledNotices` -> `setPanelNotice`) ran together on the same channel with nothing between them. Each read the `TimerPanel` row before the other wrote, so the repost put up the notice text it had read earlier (without the role) after the update had already edited it in, and two reposts at once left a second trio nothing remembered. Every deploy restarts the bot, so the four deploys of the day each rolled this dice.

- `withPanelLock` (livePanel.ts): `postPanelPair` and `setPanelNotice` run one at a time per channel, each reading the row afresh once it holds the lock.
- `isStickyPiece` and a sweep in `postPanelPair`: any board, panel or notice by the bot in the channel's last 50 messages that the row does not remember is deleted on a repost, so a piece left behind (by this race, or by an old instance still up during a deploy, which an in-process lock cannot stop) is cleaned up at the next repost. Timer pings are not pieces and stay.
- Tests (test-timer.ts): a slow fake channel; a repost and a notice change together, both orders, and two reposts at once. Without the lock they fail the way the owner saw: the old notice wins, or six messages instead of three.

Same day, owner: "make it so that 5.2 ending secretly gate 5.1". Already so, nothing changed: Night Check Report's `after` lists all eleven Set 5.1 lines (3 AM Experiment included) and the eight catches, the existing check in test-scheduler.ts ("the finale waits on every other line of both sets") passes, and the Specials view shows an unfound line as "???" with no word of what it waits on.

## 2026-12-28: 『Late Night Darling』: the colours are forced

Owner: "just force color change. we do have gradient roles". `forceRoleColors` sets the gradient whenever the role does not already have it, over any colour picked in Discord, and falls back to the blue alone only if Discord refuses the gradient. The server-feature check is gone: the bot tries the gradient and lets Discord answer. `refreshRewardRoleColors` runs at startup, so a deploy recolours the role without waiting for a finisher. This replaces "only while the role has none" from the entry below.

## 2026-12-28: 『Late Night Darling』 gets its colours

Owner's ask: "blue and yellow", then a pick from ten sets Claude showed: set 7, "dawn after the all-nighter" ("clean for now"). The role is a gradient from a night blue (`#5B6CFF`) to a sunrise peach (`#FF9E7A`) where the server has gradient roles (the `ENHANCED_ROLE_COLORS` feature), else the blue alone (`LATE_NIGHT_COLORS`, `rewardRoleColors`). `ensureRewardRole` sets them only while the role has no colour, so a role the bot already made gets them and a colour picked in Discord is never changed. A failed colouring is logged and does not stop the role being given.

## 2026-12-28: Night shift x3; the bot controls the reward roles; a role for finishing Set 5.3

Three asks from the owner, on launch day for Set 5.3.

**Night shift.** From 22:00 to 06:00 JST, each Tracen After Dark line now counts three times in the pool, not twice (`NIGHT_SHIFT_WEIGHT` in `openers.ts`). The total chance of a special is unchanged. The Tireless buff (+3% at night for finishers) is not touched.

**The bot controls the reward roles** (`REWARD_ROLES`, `ensureRewardRole` in `rewards.ts`). Five roles: the three weekly ones, Ramonu's Second Love, and the new one. For each, a saved id wins. With none, or when that role was deleted, a server role of the same name is taken over as it is: nobody loses it and nothing about it changes. With none of that name, the bot makes one (no permissions, not mentionable). After that only the id counts, so a role can be renamed in Discord. The two earned roles (Second Love, Set 5.3) are found or made the first time someone earns them. The weekly ones are only found or made when asked on the website, because an unset weekly role means "no weekly role". Making a role in a guild with no settings row does not set off a weekly award (the new row counts last week as awarded).

**Role for finishing Set 5.3** (`TimerSettings.tirelessRoleId`, migration `20261228100000_tireless_role`). Given on the ping that shows Signatures, which adds `-# You obtained (role).` A role picked later goes to everyone who had already finished (`giveTirelessToFinishers`). The role's name is 『Late Night Darling』 (owner's pick, in Neo Universe's bracket style).

**Launch notice.** The Set 5.3 notice now ends with "See the night through to the end to earn (role)." (`ScheduledNotice.role`). The bot finds or makes the role when the notice is set, so the role exists in each server with a panel; the notice never pings. This was merged at 01:46 JST on the 29th, after the notice had gone out at 22:00 JST without the line, so a follow-up makes `postScheduledNotices` add the line to a panel still showing the notice exactly as it was set (one edited by hand since is left alone).

**Website.** The Training page has a "Reward roles" form for Club Managers: one picker per role (a server role, none, or "let the bot find or make it"), saved by `POST /timer/roles` behind the usual login, officer and CSRF checks. `/timer rewards` still works and now points to the website; its role options were left in place for tonight and can be removed after launch.

Not checked: the website form in a browser (the dashboard needs Discord sign-in), and a real role being made in Discord. The third weekly role's name in code, "Autorun Regulars", is a guess from a cut-off screenshot; it only matters if that role is ever unset and the bot is asked to find or make it. Tests: `scripts/test-scheduler.ts` ("reward roles", "night shift").

## 2026-12-28: Night Check Report: a divider before the closing note

Owner's ask: Set 5.2's finale now has a divider after Fuji's last line. Under it, the paw line is normal text, and only "(To be continued.)" is small. The text gains a `---` line there. `pingBox` already drew a divider for a `---` between two parts of the main text, but one sitting right before the `-#` subtext was dropped without a trace; it now draws the divider above the subtext (the finale no longer needs this, but the silent drop was a trap). Tests in `scripts/test-scheduler.ts`.

## 2026-12-27: One trainer ungrounded, a third time

Owner's ask: trainer `457773317739380738` was grounded by the gate line again. A third data migration (`20261227100000_unground_trainer_third`) sets their `groundedRuns` to 0 in every guild. One time only, as before. No code changes.

## 2026-12-25: One trainer ungrounded, again

Owner's ask: trainer `457773317739380738` was grounded again by the gate line. A second data migration (`20261226100000_unground_trainer_again`) sets their `groundedRuns` to 0 in every guild. One time only, as before. No code changes.

## 2026-12-25: Fan reports: a transfer at the turn of the month keeps their first day

Reported: HorseGirlGooner (viewer `682398580059`) was 10th in Cosmos's report with 177.83M and 22 days, while uma.moe had them 7th with 187.51M. They moved from another circle at the start of December. For such a member uma.moe sends the month's starting value negative (`[-798796946, 808477242, ...]`), and ingest drops negatives (2026-10-04: a value recorded in another circle), so they were counted from day 1's value: one day and 9.68M short.

`monthStartTransfer` (`src/lib/fans/ingest.ts`) keeps that one value as the member's start when day 1 has a real value no lower than it. A member who joined later in the month is unchanged: values before joining stay out. The stored row appears on the circle's next sync; no migration. Checked against the live payload for that circle: one member affected, the figure becomes 187.51M over 23 days. Tests in `scripts/test-fans.ts`.

## 2026-12-24: One trainer ungrounded

Owner's ask: trainer `457773317739380738` is no longer grounded. A data migration (`20261224100000_unground_trainer`) sets their `groundedRuns` to 0 in every guild. One time only: the gate line grounds them again if they find it again. No code changes.

## 2026-12-24: Tracen After Dark, part 3 (Set 5.3: The Tireless)

Opens on Monday 2026-12-28 at 22:00 JST (`AFTER_DARK_3_OPENS`, 13:00 UTC), with its notice (`2026-12-28-after-dark-3`). The chapters are the owner's, in `docs/special-sets/after-dark.md`, copied into code from there by script.

- **A story set** (`SpecialSet.story`), the first one. Its thirteen chapters are specials, but never in a pool or a boost (`STORY_SETS`, left out by `rarePoolFor`). The set is locked behind Night Check Report (`requires: 'after-dark-2.finale'`).
- **Delivery:** a new forced source, `story` (priority 2, between a guarantee and the tent's intro). Once the set is unlocked, on and open, each ping is the next unfound chapter, in list order, one per run, at any hour. It waits while the set is off, while the trainer is grounded, and before the launch. A chapter never repeats; it can be read again in Specials.
- **Boosts:** a chapter spends none (`ForcedPing.sparesBoosts`, a general field the scheduler honours). The owner had accepted the cost; sparing them is kinder and costs nothing.
- **The Tireless** (`TIRELESS_BUFF`): whoever has found the last chapter (Signatures) gets +3% special chance from their usual pool between 22:00 and 06:00 JST, for good. Nothing is stored: it is read from their finds. The last chapter says so in a footer; the Boosts view lists it at night and says when it returns by day.
- **Scene 6 is two pings** ("...at 3 AM," and "...Again."), so the titles of chapters 5 to 7 read as one sentence. Claude added `{user}` to Groove's "you go in" line in the second, so that ping still mentions the trainer.
- **One link in a text:** The Light Left On ends on the owner's reference link. The credit check now names it as the one exception.
- **`setsUnlockedBy`** no longer announces a set with no line open yet, so finding Night Check Report before the launch does not name Set 5.3 early.
- **`AFTER_DARK_SETS`** includes Set 5.3: grounding makes its next chapter wait. The night shift does nothing to it.
- **Media:** `tachyon-cafe.mp4`, from the artist's original upload (Fuengs), credited by link.
- **Tests:** block "tireless" in `scripts/test-scheduler.ts` (16 checks); every suite passes with today's clock and with the clock set after the launch.

## 2026-12-23: Tracen After Dark, part 2 (Set 5.2: Enforcers)

Opens at 22:00 JST on 2026-12-23 (`AFTER_DARK_2_OPENS`, 13:00 UTC), with its notice (`2026-12-23-after-dark-2`). Lines are in `docs/special-sets/after-dark.md`, copied into code from there.

- **Set 5.2, `after-dark-2`:** nine lines. Each catch has `after` on the Set 5.1 scene(s) it answers. Curfew at the Door needs all three runners (Oguri, Spe, Suzuka). The finale (Night Check Report) needs every other line of both sets. 3 AM Experiment has no catch.
- **Set 5.1 gains Victory Club After Hours,** opening with 5.2. Trainers who finished 5.1 get it woken (resting) by `wakeForNewLines`, as with any new line.
- **Cross-set closed lines are left out, not redirected** (`trainerPool`, `closedAcrossSets`). `redirectOpener` was built for the Mejiro Estate, inside one set. Across sets it would hand out 5.1 lines to a trainer who turned 5.1 off, and raise 5.1's odds (the finale alone would redirect for 19 lines). Same-set redirects (the finale to an unfound 5.2 catch) still work as before.
- **Grounded** (`GROUNDED_OUTCOMES` on "...Get Off the Gate!"): `TimerUserSettings.groundedRuns` = 30 (migration `20261223090000_grounded_runs`). While above 0, both After Dark sets count as off (`groundedSettings`, in the scheduler and the Boosts view), and a +2% extra chance (`GROUNDED_CHANCE`) applies to the rest of the pool. It counts down one per ping; a repeat starts it over.
- **Night shift covers both sets** (`AFTER_DARK_SETS`; `NIGHT_SET` kept for imports only).
- Tests: old 5.1 checks updated (11 lines; the Victory Club opens later); new checks for 5.2's size, timing, gating (including no leak from a turned-off 5.1), grounded, the night shift and the notice. Run with the real clock and with the clock shifted past 22:00 JST: all pass.

## 2026-12-22 — Tent copy: no em dash

- Owner: Air Groove's great-curse fortune had Fuku cut off with an em dash
  ("and—"); it is an en dash now ("and–"), like every other cut-off.
  Line ids are unchanged, so draws already made are unaffected.

---

## 2026-12-08 — Specials: "Jump to a set" menu; "(X of Y)" headers

- Owner: a way to find sets as there are more. Every Specials page (own and
  server lists) ends with a "Jump to a set..." menu listing every page by
  title, the current one marked (`jumpRow`, `SPECIALS_JUMP_PREFIX`,
  `handleSpecialJump`; the server list stays Club Managers only). A name
  search was not built: unfound specials are hidden, so it could only find
  what you already have.
- Owner: page headers read "**Set 1.1: Lobby Loungers 1** (2 of 12)" instead
  of "...: 2 of 12 found" (and "drawn" on Set 4).

---

## 2026-12-07 — Panels are reposted at startup

- Owner: "autorun /timer panel". `repostAllPanels` (livePanel.ts) reposts
  every panel (board, panel, notice) at startup, before the sticky check, so
  a notice changed in the database (e.g. by a migration) is shown after a
  deploy without anyone running `/timer panel`.

---

## 2026-12-07 — Set 5.1 opens at 22:00 JST; a set with nothing open is not complete

- Owner: launch Set 5.1 and its notice together at 22:00 JST
  (`AFTER_DARK_OPENS` = 2026-12-07T13:00Z on all ten lines; notice
  `2026-12-07-after-dark-1b` at 13:00Z, the owner's wording). #106 had
  posted its notice on deploy, early; the new key replaces it at 22:00.
- Bug found by the tests: `countsAsSet` counted a set with no open line as
  a set, so everyone would have had it "complete" (+100) before it opened.
  Now a set needs at least one open line.
- Re-applied the test fixes the lobby revert had undone (counts only lines
  open on each test's date). Tests pass now, after 22:00 JST and the next day.

---

## 2026-12-07 — Set 5.1: Tracen After Dark, part 1 (Rule-breakers)

- Owner: the first After Dark set, ten scenes of dorm life after lights-out,
  the owner's copy (docs/special-sets/after-dark.md). Set `after-dark`,
  number 5.1, name "Tracen After Dark: Rule-breakers", open to everyone.
  Ids `after-dark.<scene>`. "...Get in the Car!" plays
  `stay-gold-get-in-the-car.mp4` (720p, 11.4 MB: needs the server's 50 MB
  boost limit), credited to AnnaAnon.
- 3 AM Experiment outcomes, a hidden coin flip: success, +2% on After Dark
  lines for 20 runs; failure, the next 15 pings get a rainbow box border
  (`TimerUserSettings.rainbowRuns`, migration `20261207130000_rainbow_runs`;
  `rainbowAccent` cycles six colours; a repeat starts over).
- Night shift (owner): 22:00-06:00 JST, After Dark lines count twice in the
  usual pool (`nightWeighted`, applied in the scheduler and the Boosts view),
  so they come up twice as often and the rest a little less; the total
  chance is unchanged. The Boosts view says so at night.
- Pages: Set 4 (the tent) now sits between Set 3.5 and Set 5.1.
- No curfew check (owner). Part 2, the Enforcers, comes later as its own set.
- Notice `2026-12-07-after-dark-1`, posted on deploy.
- Tests pass with the real clock, at JST night and at JST day.

---

## 2026-11-30 — Cutoff history: the last 7 days from each band; reading day fixed

Fwoxie: "dig into history: go to the top x-y clubs and dig through the
entire list"; then "why not just grab the terminal clubs" (the band around
each cutoff, as the per-member averages do), "only do it for the last 7
days for now".

- **The last 7 days, at no extra cost** (`bandPointsByDay`). Each cutoff
  refresh (every 6 hours) already fetches the ~11 circles sampled around
  each cutoff, with their members' daily fans for the last 7 days. A
  circle's points are its members' fans earned (for the rank-500 circle the
  sum matched uma.moe's points to within 0.07% at three moments), so each
  day's cutoff reading is the band's median points that day. These are the
  circles in the band now, but over a week ranks barely move. Stored only
  where no reading exists: a reading from uma.moe's ranking is exact.
- **Whole months, by hand** (`src/lib/fans/cutoffHistory.ts`,
  `npm run cutoff-history`, `-- --dry` prints only). It rebuilds every day
  of this month and last by summing the members of every circle in the
  top 3,900, and sorting. Last month's circles are found by
  `last_month_rank`, scanning the current ranking to 12,000. uma.moe answered
  bursts with 429 and `Retry-After: 300`, so it sends a request every 2 s and
  waits 5 minutes on a 429: about 7,000 requests, about 4 hours. Not run by
  the bot.
- **Flags** ("make sure any very sus changes are flagged"): `/club trend`
  lists unusual days, newest first (`flagCutoff`). The rules:
  - a spike: a gain at 1.5× or more of the cutoff's usual (the median of
    its up to 7 previous known gains, from at least 3);
  - a drop: a gain at 0.5× or less of the usual;
  - points that fell, which monthly points never do: a data problem.
  A cutoff flagged on the latest day gets a red "!" in the table. The
  thresholds are a first guess, to tune on real history.
- **Chart** ("bars are too close; need zoom in on 7d"): the last 7 days
  only, one small chart per cutoff, each on its own scale, with values on
  the points and the cutoff's flagged days in its corner. On one shared
  scale T30's ~500M a day flattened T3000's ~70M into the bottom edge.
- **Validation** (this container, 2026-11-30). The full-ranking rebuild
  (depth 650) against uma.moe's exact points:
  - November 28: T30 −0.13%, T100 +0.05%, T500 −0.18%.
  - October 31: T30 −0.21%, T100 −1.23% (one of October's top 100 not
    found), T500 −0.03%.

  The band median against that rebuild, November 22–28:
  - T30: 0.00% every day.
  - T100: points within ±0.2%; daily gains off by up to 4%.
  - T500: points 0.4% (day 28) to 2.5% (day 22) high, growing further
    back; daily gains mostly low, by up to 12%. Today's band holds circles
    that are falling: a week ago they sat above the true 500th.

  T1000 and T3000 are untested (they need the 4-hour run). More churn there
  suggests at least T500's error. Far inside the flag thresholds either
  way.
- **Fix, reading day**: uma.moe's monthly points update at the reset and
  are through the day before the one in progress, so readings were stored a
  day late. `pointsDay` gives the right day (on day 1, the previous month's
  last). Migration `20261130010000_cutoff_readings_day_fix` clears the few
  rows stored under the wrong day; the next refresh refills the last 7 days.

---

## 2026-11-30 — Mid-month quota changes, streak carry-over, `/club trend`, fixes

Fwoxie: streaks should carry into the next month; a `/club fancount` change
should apply from now on, with a choice to cover the whole month; a club
trend of the T1000/T500/... cutoffs; `/fans club` "doesn't take lowercase".

- **Quota changes** (`QuotaChange`, migration
  `20261130000000_quota_changes_cutoff_readings`): each change is kept with
  its first game day. `/club fancount` has a **Starts** select: "From today"
  (default) or "From the start of the month". The first change also keeps
  the quota it replaced, as year 0, so earlier months keep it.
  `computeCircleProgress` takes `quotaChanges`. Each day owes its own rate,
  summed in fourteenths and floored once, so a single quota gives exactly
  the old figures (all 274 metric checks unchanged). Details:
  `docs/quota-math.md`, "Quota changes within a month".
- **Streaks carry over**: `loadCircleProgress` adds last month's ending
  streak to any streak reaching day 1, when last month's data runs to its
  last day; up to 12 months back. Each day is judged at its own rate. The
  trainer card now shows the report's streak instead of its own count.
- **`/club trend [club]`**: `CutoffReading` keeps each cutoff's monthly
  points once per game day (overwritten by each refresh that day). The
  picture (`renderCutoffTrend`) shows, per cutoff:
  - points now;
  - the last finished day's gain;
  - the 7-day average.
  `club:` (a club, or "All clubs" at the top of its list: every active
  tracked club; typing `all` works too) adds a clubs table:
  each club's points, rank and gap to every cutoff, most points first.
  A chart shows each cutoff's daily gain. The day in progress is never a
  gain. Open to everyone; with no options, just the cutoffs. History
  starts on deploy.
- **Fix, cutoff figures**: the day in progress counted as finished, so
  `/club fancount` showed T500 at 2.21M for 11/29 against about 6.3M on
  other days. It is now left out.
- **Fix, `/fans ... circle:`**: the option holds the circle's ID from the
  autocomplete list; a typed name sent without picking failed in any case.
  `matchCircleOption` takes the ID, else a case-insensitive exact name,
  else a unique partial name, as `/club` already did.
- **Fix, `/fans benchmark`**: its history took the oldest 14 days, so
  after two weeks of data the chart stopped moving. It now takes the
  newest.

---

## 2026-11-29 — Almond Eye and Bouquetd'or: fuller scenes, their chibis

Fwoxie: Bouquet still looked empty; Almond Eye needed more ("why not find
and use JP Cup date"). Then sent each one's chibis.

- **Almond Eye**: the big screen now reads "JAPAN CUP · 2018.11.25 /
  2:20.6 REC" (race date from umamusu.wiki's IRL page). Added four
  searchlights from the stands (blue, reddening with mood), a packed
  grandstand of phone lights, and her fans at the rail (`seatedAudience`
  with the `mambo-crowd` chibis) holding `ALMOND_SIGNS`: ALMOND EYE!,
  アーモンドアイ!, 九冠!, QUEEN ★9, アイ!, JAPAN CUP!. Stars are bigger.
- **Curren Bouquetd'or**: trees beyond the hedge, a glasshouse with
  plants, a stone path up to the cards under a climbing-rose arch,
  butterflies, a watering can by the stall.
- Chibis (shrunk with `scripts/shrink_chibis.py`): Almond Eye smiling when
  calm, pouting when uneasy, blank-eyed shock at worst; Bouquet with an
  open smile when calm, a soft smile when uneasy, a pout at worst.
- Both themes are still hidden from the menu.

---

## 2026-11-29 — Almond Eye and Curren Bouquetd'or backgrounds; Dream Journey removed

Fwoxie: design Almond Eye and Curren Bouquetd'or (replacing Dream Journey),
backgrounds first; their pictures come later. Both are hidden from the
theme menu until then (`hidden: true`). Research: umamusu.wiki and GameTora
for each, and the wiki's IRL pages. Neither lists a unique skill name or a
catchphrase, so their lines are written to fit their profiles.

- **Almond Eye** (`drawAlmond`, palette `almond`): Tokyo racecourse at
  night, the Japan Cup finish. Grandstand under a roof in her blue with a
  red-orange trim (image colours `#69A9E9`, `#CC3300`); the big screen shows
  "JAPAN CUP · 2400m 2:20.6", her 2018 record (the two wiki pages disagree
  on the winning margin, so it is not shown). Rank band: her nine crowns,
  nine stars arched across the sky (the nine stars in her eyes, one per
  G1), lit gold up to the club's place, outlines beyond, a shooting star at
  the club's spot. Finish post, white rail, a cucumber on the rail (fans'
  "Cucumber", 九冠 kyūkan). She hates losing, so her mood turns fierce:
  stars dim, screen and sky redden; "Even a legend. We'll win." / "…I hate
  losing. Again." / "We go again. Until we win." Palette: midnight cards.
- **Curren Bouquetd'or** (`drawBouquet`, palette `bouquet`): a sunny
  flower garden ("the days traveled with her mother are always sunny"),
  a flower stall with an awning in her taupe (`#8E8180`, `#473D3C`), beds
  of flowers, a flower tiara on a stool (she makes them for Kawakami
  Princess) and chamomile milk tea. Rank band: the bouquet she is making,
  flowers bound with a satin ribbon and bows up to the club's place, tin
  buckets of loose stems beyond. Her mood wilts the flowers, never the
  sky: "Let me make a bouquet for you." / "Um… it's okay. Really." / "I'll
  arrange one for each of you… so please." Palette: warm taupe cards,
  flower pink, and silver `#a3b6cc` for #2, her "Silver Collector" nod
  (a paler silver failed the distinctness check against the text).
- Pictures: `almond(-calm|-uneasy|-yandere).png`,
  `bouquet(-calm|-uneasy|-yandere).png` (`moodPose`); without them the
  scenes draw no character.
- Dream Journey's scene, palette and helpers are removed.

---
## 2026-11-29 — Nice Nature theme: cheer Nature at the track

Fwoxie wanted Nice Nature in her Cheerleader outfit, not the normal one, and
supplied a picture (cheer Nature, startled face, pom-pom in hand). The bar
scene suited her usual outfit, not a cheerleader, so it is replaced.

- `drawNature`: the track at dusk. Sky from orange dusk into night as she
  turns, floodlight towers that light up, the grandstand, the seated
  crowd from `mambo-crowd/` with her signs ("NATURE!", "ネイチャ!", "3RD IS
  FINE!", "NATIE ♥"…; `seatedAudience` now takes its signs), a white
  rail, and the crane garland across the top, folded up to the club's
  place. She stands big at the club's place. Lines unchanged.
- `nature.png` is her picture for every mood until calm/uneasy/worst
  faces arrive. The bar-only helpers (lantern, oden pot, menu tags,
  bottles, bowl, clippings, snowy window) are removed.
- No longer hidden: Nice Nature is in the `/club reports` theme menu.
  Dream Journey stays hidden.
- Her pom-pom was cut out to replace Mambo's drawn ones, but part of it
  sits behind her skirt; not used yet.
- Then her faces (Fwoxie): `nature-calm.png` (happy, eyes closed),
  `nature-uneasy.png` (deadpan), `nature-yandere.png` (pouting), and
  `nature.png` now the bright smile as the fallback. The sky is a blue race
  day like Mambo's ("try another w blue sky"): sun and clouds, greying as
  she turns, floodlights coming on only past mood 0.3. Faces then
  reordered (Fwoxie): calm is the shocked face ("Since when are we this
  good?"), uneasy the happy closed-eyes one, worst the pout. Shown both
  skies, Fwoxie chose the sunset: dusk into night with stars, floodlights
  brightening as she turns.

---

## 2026-11-28 — A Second Love win replaces the teaser

- Bug (owner): after the reopen, a new first win added its paragraph under
  the notice, but the pre-win teaser ("Show up and perform with Ramonu...")
  stayed above it. `ROLE_WIN_REPLACES` names the paragraph a win replaces
  (`RAMONU_TEASER`, now shared with the scheduled notices); without it the
  win still goes under the notice.
- Migration `20261128000000_second_love_notice_teaser` removes the teaser
  from panels whose notice already has the win; they show it on their next
  re-post.

---

## 2026-11-25 — Set 4 says which Matikanes to find

- Owner: Set 4's page, for a trainer without the tent, adds "Locked: find
  **Matikanetannhauser** and **Matikanefukukitaru** to open it." (only the
  ones still missing), like Set 2's locked line. Nothing once both are found.
- Note: #99 merged during a GitHub outage and Railway missed the deploy;
  this merge is a fresh push to master.

---

## 2026-11-25 — Ramonu's Second Love reopened

- Owner: 916564075301978112, the first Second Love, is disqualified (an
  in-game cheater). Migration `20261125160000_second_love_reopened` deletes
  their `TimerSecondLove` row, so: Ramonu's +2% (`endsOnSecondLove`) is
  back; Set 3.5's First Victor line is gone; the next forced success is the
  server's first again. Their role and `secondLove` flag are untouched.
- The win notice is now added under the panel's current notice instead of
  replacing it; its template lost the stale #OnlineSensations and Estate
  lines.
- Scheduled notice `2026-11-25-second-love-reopened` (16:00Z), "treat it as
  usual" (owner): the tent paragraph, then the original Second Love
  paragraph from the 2026-11-16 notice. No weekly-places line.
- The disqualified trainer was kicked from the server (owner), so their role
  and flag are left alone.

---

## 2026-11-22 — The tent's intro on Set 4, not counted

- Owner: "add as intro but don't count". Set 4's page opens with an
  unnumbered "**Intro.** Welcome to the Matikane Fortune Tent" row (??? until
  seen; on the server list, shown once anyone has seen it). It is readable
  from the read menu (`fortune:intro`) once seen. Never counted: "N of 13
  drawn", the set's +100, the board and the totals are unchanged.
- Also: the tent's opening notice (#97) went out late, 18:40Z, inside its
  24h window.

---

## 2026-11-22 — Forced pings in one place; the tent waits for its intro; copy fixes

- Owner: "the intro ping is guaranteed the same way your next forced lesson
  is... put a `forced: yes` note", and set up future interactions the same
  way. New `src/lib/timer/forced.ts`: `FORCED_SOURCES`, each `forced: true`
  with a priority and a note; `nextForcedPing` returns the highest-priority
  source that is due, the rest wait. Sources: 1 `guarantee` (lesson retry,
  scheduled lesson, Helios's guest, one-time rig), 2 `tent-intro` (a scene).
  The scheduler asks it once per ping instead of special-casing each.
  Table and rules: docs/special-sets/forced-pings.md.
- `hasTent` now needs the unlock recorded and the intro shown: the Fortune
  button and draws wait for the intro.
- Copy (owner: "fix everything"): Air Groove's last line split into two
  speakers; Taiki's "dēsu" dropped; the intro no longer says the Matikanes
  are roommates (unconfirmed): Fuku "...Not sisters, by the way!",
  Machitan "Totally not sisters! I'm ordinary at everything, but...".

---

## 2026-11-22 — The tent's intro ping spends no boosts

- Clash review (tent vs Ramonu, guests, the McQueen rig): a due guarantee
  beats the intro (it waits; tested); a curse never blocks a guarantee
  (guarantees skip the roll); a blessing cannot land on a held Ramonu. One
  real clash: the intro ping rolls no special but still spent a run of
  every running boost. Now it spends none (a scheduled lesson still counts
  the run down).

---

## 2026-11-22 — Set 1.1 and Set 1.2; Machitan moves; her lock removed

- Owner: Set 1 is now "Set 1.1: Lobby Loungers 1" (`number: '1.1'`, id
  `set1` unchanged). Machitan moved to Set 1.2 with Fukukitaru, keeping her
  id `set1.matikane` (finds are stored by id). Set 1.1 has 12 lines; Set 1.2
  has 2 (Fukukitaru from TENT_OPENS), so its page shows from now.
- Effect on points: nobody loses. Anyone who had every Set 1 line but
  Machitan now has Set 1.1 complete (+100); its completion notice shows on
  their next Set 1.1 find.
- Owner: Machitan's `SPECIAL_LOCKS` entry for Tylina is removed (it ended
  when she found it on 2026-11-08). The lock mechanism stays, unused; its
  tests went with the entry.

---

## 2026-11-22 — Set 1.2: Lobby Loungers 2 (Fukukitaru's home)

- Owner: rather than wake a finished Set 1, give new lobby lines their own
  set. `set1.fukukitaru` became `set1-2.fukukitaru` (unfound by anyone, not
  open yet) in "Set 1.2: Lobby Loungers 2". Also fixes a second bug: at
  TENT_OPENS every Set 1 finisher would have lost the +100 set points
  (a set counts as complete only with every open line found).
- `SpecialSet.number` ("1", "1.2", "2", "3") names the pages; pages sort by
  it; the tent is fixed as "Set 4". `SpecialSet.countsFrom` (12 for Set 1.2):
  below it no completion notice or auto-off, no set points, not in the set
  count; finds still score 15/3.
- A set with no open line has no page (`pagesAt`, `pageOfSet` now take
  `now`), so Set 1.2 appears at the opening and gives nothing away before.
  The Boosts view's "all sets off" ignores such a set too.
- Tests also run with the process clock moved past TENT_OPENS (a Node
  preload shifting `Date`): both pass.

---

## 2026-11-22 — Finished sets wake for new lines (the tent's Fukukitaru)

- Superseded for the tent by Set 1.2 (above); kept as a safety net for a
  future line added to a finished set.

- Found in the Set 4 review: Matikanefukukitaru is a new Set 1 line opening
  at TENT_OPENS, and the tent needs her. Anyone who finished Set 1 had it
  turned off by auto-off (`set1:all`), so she could never come up and the
  tent could never unlock for them.
- `wakeForNewLines` (rares.ts), run before each ping and the Boosts view:
  a set auto-off turned off (not kept) that now has an open line the trainer
  has not found is turned back on, resting (`<set>` kept, `<set>:all`
  dropped). Found lines stay out; the new line is live; finding it completes
  the set again, with its notice, and turns it off.

## 2026-11-21 — #club-bio: the poster closes the directory, and is redesigned

Asked: the poster should be part of the #club-bio directory, at the bottom
(Discord opens a channel at its newest message), with the links at the top;
then "redesign the poster itself".

**Directory layout** (`src/lib/clubDirectory.ts`), top to bottom:

- `index`: the jump links, now first. It links to messages posted after it,
  so a fresh run posts it without links and, once every message ID is known,
  edits in the links. The fill-in pass is generic: any part whose content
  changes once every ID is known is edited.
- Tier headings and club cards, unchanged.
- `poster`: the poster, last, only when at least one club is listed.
- The tier explainer (four embeds) is gone; the poster's tier bands say the
  same thing.
- The first refresh after deploy finds a different layout, so it deletes the
  old run and posts the new one. Nothing in it pings.

**Refreshes.** The poster shows headcounts and uma.moe ranks, which only the
fan sync changes. `startFanScheduler` now calls `refreshDirectory` for every
guild after an hourly or daily sync. The fingerprint check edits only messages
that changed, so a sync that moves a rank edits the poster alone (tested).
The footer prints the UTC date, so the poster is also edited once a day.

**`/club poster`** no longer takes a channel. It previews the picture in
place; the directory posts the real one. `clubHeadcount` and `posterClubs`
moved to `clubDirectory.ts` so both share them. The tier definitions moved to
`src/lib/clubTiers.ts` so the renderer and the directory do not import each
other.

**Poster redesign** (`src/lib/image/renderClubPoster.ts`). Same fonts, theme
and tier colours as before; layout and emphasis changed:

- Rows with aligned columns instead of a three-column card grid, so clubs
  compare down a column: rank badge, quota as set, quota per day
  (`clubDailyRequirement`, so weekly and monthly quotas compare), members
  with a bar, open spots.
- Open spots are a filled green pill ("3 OPEN"), the only filled shape;
  full clubs get an outlined "FULL". They were small green text before.
- Header totals: clubs, trainers, open spots.
- Tier bands are tinted in the tier colour; estimated ranks are readable
  text instead of a faint label.
- Within a tier: expected rank, then per-day quota (highest first), then
  name (`posterOrder`). Before, it was by name only.
- 1200 layout px wide (was 1400), drawn at 2x.

**Not verified.** How Discord scales a tall image in the chat preview. The
poster is about 1:1.55 for 13 clubs. It reads at full size; I did not check
it in the Discord client, inline or on a phone.

**Tests.** `test-commands`: new directory order, the index filled in after
posting, the poster last, and a rank-only change editing only the poster
(308 pass). `test-applications`: poster with the new field, `posterOrder`,
`shortFans` (141 pass).

Same day: "no space with /". `describeQuota` now gives "102.3M/month" (was
"102.3M / month"), so every place that shows a quota changes: club cards,
`/club list`, reports, the dashboard and the poster; biweekly reads
"150.0M/2wk". `/club list`'s daily
column reads "533K/day", and the poster's "/day" sits against its figure.
The old club fan count format already had no space.

Same day: rank badges kept their proportions. `drawRankBadge` drew the
badge art (310x360) into a 2r square, squashing it in every image that
shows one (poster, `/club list`, club card, applicant card). It now fits
the art in the box at its own ratio, so badges are a little narrower; the
poster's grew from r 24 to 29 to make up for it.

Same day: a JP section at the bottom of the poster. uma.moe does not track
the Japanese server, so its clubs are written down by hand in
`src/lib/jpClubs.ts` (`JP_SECTION`) and passed to `renderClubPoster` as
`extra` sections, drawn after the tiers in the order given. Header totals
count them. First entry, 風と風船: B+, no quota, 29 members, from its
leader. Nothing about it updates itself.

Later the same day, the user's design passes on the poster: a `beach`
backdrop (their picture as a banner, blurred copy behind the page, rows
see-through, figures on a panel), the uma.moe rank as a bare number beside
the name, no tier blurbs, pills inset from the edge.

Then: `beach` became the poster's default backdrop, and the three #ff4646
candidates (darkRed, gradient, red) were removed. `dark` stays as the
plain theme, and `beach` falls back to it if the picture file is missing.

Then: 風と風船's avatar, cut from a chibi the user supplied, at
`src/assets/clubs/kazetofuusen.png` (256, circle mask, like the others).
Avatars are found from the words of a club's name, and `nameWords` keeps
only a-z and 0-9, so a Japanese name finds nothing. Rather than change
that matcher (it also matches staff roles), a poster entry can name its
file with `avatar`; the JP entry uses `kazetofuusen`.

Then, live: `/club directory` posted "0 clubs", with all 13 "with no tier
yet". The tier is a separate field that only Club Managers set, in the
`/club profile` dropdown, and none had been set; clubs were set up with an
expected rank (required on `/club create`). The 10-05 design kept tier
explicit because the rank ranges overlap. Now `effectiveTier`
(`src/lib/clubTiers.ts`) uses the picked tier, else the expected rank's
(`TIER_FOR_RANK`: S+/S G1, A+/A G2, B+ G3, Casual Debut; A and B+ sit in
two published ranges, so they take the higher tier), else none. The
directory, its cards' colours, the poster and the replies all use it. The
dropdown's "Not listed" is now "From expected rank". The poster also posts
when only the JP section has clubs.

Same day, superseding that: "just separate back to S/A+/A/B+/casual for
simplicity". The tiers are gone from the directory and the poster; clubs
group by expected rank (`src/lib/clubGroups.ts`: S+ and S as S, then A+,
A, B+, Casual), with headings "S Clubs" and so on, colours close to each
badge's art. `clubTiers.ts` and `effectiveTier` are removed, and so is the
tier dropdown in `/club profile` (the `tier` column stays in the database,
unused). Also:

- The poster's column labels (CLUB, RANK, QUOTA...) floated over the
  picture with nothing under them; removed. Every value carries its unit.
- The poster is landscape: two 1104 columns under a full-width banner
  (760). `splitColumns` splits the groups, in order, where the taller
  column is shortest. The title grew to 68.
- It is JPEG (quality 92), `clubs.jpg`. As PNG the landscape version was
  6.0 MB; as JPEG 1.3 MB, text still sharp.

Not done: the user said to "read how the other bot actually made
directory". All the repo holds is the 10-05 note ("Dia's tier posts, then
per-club banner and card posts"); the session cannot read Discord, so the
user was asked for screenshots.

Then the screenshots came (the old directory, made by hand by staff and
the Dia bot on 2026-05-24). Its club posts were plain messages, not
embeds: the banner image, a bold "★ ─── Spica ─── ★" line, Trainers and
Assistants on one line, Requirements, a rules link, the bio as a quote.
The directory now copies that (`clubCard` returns content, not embeds):

- Per rank group, `## __Current S Clubs__`, then each club's post. No
  avatar thumbnail and no Expected rank line (the heading says it). A plain
  message holds 2000 characters, not an embed's 4096, so text past that
  continues in the follow-up messages that a rules file already used.
- Then, as the old one ended: a rule of hyphens, `__**Directory**__`, and a
  link to each post, one per line. It comes after the posts, so it is
  posted with its links and needs no second edit.
- Then the group boxes (the old tier boxes, retitled: S [Competitive], A+
  [Semi Competitive+], A [Semi-Competitive], B+ [Semi-Casual], Casual; the
  B+ text is new), then "How to apply" (pointing at `FORUM_CHANNEL_ID`),
  then the poster.
- `/club profile` replies "Saved..." and then shows the post as the
  directory will.

The old per-club symbols were hand-picked. Club staff now set theirs in
`/club profile` (Symbol, up to 40 characters, so an emoji or a custom
emoji's `<:name:id>` fits); empty shows ★. Migration
`20261122000000_club_symbol` adds `TrackedCircle.symbol` and sets First's
to 🤍, read off the screenshot (a solid white heart; Discord shows a plain
♥ as a red emoji, so it is most likely 🤍). Spica's star is the default.
The form is now five fields with Remove, Discord's limit.

Then more screenshots: the old directory kept each tier in a **thread**
("G1", started by a staff member), each thread holding its heading, posts
and its own Directory list. Spica's rules were their own thread too
("Spica Goals/Rules"). The directory now does the same:

- A thread per rank group, named "S", "A+", "A", "B+", "Casual": the
  heading, each club's post, then the Directory list of that thread's posts.
- The channel itself holds the group boxes, how to apply, and the poster.
- Club rules threads: "a thread only they can type" in. Discord has no
  per-thread posting permission (threads inherit the channel's). A locked,
  bot-written thread was tried first; the user preferred "let humans post
  there, just set restrictions". So each listed club whose Rules field is
  not already a link gets a "<Club> Goals/Rules" thread, made once and kept
  across reposts (`TrackedCircle.rulesThreadId`, migration
  `20261122010000_club_rules_thread`). Its first message says who may post.
  `src/lib/clubRulesThreads.ts` (`guardRulesThread`, on every message)
  deletes a post there by anyone but the club's staff or a Club Manager,
  and DMs them why. A club whose Rules link points at a thread (Spica's
  "Spica Goals/Rules") gets no new thread; that linked thread is guarded.
  Rules files post after the club's post again.
- Layout: group threads are stored as `thread:<place>` with the thread ID,
  messages as `<place>|<key>`. A repost deletes the group threads (their
  messages go with them) and the channel's own messages; rules threads are
  not in the layout, so they survive. A missing rules thread is made only
  on a fresh post, before everything else, so the poster stays last. A
  thread archives after a week without new messages; an edit reopens it
  first. Moving the directory leaves the old rules threads in the old
  channel, unguarded, and opens new ones.
- Needs the bot to have Create Public Threads, Send Messages in Threads,
  Manage Threads (to reopen archived threads) and Manage Messages (to
  remove posts in rules threads) in the directory channel. The guard needs
  the Guild Messages intent, which the bot's fuller intent modes have.
- Then: "lock is fine... just lock and still have guard". Every thread the
  directory makes (group and rules) is locked when made, and a refresh
  locks any rules thread it finds unlocked (group threads, when it next
  edits in them). Locked threads stay readable to all; only members with
  Manage Threads (and the bot) post there, so club staff without it cannot
  post in their rules thread. Threads the bot did not make (Spica's) are
  not locked, only guarded.
- The group boxes' titles link to their group's thread, as the old tier
  boxes' titles did ("did you forget to make the top lines links").
- Poster columns: the live poster put S, A+ and A (9 clubs) left and the
  rest (5) right, since `splitColumns` kept each column's groups in one
  run. Now each group goes to whichever column is shorter so far; on the
  live clubs that is S, A, JP | A+, B+, Casual, level to the pixel.
- `/club list` (`renderClubList`) uses the same two columns: with more than
  one rank group, groups go to the shorter column (`splitColumns`, imported
  from the poster), worked out from the live clubs each time. On the live
  clubs: S, A | A+, B+, Casual, 1960x724 instead of 1000 wide and tall.
  One group stays a single column. It also shows the JP clubs ("where JP"), as a
  "JP" group after the rank groups, from `jpClubs.ts`; on the live clubs
  that makes S, A, JP | A+, B+, Casual, level.
- Symbols from the screenshots in the migration: First and Rose 🤍, Cosmos
  ☆, Primrose, Alkes, Canopus, Altair, Ascella, Lily and Umbra ୨୧; Spica
  and Capella ★ (the default). Tempest was not in them.

---

## 2026-11-19 — The usual pool hunts guests too

- Seen live: Tylina (Set 1 and #OnlineSensations complete and off, Estate
  resting, Ramonu held for a lesson) had an empty usual pool, so her base,
  personal and tier boosts had nothing to draw on and `/timer boosts` hid
  them. Her only live chance was the guest slice.
- Owner: "the pool should hunt for everything, extras included". Guests
  join the usual pool (`rarePoolFor`); `trainerPool` leaves out locked
  guests (not redirected) and `restingLines` rests found guests. The
  Rehearsal stays out (lesson mechanics only); set-wide "any Mejiro line"
  pools stay on the nine lines; the guest slice is unchanged.
- `extraChances` leaves boosts on the usual pool whole (no per-line cut):
  that pool is already the trainer's.
- For everyone: 5 more lines in the usual pool once unlocked, so guests
  also come from the base roll.
- `/timer boosts` (owner: "if everything is actually turned off then say
  so"): with nothing anywhere to find it leads with "**Nothing left to
  find.**", shows 0%, and drops the Early Start tip. A boost with nothing to
  land on is listed as "**0%** … (nothing to find right now)" instead of
  hidden (e.g. Estate boosts while Ramonu is held).
- Revised (owner, 2026-11-20): with every set they could have on turned
  off, the view opens "**All sets have been disabled. Enable one to find
  specials!**" and lists boosts on the usual pool (personal, tier, Fortune,
  early start) as "(inactive)" at their own chance. A boost whose set is
  turned off is listed the same way (`ExtraChance.inactive`, empty pool, so
  it gives nothing; locked or paused sets still hide theirs). Live first,
  then inactive.
- Simplified (owner, 2026-11-20: "keep it simple for user"): "(inactive)"
  only for what the trainer turned off (a set, or every set). A boost with
  nothing to land on for other reasons (Ramonu held for a lesson) is a
  hidden thing and is not shown. No "0% (nothing to find right now)".

## 2026-11-19 — Boosts keep their rate per line

- Bug (seen live): Ramonu's footwork outcome (+5%, "any Mejiro line") on a
  resting Estate put the whole 5% on Ramonu, the only line left in the pool
  (others rest; she stays until Second Love). Mejiro week's +2% and the
  Rehearsal win's +3% did the same.
- Fix (owner, 2026-11-19): `extraChances` narrows each boost's pool with
  `trainerPool` and cuts its chance by the share of lines left out
  (`perLine`). Footwork on a resting Estate is 5%/9 ≈ 0.56% on Ramonu.
  Boosts on the trainer's own pool lose nothing; the guest slice keeps its
  own math. `/timer boosts` shows the cut chance. No grandfathering: boosts
  already held are cut on deploy.
- Side effect: extras' pools now come back redirected (Grandmother for a
  trainer who has not met her); the scheduler did this one step later anyway.
- Unchanged (owner): Ramonu's outcomes still roll after Second Love when the
  Estate is on.
- Guarantees fire even when the trainer turned the set off (owner,
  2026-11-19): an owed lesson is a debt from a roll already made, and
  firing it ends Ramonu's hold (`heldUntilPassed`: out of every pool from
  the scheduling hit until the Rehearsal is passed). They still wait while
  the set is locked or paused, or the special is closed. `guaranteedOpener`
  drops its `disabledSets` argument.

---

## 2026-11-19 — Completion wording; the Rehearsal is done only with the role

- Owner's wording for auto-off notices (`completionNotice`):
  - main lines done, extras left: "Congratulations on finishing the main
    set in {set}! The main set has been disabled, but you can re-enable it
    anytime. Enjoy the extras!";
  - extras done after that: "Congratulations on finishing the extras in
    {set}! The extras have been disabled, but you can re-enable them
    anytime.";
  - a set without extras, or one find finishing both: "Congratulations on
    finishing {set}! The set has been disabled, but you can re-enable it
    anytime."
- Owner: the Remedial Rehearsal relies on Ramonu, so it is not done until
  the trainer has earned Ramonu's Second Love. New
  `TimerUserSettings.secondLove`, set by `grantSecondLove` (role set or
  not). `doneSpecialIds` is the finds minus forced-success specials until
  earned; `restingLines` (via `trainerPool`) and `completionNotice` use it.
  So a resting Estate keeps Ramonu, and the extras notice waits, until the
  role is won; then Ramonu rests too. This is the precedent for any later
  extra with a role.
- Migration `20261119000000_second_love_per_trainer` adds the column and
  backfills each guild's first winner from `TimerSecondLove`. That is the
  only per-trainer record; anyone else who won the role before this has
  `secondLove = false` until their next forced success.

## 2026-11-18 — Weekly tiers with boosts; Tylina's Forecast

- Owner: weekly tiers by place, each with a special-chance boost held until
  the next week's results: places 1–2 Abusers +5%, 3–5 Enjoyers +3%,
  6–10 Regulars +1% (`WEEKLY_TIERS` in `rewards.ts`). The boost reads the
  trainer's place in `TimerSettings.lastAwardedWeek` from
  `TimerWeeklyAward` (`weeklyTierOf`), not the Discord role, so a role
  given by hand gives no boost. It draws from the usual special pool and
  pauses with Boosts off, like personal boosts.
- The award now records the top 10 (`AWARD_PLACES` 5 → 10;
  `SECOND_ROLE_PLACES` = 5). Places 6–10 get an optional third role
  (`TimerSettings.thirdRoleId`, migration
  `20261118100000_weekly_third_tier`, `/timer rewards third_role`). The
  results post names and pings the top 10.
- The boards' roles line is now always shown, without "take/hold":
  "1–2 Abusers · 3–5 Enjoyers · 6–10 Regulars", with a role's name where
  one is set.
- Tylina: "Ei, Ei, Mun!" 3% → 4%, plus "Fuku-chan's Forecast" +4% (the
  other Matikane). 8% personal; as an Abuser 6 + 8 + 5 = 19% raw, under
  the 20% soft cap.
- Not covered by a test: the third role's hand-off in `runWeeklyAwards`
  (same slice code as the second role; the existing test has 4 runners).

---

## 2026-11-18 — Resting Estate: guest counterparts rest too

- Review fix to the guest-unlock change: `restingLines` kept every found
  line an unfound extra lists in `after`, so Palmer and McQueen stayed in a
  resting Estate's pool for their guests. A guest comes from the guest
  slice once its counterpart is found, not from rolling it, so guests no
  longer keep lines. Only the Rehearsal keeps Ramonu.

## 2026-11-18 — One-time McQueen; guarantees respect staging

- Owner: trainer `801847462209126411` gets Mejiro McQueen on their next
  possible ping. Migration `20261118000000_one_time_mcqueen_guarantee` sets
  `TimerUserSettings.guaranteedSpecialId = 'mejiro.mcqueen'`,
  `guaranteedInRuns = 1` in every guild where they have a `TrainingRun` or
  `TrainingTimer` (INSERT ... SELECT DISTINCT guildId ... ON CONFLICT DO
  UPDATE), only where no guarantee is pending (a Rehearsal owed is kept).
  New rows get `updatedAt = NOW()` and the column defaults.
- `guaranteedOpener` takes the trainer's closed specials (`closedSpecials`,
  via `closedSpecialsFor` in the scheduler): a guaranteed special whose
  `after` is not all found does not fire yet; it stays due (as it already
  did while its set is locked, off or paused). So McQueen waits for
  Grandmother if she has not been found.
- Tests: the closed case (pure and from the database), and the migration's
  SQL run as written on scratch guilds, twice (a pending guarantee is never
  overwritten).

---

## 2026-11-18 — Guests unlock with their counterpart Mejiro

- Owner: each guest's `after` is its counterpart, not the photo: Helios
  after Palmer, the Symbolis after Ramonu, Satono & Kita, Gold Ship and
  Teio after McQueen. The Rehearsal still waits on Ramonu.
- Guest slice: open once at least one guest is unlocked (`unlockedGuests`
  in `openers.ts`); its chance is still 4% x (guests not found, out of all
  five) / 5; its pool is only the unlocked guests (found or not). No slice
  with none unlocked or all five found. `GUEST_SLICE.requires` is gone;
  `guestSliceChance`/`guestSlice` keep their signatures (they already take
  the trainer's finds).
- Helios's introductions (`applyOutcome`) pick among unlocked guests only
  (unmet first, never Helios); nothing if no other guest is unlocked.
- Side effect on auto-off: a resting Estate now keeps Palmer, McQueen and
  Ramonu in the pool while their guests are unfound (`restingLines` follows
  the extras' `after`); the photo rests.

---

## 2026-11-18 — The Family Photograph comes free

- Owner: once a trainer has found Grandmother and the seven Mejiro (the
  photo's `after`) and not the photo, every roll on a Mejiro Estate line
  (not an extra) gives the photo: base pool, "any Mejiro line" outcome
  boosts, Mejiro week, Ramonu's buff, anything through `trainerPool`. So
  their next Estate roll is the photo, 100%.
- `Special.claimsSet` (set on `mejiro.photo`) and `claimOpener` in
  `openers.ts`; `trainerPool` applies it after `redirectOpener` and after
  the `heldUntilPassed` filter, so a held Ramonu stays out instead of
  becoming the photo. Once the photo is found, pools are as before.

---

## 2026-11-15 — Tylina meets Grandmother again

- Owner: Tylina's Grandmother finds are reset. Migration
  `20261116000000_first_finder_grandmother_reset` adds `TimerFirstFinder`
  (guild, special: who found it first), copies her earliest Grandmother find
  into it in every guild, then deletes all her Grandmother finds. Her own
  tally and points have no Grandmother, so her Mejiro lines redirect to
  Grandmother again (staging as usual).
- The server's Specials list (`rareTally` without a trainer) takes "First
  found by" from `TimerFirstFinder` when it is earlier than any remaining
  find, or there is none (the row then shows by name, "—" for times).
- `resetFinds` in `rares.ts` runs the same SQL (optionally for one guild);
  tests run both it and the migration's own statements on scratch guilds.

---

## 2026-11-15 — First Victor on Set 3.5

- Once a guild has a `TimerSecondLove` row, the Set 3.5 (Mejiro Estate
  Extras) page, personal and server, adds under its table: "First Victor
  (Ramonu's Second Love): @user, when". Nothing before anyone has won; not in
  the Boosts view.

---

## 2026-11-15 — Set 4: Fuku-chan's Fortune Tent on the Specials pages

- From `TENT_OPENS`, a last Specials page (`specialsView`, kind `fortune`)
  lists the 13 fortunes (names in `fortuneLines.ts`), "???" until drawn,
  with Times and First drawn (by) from `TimerFortuneDraw` (`fortuneTally`).
  A read menu shows a drawn fortune's result box (`fortune:<id>` in
  `readSpecial`). No On/Off, no auto-off.
- Scoring like a set (owner): 15 a new fortune, 3 a repeat, +100 for all 13;
  they count in "N of M" (personal and server) and on the specials board
  (`specialsBoard` folds the draws in; its counts gain 13 and 1 set).
- The fortunes' texts moved to `fortuneLines.ts` (no database), so the
  Specials code can list them; `fortune.ts` re-exports them. The server
  list is built by `serverSpecialsView`.

---

## 2026-11-15 — Specials not open yet are hidden

- Owner: Matikanefukukitaru must not show before the tent opens. A special
  with `opensAt` in the future is now left out of every Specials page
  (personal and server), every "N of M" count, set completion and the
  specials board (`specialsView`, `mySpecialsView` and `specialsBoard` take
  `now`). From `opensAt` on she shows and counts like any line.
- Tests pin the older Specials checks to a fixed time before the opening.

---

## 2026-11-15 — Guest names

- The Mejiro Estate's guests are listed under new names (owner; `name`
  only, ids unchanged): #MejiroAfterParty (`guest.helios`), Satono & Kita,
  Golshi's Crashdown, The Symboli-cs, Teio's Tag-along. Finds follow the id.

---

## 2026-11-15 — Fuku-chan's Fortune Tent (opens 2026-11-22T15:00Z)

- Design: `docs/special-sets/fortune-tent.md`, with the owner's decisions of
  2026-11-15 at its top. Code: `src/lib/timer/fortune.ts`.
- Matikanefukukitaru (`set1.fukukitaru`), a Lobby Loungers special right
  after Machitan. `Special.opensAt` keeps her out of every pool before
  `TENT_OPENS` (Monday 00:00 JST, Nov 23); until then she does not hold up
  Set 1's completion or its board points either.
- Unlock: both Matikanes found, from the opening. The ping that completes
  the pair (or a trainer's first ping after the opening, if they had both)
  adds "**Congrats!** Fuku-chan's Fortune Tent unlocked!". The next run's
  ping is the introduction instead of an opener, once ever; a due guarantee
  (Rehearsal, Helios guest) goes first and the intro waits.
- Fortune button in the Boosts view: one omikuji per JST day, ephemeral
  box, then "Drawn today". Seven tiers (1/4/15/25/25/20/10%), 13 lines
  (Air Groove's 大凶 added, owner's final copy); never the previous line.
- A blessing is an extra slice from the usual pool until the reset (soft
  caps, paused with Boosts off); a curse lowers the base in `chooseOpener`
  (`baseAdjust`), never paused; the Boosts view shows both and the total.
- Migration `20261115230000_fortune_tent`: `TimerUserSettings.tentUnlocked`,
  `tentIntroOwed`, and the `TimerFortuneDraw` table (guild, user, day).
- Tests in `scripts/test-scheduler.ts`; existing counts updated for Set 1's
  14th line.

---

## 2026-11-15 — Weekly events, auto-off, the extras page, and the last guests

- Weekly events (owner): Curren Chan week extended to the reset of Nov 22
  (15:00 UTC); Mejiro week, reset to reset: +2% on the invitation (Mejiro
  Family) until the Estate opens, then +2% on its lines (`SeasonalBuff`
  gains `setId`).
- Auto-off (`TimerUserSettings.autoOffSets`, migration
  `20261115200000_auto_off_sets`): finding every line of a set rests its
  found lines, all but what its extras still need (`restingLines`); finding
  its extras too turns the set off. The ping says so ("Complete!"); the
  Specials button shows "Resting" and wakes the lines; a trainer who turns a
  set back on keeps it ("<set>:kept").
- Specials: a "Set <n>.5: <name> Extras" page right after a set with extras,
  names only; the set page lists only its lines.
- Guests: Helios's louder line and introductions (the next run is an unmet
  guest; no Helios while a Rehearsal is owed; Ramonu's lesson overrides);
  the Symboli visit's daggers footer; Teio's line, pose footer and credited
  clip; Satono's dinner with McQueen.

---

## 2026-11-15 — The Mejiro Estate is live again

- `paused: true` removed from `mejiro-estate`: the redesigned lines,
  Ramonu's outcomes and Remedial Rehearsal, and the guests are all live.
  `PAUSED_SETS` is empty; the pause mechanism stays for later use.
- Tests that assumed the pause now check the live behaviour (the Estate
  rolls once unlocked, finding Mejiro Family announces it, a due guarantee
  fires, the guest slice is there); the guest tests no longer lift the
  pause by hand.
- The Symboli guest line is the owner's longer version: Ramonu walks in on
  Sirius flirting with the trainer.

---

## 2026-11-15 — The Mejiro Estate's guests

- Five guests (`guest.helios`, `guest.satono`, `guest.goldship`,
  `guest.symboli`, `guest.teio`) in the `mejiro-estate` set, marked
  `Special.guest` and `extra`, so they inherit every exclusion an extra
  has: base pool, set-wide and unlock pools, "N of M" counts, set
  completion. They still score 15 / 3 as finds.
- Their only route is the guest slice (`guestSlice` / `guestSliceChance`
  in openers.ts): after the Family Photograph, 4% x unfound / all guests,
  drawn from all five, added in `extraChances` and counted toward the soft
  caps. It is content, not a boost (`ExtraChance.content`): Boosts off
  leaves it on, and the Boosts view counts it and never marks it paused.
  Nothing while the set is paused (it still is), off or locked.
- Specials page: guests listed last as "**Guest.**", "???" until found.

---

## 2026-11-15 — Ramonu's lesson is scheduled, not rolled; no stacking

- Owner: the lesson should not stack, and should land on one run, not be a
  chance. Ramonu's 75% outcome now schedules the Remedial Rehearsal on a
  run picked at random from the next 25 (`SpecialOutcome.schedule`). It is
  the only way to get it, and a second lesson while one is pending (or
  during a losing streak) does nothing.
- `TimerUserSettings.guaranteedInRuns` (migration
  `20261115180000_guarantee_countdown`): runs until the guaranteed special;
  `tickGuarantee` counts it down on every other ping, never below 1 (so a
  guarantee whose set is off or paused waits). A loss sets it to 1.
- Outcome boosts no longer stack: `grantOutcomeBoost` tops a repeat up to
  its full runs instead of adding them.
- No Ramonu until her lesson is passed: `Special.heldUntilPassed`;
  `trainerPool` leaves a held line out of every pool (base and boosts)
  while the trainer owes that special (scheduled, guaranteed, or mid
  losing streak). A win or the forced success brings her back.

---

## 2026-11-15 — The owner's posts stay under the sticky

- `STICKY_EXEMPT` (livePanel.ts): the owner's posts never move the sticky
  (messageCreate ignores them, and `restoreSticky` does not count them),
  so a sneak peek stays at the very bottom. The next post by anyone else
  moves the sticky below both.

---

## 2026-11-15 — The Mejiro Estate's new lines; Ramonu's outcomes and Remedial Rehearsal

- The eight Mejiro lines (Grandmother to Ramonu) are the owner's final copy
  from `docs/special-sets/mejiro-estate-redesign.md` (ids, names and staging
  unchanged, so finds are kept). Palmer's #SweetieSecrecies is her imitating
  Helios; the no-hashtags test allows that one. The photo is unchanged (its
  rework is not final). **The set stays paused**; nothing below can trigger
  until the owner removes `paused`.
- Outcomes (`Special.outcomes`, openers.ts): when a special with outcomes is
  a ping's opener, `rollOutcome` picks one by weight from its own random
  number; `pingText` puts its footer (a "-#" line) under the line, and the
  channel ping and DM copy share that one text. The read view shows the line
  alone. The roll odds are never shown to trainers.
- Ramonu: 75% a lesson (one-time +10% Remedial Rehearsal for 25 runs, ended
  by the Rehearsal coming up, by any route), 25% footwork (+5% any Mejiro
  line for 50 runs).
- Ramonu's Remedial Rehearsal (`mejiro.rehearsal`, `extra: true`, after
  Ramonu): never in the base pool, set-wide boosts or the unlock bonus; only
  through its boost or a guarantee. On the Specials page it is listed after
  the 9 as "Extra." ("???" until found), outside the set's and the title's
  counts; it scores find points (15/3) but not toward set completion (+100).
  50% win (+3% any Mejiro line for 25 runs, streak reset), 50% lose: a
  mishap (tail, dress, feet) not yet used in the losing streak, the streak
  grows, and the trainer's next ping is the Rehearsal (a per-trainer
  guarantee, after `SPECIAL_LOCKS`'s, only while the set is usable). At a
  streak of 3 the next one is a forced success (`ForcedSuccess`): the line,
  the paragraph, then `-# You obtained <@&role>.` (or "Ramonu's Second Love,
  still."); no role set, or a refused grant, leaves the footer out and logs a
  warning. Pings still allow only the trainer's mention.
- Storage (migration `20261115120000_special_outcomes`): `TimerSpecialBoost`
  gains `key` (in the primary key; '' is the old set boost), `specialId`,
  `chance`, `endsOnHit`; `TimerUserSettings` gains `guaranteedSpecialId` and
  `losingStreak` (the mishaps so far); `TimerSettings` gains
  `secondLoveRoleId`, set by `/timer rewards second_love_role` (Club
  Managers) and shown in its summary. `off` leaves it alone (it only stops
  the weekly rewards).
- Outcome boosts tick down with the others (only while Boosts are on) and
  stack runs when granted again. Boosts view labels: "Ramonu's Remedial
  Rehearsal, 25 runs left, until she has had her lesson." and "The Mejiro
  Estate: any Mejiro line, 50 runs left."
- Tests build the Mejiro pools directly (the set is paused); a hand-stored
  boost on Set 1 covers the live path.

---

## 2026-11-11 — Personal boost: "Ei, Ei, Mun!" for Tylina

- `PERSONAL_BOOSTS` (openers.ts): per-trainer extra special chance, drawn
  from their usual pool, added in `extraChances` after early start. A boost
  like the others: Boosts off pauses it; soft caps apply.
- First entry (owner's request): Tylina (457773317739380738), +3%,
  permanent, labelled "Ei, Ei, Mun!: Machitan cheers on her Leading
  Mambologist" (Machitan wants to answer her fans' cheers, voice 91020).
- Also on this branch: `docs/special-sets/fortune-tent.md`, the Fortune Tent
  draft for review (not in code).

---

## 2026-11-11 — The notice is a box

- Owner: the notice as a Components V2 box with a bold "Notice" on top.
  `noticeBox` (pingBox.ts): accent box, "**Notice**", then the text; still
  `allowedMentions: { parse: [] }`.
- A notice posted as plain text before this cannot reliably be turned into a
  V2 message by an edit; if the edit fails, `setPanelNotice` re-posts the
  sticky, which posts the box. Any re-post does the same.

---

## 2026-11-11 — The timer sticky: board, panel, notice

- Owner: the board and panel should stay at the bottom with an
  announcement under them, editable without reposting by hand, and pings
  always below.
- `TimerPanel.notice` / `noticeMessageId` (migration
  `20261110190000_timer_panel_notice`). `postPanelPair` posts board, panel,
  then the notice, and deletes all three on a re-post. The notice is plain
  text with `allowedMentions: { parse: [] }`: it is re-posted often, so it
  must never ping.
- `/timer notice` (Club Managers): a form prefilled with the current text.
  `setPanelNotice` edits the message in place, posts the sticky again when
  there is no notice message yet (so it lands under the panel), and removes
  it when left empty.
- Sticky (`livePanel.ts`): a post by anyone but the bot in a sticky channel
  (`onChannelMessage`, from messageCreate) schedules `restoreSticky` after
  30 s of quiet, at most 3 minutes after the first post
  (`stickyDelay`). `restoreSticky` reads the messages after the sticky's
  last one: none, nothing to do; a timer ping still up among them, wait
  (pings stay at the bottom); otherwise re-post (`stickyAction`). Deleting a
  ping and startup schedule the same check, so a sticky that waited moves
  once the ping is gone, and posts made while offline are caught.
- One move per channel at a time (`restoring`); a check that lands during a
  move reschedules itself.
- Needs the GuildMessages intent (the top rung of the intent ladder). Without
  it the sticky only moves on the bot's own posts, as before.
- Known gap: the bot's own public replies (e.g. `/timer stats` in that
  channel) do not trigger a move by themselves; the next person's post does.

---

## 2026-11-10 — The Mejiro Estate paused: no new finds

- The set went live with #65; the owner had not meant its lines to be
  final. One trainer had found Grandmother. Owner: "just disable all new
  finds."
- `SpecialSet.paused` and `PAUSED_SETS` (openers.ts). A paused set is out
  of `rarePoolFor` (every roll and the pools built from it), `boostPool`
  and the boosts in `extraChances`; `setsUnlockedBy` skips it, so finding
  "Mejiro Family" does not say "Congrats! The Mejiro Estate unlocked!".
- Kept: its Specials page, the finds already made, their leaderboard
  points, and the staging logic (its tests now build the set's pool
  directly, so they still run while it is paused).
- Not done: trainers who find "Mejiro Family" while it is paused get no
  Congrats line, now or when it resumes. Their set simply opens.
- To resume: remove `paused: true` from the set.

---

## 2026-11-10 — Every ping is a box

- Owner: one layout, not two. Every expiry ping, its DM copy and the
  special read view now post as the Components V2 box, with or without
  media. A plain reminder is a box with its line, then a divider and the
  extras when there are any.
- `mediaMessage` became `pingBox` (src/lib/timer/pingBox.ts); `mediaPath`
  is optional, and the media gallery and credit only appear with it.
- `pingExtraLines` (scheduler.ts) builds the bold lines under the opener;
  `buildPingContent` is that plus the opener, as text, for the tests. The
  ping no longer slices the text to find its extras.
- `specialEmbed` is gone; the read view uses the box for every special.
- Tests: the fake channel reads a box's text blocks back as text, so the
  existing ping checks still check the real message; new checks for a plain
  box (line, divider, extras, no file).
- Still to check once live: the mention inside the box pings.

---

## 2026-11-10 — Specials with media post as a Components V2 box

- `mediaMessage` (src/lib/timer/mediaMessage.ts): a line with media is one
  container: main text, its "-#" subtext, the media (gallery, video or
  image), the credit as small text under it, then a divider and the ping's
  extras (Milestone, Congrats...). The read view uses the same box with the
  special's name on top. Plain lines stayed plain text (changed the same
  day: see "Every ping is a box").
- `Special.credit`: where the media comes from, kept out of the line's text
  so it can sit under the media. #ChuChuChallenge's video credit moved there.
- To check once live: the mention inside the box still pings.

---

## 2026-11-10 — The Mejiro Estate set; set finales

- New special set `mejiro-estate`, "The Mejiro Estate", opened by Set 1's
  "Mejiro Family" line: Grandmother's welcome and one line for each of the
  seven Mejiro (McQueen, Ryan, Dober, Palmer, Ardan, Bright, Ramonu), each
  built on their voice data (see `docs/special-sets/mejiro-estate.md`).
  Fancy, no hashtags.
- **Stages** (`Special.after`, owner's design): Grandmother's welcome
  first, then the seven Mejiro in any order, then the Family Photograph,
  later guests. A special whose `after` list is not all found is out of the
  trainer's pool and boosts (`closedSpecials`, `trainerPool`). The lock is
  never shown; the page says "???" as for any unfound line.
- Closed specials redirect instead of dropping out (owner): a roll on one
  gives the first special it waits on that the trainer has not found
  (`redirectOpener`, applied by `trainerPool` to the pool and boost pools).
  So Grandmother takes all 9 Mejiro slots until found, and a photo roll
  gives an unmet family member.
- #ChuChuChallenge credits its video: "-# Video: <https://youtu.be/hJ78i-6uwGM>"
  (angle brackets so Discord adds no second embed).
- Lines rewritten after a deeper read of each girl (owner: "more than a
  primary analysis"): McQueen's desu wa and secret sports, Ryan's dress
  panic instead of muscle, Dober's fear of men, Ramonu's escort and
  "second love".
- Tests: lock lists now include the new set; ids prefixed `mejiro.`.

---

## 2026-11-10 — 20 reminder lines, no back-to-back repeats

- `PING_OPENERS` grows from 7 to 20 (13 new, picked and edited with the
  owner from two drafts: a few Chairwoman/Tazuna lines, a few dry ones).
- **No repeats:** a trainer's last 3 reminder lines
  (`TimerUserSettings.recentOpeners`, `COMMON_NO_REPEAT`) are left out of
  their next pick (`commonsFor`), so none comes up twice within 4 pings in
  a row. The scheduler remembers each reminder it posts (`rememberCommon`).
  Special lines are unaffected. Migration
  `20261110090000_timer_recent_openers`.
- Tests that named reminder lines by position now work from the list's
  length.
- **The mention sits where a person would say the name** (owner): before
  any "you/your" it introduces ("{user}, your trainee..."), as "{user}-san",
  or as "{user}'s" in a third-person line; at the end only when nothing
  earlier says "you" ("That's another run logged, {user}."). All 20 lines
  follow this; the test that matched lines by their start now compares the
  whole filled-in line.

---

## 2026-11-10 — Base back to 6%

- `RARE_OPENER_CHANCE` back to 0.06 (the owner had misread; 10% was not
  wanted). The soft caps, stacking runs and the odds table stay; the table
  is regenerated. Today's most is a raw 12%, well under the first cap.

---

## 2026-11-10 — Base 10%, soft caps, odds table; boost runs stack

- **Base special chance 10%** (was 6%).
- **Soft caps** (`effectiveChance`, owner, as in Uma's stat caps): raw
  total up to 20% counts in full, raw 20% to 30% at half (reaching 25%),
  beyond raw 30% at a quarter, and never more than 30% (reached at raw
  50%). `chooseOpener` shrinks the boost slices in proportion so the total
  is the effective chance; the base slice is never cut. Today's most is a
  raw 16%, so the caps guard future sets and events.
- The Boosts view shows the effective total, and when the caps bite a line
  with the raw total and the rule ("raw over 20% counts at half...").
- `docs/special-sets/odds.md`: the tables, generated by
  `scripts/special-odds-table.ts` from the constants.
- Boost runs stack (another Loves or #ChuChuChallenge adds 50 to what is
  left); the +4% does not.

---

## 2026-11-10 — #ChuChuChallenge: a special with a video

- `Special.media`: a file in `src/assets/specials/` posted with the line, on
  the ping, its DM copy and the read view (`specialMediaPath`). The Docker
  build already copies `src/assets` to `dist/assets`.
- #OnlineSensations line 13, #ChuChuChallenge (owner's text). It grants the
  collab boost like Loves and posts `chu-chu-challenge.mp4`: the owner's
  17 s clip, re-encoded from 1080p60 (7.6 MB) to 720p30 (3.6 MB) so pings
  load fast; well under Discord's 10 MB bot upload limit. A video shows as a
  player (click to play, with sound); a GIF would autoplay but be silent.
- Tests: the media path and file, size limit, the new line's boost and fill;
  set-size counts now read the set instead of a hard-coded 12.
- The collab boost now covers all of #OnlineSensations (owner: each line is
  a collab with the trainer). Every line is tagged `collab`, and
  `boostPool` no longer leaves out the lines that grant the boost; landing
  on one adds 50 runs. The footers (Loves, #ChuChuChallenge) say
  "a 4% chance of getting an entry in #OnlineSensations".
- **Boost runs stack** (owner): getting a boost again adds its runs to what
  is left (`grantBoost` increments), instead of restarting at 50. The
  chance stays +4%.

---

## 2026-11-09 — Curren Chan week restored until unlock; Boosts wording; hashtag names

- Correction to the entry below: the owner wanted Curren Chan week kept for
  trainers who have not unlocked #OnlineSensations, and switched to the
  set's unlock bonus once they have (I read "remove the Curren Chan one" as
  deleting the event). Restored, 2026-11-08 11:00 to 11-15 11:00 UTC. A
  seasonal buff on a set's prerequisite now stops once that set is unlocked.
- Boosts view wording (owner's): "+1% Curren Chan: meet her in the lobby!
  Ends in <countdown>.", "+1% #OnlineSensations: Curren ~~drags~~ invites
  you for her #SpecialCollabs!" (`SpecialSet.unlockBonusLabel`), and the tip
  "Early Start: start your next run quickly for +1% overall!".
  The Start reply for an early start reads "**Early Start!** +1% on this
  run!" (the +1% is on the ping that ends the run just started).
- #OnlineSensations special names are hashtags (#TosenJordan,
  #ForYourEyesOnly, ...). Display only; ids and finds are unchanged.

---

## 2026-11-09 — #OnlineSensations unlock bonus; Curren Chan week removed

- `SpecialSet.unlockBonus`: once a trainer has unlocked a locked set, every
  ping gets that much extra chance drawn only from the set's lines. A boost
  like the others: shown in the Boosts view, off with Boosts, not while the
  set is off. #OnlineSensations has 1%.
- Curren Chan week (+1% Curren Chan, a seasonal buff) is removed, replaced
  by the unlock bonus. `SEASONAL_BUFFS` stays, empty; `extraChances` and
  `activeSeasonals` take the buff list, so tests use a sample buff.
- Checked the first finds on the server: Curren Chan x4 (first 15 hours
  in), no #OnlineSensations line yet. Expected: for an unlocked trainer the
  set was 3% a ping (6% x 12/24), and only a few trainers had unlocked it.

---

## 2026-11-08 — Two weekly roles; Today shows 8

- **Weekly roles in two tiers:** places 1-2 take the top role
  (`topRoleId`), places 3-5 a new second role (`secondRoleId`, set with
  `/timer rewards second_role:`). Constants `TOP_ROLE_PLACES = 2`,
  `AWARD_PLACES = 5`; `TOP_PLACES = 3` now only means the boards' podium.
  Each Monday a role comes off every last-week holder who is not in its
  places now, whatever place they had, so the old top 3 (who all held the
  top role) and anyone changing tier are handled. `setRole` no longer
  counts removing a role the member does not hold.
- The results post names the top 5, pings them, and says which places hold
  which role. The boards' role line names both tiers ("1–2 take Abusers ·
  3–5 take Enjoyers"). `/timer rewards` shows both roles and the live top 5.
- **The live board's Today card is adaptive:** it shows as many trainers as
  fit beside the week's card (`liveDayFit`), at least 5. Beside a full week
  of 10 rows that is 8 (was a fixed 5), without making the image taller.
- Migration `20261108150000_timer_second_role`.
- **Set unlocks are announced:** when a ping's special is a locked set's
  prerequisite (Curren Chan for #OnlineSensations), the ping adds
  "**Congrats!** #OnlineSensations unlocked!" under the line, once
  (`setsUnlockedBy`, from the trainer's locked sets before the ping).

---

## 2026-11-08 — Specials leaderboard

- The Leaderboard button sends a third image: the specials board, all time
  (`specialsBoard` in rares.ts, `renderSpecialsLeaderboard`).
- Ranked by points (`SPECIAL_POINTS`): 15 a new special, 3 a repeat, 100 a
  completed set; a tie goes to whoever found their latest new special first.
  (First drafted as a plain sort by sets, then found, then pings; the owner
  preferred one points number.) A full set is worth about 6.7 new finds;
  five repeats make one. A full Set 1 (295) still sits just under 20 loose
  finds (300), by choice: breadth counts too.
- The image: the top 3 with points as the main number ("17/25 unique",
  then "1 set, 31 total" under it), then everyone else up to 15 rows: a bar
  of points against the leader, "0 sets", "12/25", "15 total", points. The
  header says how points are scored.
- Only finds of specials that still exist count (by `specialId`).

---

## 2026-11-08 — Boosts button, Curren Chan week, 6% base

- **Base special chance is 6%** (`RARE_OPENER_CHANCE`, was 4%). Tests now
  derive their expected counts from the constant.
- **Seasonal buffs** (`SEASONAL_BUFFS` in openers.ts): a flat extra slice
  that only draws one special, between `from` and `until`, for everyone.
  They count as boosts (Boosts off turns them off) and skip a special whose
  set is off or locked. First one: Curren Chan week, +1% Curren Chan,
  2026-11-08 11:00 to 2026-11-15 11:00 UTC. Expired entries are ignored.
- **Boosts button** on the panel (second row, next to Settings): only to
  the trainer, the base chance, each boost on their next ping (set boosts
  with runs left, early start on the current run, seasonal buffs with when
  they end), the next ping's total, an early-start tip, and a Boosts On/Off
  button. With Boosts off, boosts show as paused and the total is the base.
- `extraChances` moved to `src/lib/timer/boosts.ts` (with the view), so the
  view lists exactly what the ping uses; `scheduler.ts` re-exports it.

---

## 2026-11-08 — Stable special ids; Set 0; real run lengths; ping lifetimes

- **Every special has a stable id** (`Special.id`, `<set>.<slug>`, e.g.
  `set1.matikane`, `os.loves`). Finds store it in `RareOpenerHit.specialId`
  (the posted text stays in `opener`, as history), and every lookup uses it:
  tallies, reading a special, owner locks (`SPECIAL_LOCKS[].id`), set
  prerequisites (`requires: 'set1.curren'`), and the read menu's values (no
  longer list positions). Rewording a line is now just editing its text.
  Migration `20261108140000_special_ids` adds the column and backfills it by
  matching each find's text to the current specials; it is generated by
  `scripts/gen-special-ids-migration.ts`. Checked on a scratch database:
  25 of 25 seeded finds got the right id, a find of a removed line stayed
  NULL. Tests check ids are unique, prefixed by their set, that every lock
  and prerequisite names a real id, and that a find survives rewording.
- **Set 0: Reminders**, the first page of Specials: the usual ping lines in
  full (they are not secret), mention shown as "@trainer", always on.
  Specials still opens on Set 1; pages are titled "Set <n>: <name>".
- **Set 1 is named "Lobby Loungers"** (display only; its id stays `set1`,
  which trainers' saved toggles use).
- **Ping lifetimes:** pings are deleted after 5 minutes, 4 for early risers
  (was 3 and 2), so there is time to finish picking in game. An early
  riser's 4 is 3 minutes past a normal run's end.
- **Time trained** (My Stats, leaderboard) sums each run's real length
  (end minus start). It was runs times 50, so early risers' 49-minute runs
  were over-counted by a minute each.

---

## 2026-11-08 — Specials: locked sets, boosts, #OnlineSensations

- **Sets can be locked.** `SpecialSet.requires` names a special in another
  set; until the trainer has found it (`lockedSetsFor`, from their
  `RareOpenerHit` rows), the set is out of their pool, its Settings button
  is disabled ("Locked"), and their Specials list shows one Locked row.
  The server-wide `/timer specials` shows every set as usual.
- **Boosts.** A special can carry `boost: { tag, chance, runs }`. Getting
  it gives the trainer that boost (`TimerSpecialBoost`, one row per trainer
  and set) for `runs` pings: extra `chance` drawn from the same set's lines
  with `tag`, never the granting line itself. Getting it again resets the
  count. Each ping with Boosts on spends one run; the granting ping's
  boost starts after it.
- **Early start** (`EARLY_START`). A new run started soon after the
  trainer's last ping (scheduled end plus delivery lag, so downtime does not
  cost it) is marked `TrainingTimer.earlyStart`: within 3 minutes, or 4 with
  Early Riser on. Its ping gets +1% special chance from the usual pool. A
  reset keeps the mark. The Start reply says so.
- **Boosts toggle** (`TimerUserSettings.boosts`, default on). Off: no boost
  applies and set boosts do not tick down.
- **Odds add.** `chooseOpener` cuts the random range into one slice per
  extra (width = its chance), then the usual 4%, then the common lines,
  stretching only the common part. So a ping is special with probability
  $\sum_i c_i + 0.04$; Loves plus an early start gives $0.04 + 0.01 + 0.04 = 0.09$.
  The lock (Matikanetannhauser) still works inside the usual 4%, and a
  locked special never comes from an extra.
- **Text fill.** `fillOpener` replaces every `{user}` (it was only the
  first) and `{set_name}`; the ping and the read view both use it.
- **Specials list is paged**, one set per page (`specialsView`): Back and
  Next, numbers within the set, the trainer's boosts and the page number in
  the footer. A trainer's own page also has the set's On/Off button
  (disabled and "Locked" while locked, rows hidden) and a read menu for that
  set's finds, so the 25-option menu limit is per set now. Managers' `/timer
  specials` pages too (Back/Next re-check the role). Set toggles left the
  Settings screen, which keeps DM Me Too, Early Riser and Boosts.
- New set `online-sensations` (#OnlineSensations, 12 lines) and Set 1's
  13th line, "Curren Chan", which unlocks it. Text source:
  `docs/special-sets/online-sensations.md`.
- Matikanetannhauser's line reworded. Migration
  `20261108130000_reword_matikane_special` moves her existing finds to the
  new text (checked on a scratch database).
- Migrations `20261108120000_add_special_boosts`,
  `20261108130000_reword_matikane_special`.
- Limit to know: finds are keyed by the line's text, so rewording a live
  special needs a migration like Matikane's, or its finds are lost (and for
  "Curren Chan", #OnlineSensations re-locks).

---

## 2026-11-08 — Uma reference from the JP master data

- `scripts/uma-reference/extract_umas.py` reads a JP `master.mdb` into one
  JSON per character (173: 145 umas, 135 playable, plus 28 NPCs): profile
  text categories, voice lines (`character_system_text`), cards and
  aptitudes, event titles, home-screen scene casts, voice-line mentions,
  affinity. Event dialogue is not in the mdb (asset bundles), only titles.
- Mentions first matched short names as plain substrings. The checking
  agents found false hits (グランマ as Gran Alegria, カフェテリア as
  Manhattan Cafe, サングラス as Grass Wonder). Short names now count only
  before an honorific or punctuation, and the speaker's own name is removed
  first (シュヴァル、グラン). Edges fell from 1,285 to 1,105.
- Briefs in `docs/uma-reference/briefs/`: written per batch, then checked
  by a separate refuting agent per batch (455 corrections), then
  `validate_briefs.py`. One batch (1056-1060) was written by its checker
  because the writer left no files, so it got a third, independent check.
  One checker wrongly removed Sakura Chitose O (1126) as "not in the data";
  restored by hand.
- `groups.json`: families, units, teams, top home-scene pairs and trios,
  and 6 suggested next sets after Mejiro.
- Viewer page source in `docs/uma-reference/index.html`, published as a
  private artifact. Dark by default, as asked.

---

## 2026-11-05 — Timer Settings, special sets, a special lock

- **Settings button** on the panel (second row; a row holds five). It
  shows the trainer's own settings, hidden, as buttons that flip in place
  (`TimerUserSettings`):
  - DM me too: the ping is also sent to their DMs. The DM pings nobody and
    is not deleted; closed DMs are logged and skipped.
  - Early riser: 49-minute runs (`startTimer` takes the length) and pings
    cleared after 2 minutes instead of 3.
  - Each special set on or off.
- **Ping deletion:** 3 minutes, or 2 for early risers. Asked to be 3/2.
- **Special sets** (`SPECIAL_SETS`): the 12 specials are Set 1. A new set
  of umas is a new entry with its own id. The roll draws only from the
  trainer's enabled sets (`rarePoolFor`). With none enabled, a rare roll
  falls back to a common line; the first version read past the end of the
  common list there, and a test caught it.
- **Special lock** (`SPECIAL_LOCKS`): Matikanetannhauser is locked to
  457773317739380738 until they have found it. Nobody else can get it:
  when anyone else rolls it, it becomes another of their specials. The owner
  gets it at 2% per ping, and the other 2% of their 4% is spread evenly over
  the other specials; everyone else's 4% is spread evenly over those too, so
  nobody's total changes. One roll picks the opener with the lock applied
  (`chooseOpener`). It went through two
  readings first (95% per ping for the owner; then a 95% lock against
  others at normal owner odds) before the owner settled on "a higher rate,
  locked to me". The lock ends by itself once the owner has it.
- Tests: sets and the empty-pool fallback, the lock as exact sweeps of the
  random range (owner 2% + 2% even, others 0% + 4% even, then 4% over all
  12), each setting, run and ping times,
  the Settings button.

---

## 2026-11-05 — Read the specials you unlocked

Asked by a member: a way to read the actual text of the specials they have
unlocked. The personal Specials list (panel button) now carries a "Read a
special" menu of the specials that trainer has had. Picking one shows its
full text, only to them, with the mention filled in as them (no ping).
`readSpecial` checks the choice against their own recorded finds, so a
forged choice cannot reveal a line they have not had. Only finds since
recording began count. Tests: menu lists only unlocked, full text as you,
another's special and forged choices stay locked.

---

## 2026-11-05 — Re-read open posts that were stored with no ID

Zix's post opens with `647176684566`, yet it read "no ID yet". The row was
made while the Message Content intent was off, so the opening message came
back empty and "no ID" was stored. Nothing read an open post again:
`/scout` with no ID only reused the stored one, and `backfill rescan`
skips open posts.

- `idInPost` reads a post's title and opening message afresh.
- `/scout` with no ID, in a post with none stored, uses it.
- `/applications tidy` re-reads every open post with no stored ID; an ID
  found is announced like a new post's (card, board, staff notice). The
  summary counts these as "IDs found on a second read".
- Tests: the Zix case (ID on the body's first line) through tidy, and a
  spaced ID through `/scout`. The tidy fixture's posts now have plain
  titles and can be sent to.

---

## 2026-11-05 — Rare lines recorded; pings cleared after 2 minutes

- Asked whether anyone had hit a rare opener yet: nothing recorded it,
  and pings are deleted, so there was no way to know. Each rare opener
  posted is now stored (`RareOpenerHit`: guild, trainer, line, time).
  `/timer specials` lists every rare line, found ones with their count and
  first finder, and the rest as "???". The scheduler draws the random
  number once, so the line posted is the one recorded. Openers moved to
  `timer/openers.ts`, so the tally and the scheduler share them without
  importing each other.
- Each rare line has a staff-given name (`RARE_OPENERS`: Overslept?!,
  Agnes Tachyon, Mihono Bourbon, and so on). `/timer specials` shows the name
  of a found line, never the line itself, so the list spoils nothing. It
  is three columns: name, times it came up, first finder. Trainers see
  their own finds, hidden, with the timer panel's **Specials** button;
  `/timer specials` is for Club Managers and shows the server's tally,
  also hidden.
- Expiry pings are now deleted after 2 minutes instead of 10
  (`NOTIFICATION_LIFETIME_MINUTES`).

---

## 2026-11-05 — Milestone roles as a ladder

Asked by staff: reaching the next milestone should take the previous role
off (Veteran to Ace), and the "Milestone added" reply read badly.

- `milestoneRolesFor(total, milestones, ladder)`: on a ladder, keep the
  highest milestone reached and drop every other milestone role; stacked,
  keep all reached and drop nothing. `applyMilestoneRoles` adds only what a
  member lacks and removes only what they hold.
- `awardMilestone` (each run) and `syncMilestones` (adding a milestone,
  turning the ladder on or off) both go through it. `syncMilestones`
  replaces `backfillMilestone`.
- The ladder flag lives in a new `TimerMilestoneSettings` table, defaulting
  to on, kept apart from `TimerSettings` because a row there starts the
  weekly award.
- `/timer milestone ladder on:<bool>`. The add, remove and ladder replies
  say plainly who got the role now, how many lower roles came off, and list
  the whole ladder.
- Existing stacked roles are not touched until a sync. One
  `/timer milestone ladder on:true` re-sorts everyone.
- Tests: the rule, a run swapping roles, a lower milestone added, ladder
  off then on.

---

## 2026-11-04 — Timer ping openers from the staff, with rare ones

The user wrote the openers: seven common lines, and six rare ones (a nod
to other characters) that together come up 1% of the time. They are used
word for word. Openers are templates with `{user}`, so the mention can sit
mid-sentence (the burger line). `pickOpener` maps one random number:
below 0.01 a rare line, evenly spread; above it a common line, evenly
spread. A 100,000-step sweep in the test gives exactly 1,000 rare picks.
The bold celebration lines underneath are unchanged.

Follow-ups: 「dominare」 in corner brackets; three more rare openers
(Mejiro, Wassho, Onii-sama); the rare share raised to 2%, then 4%, as the list grew to
12 rare lines.

---

## 2026-11-04 — Timer ping in Yayoi's voice

Asked: the timer's "has reached 0" ping should be livelier and more like
Yayoi (brighter wording, not colored text). The ping opens with one of
four cheerful lines, picked at random. Each thing worth celebrating gets
its own bold-led line: **Debut!** (first run), **Milestone!** (run #25
and so on), **Record!** (new longest streak), **Persistence!** (an ongoing
streak), **Promotion!** (milestone role). Late delivery reads "while I was
offline. It still counts!". Only the trainer is pinged, as before.
`buildPingContent` is exported for tests.

---

## 2026-11-04 — Welcome: random greetings, "Say hi!", boost thank-yous

Asked: replace Discord's system messages (random welcome, sticker reply
prompt, boost message) with the bot, as Yayoi.

- **Random welcome:** four built-in greetings in Yayoi's voice, one
  picked per join. A custom text can hold its own variants, split by
  lines of just `---`.
- **"Say hi!":** bots cannot use Discord's sticker prompt, so a button
  under the welcome posts a line from the presser to the newcomer
  ("**Friendship!** @a waves hello to @b!"). It pings nobody. Each member
  can wave once per welcome; this is remembered in memory for the last
  500 welcomes, so a restart forgets. The newcomer cannot wave at
  themselves.
- **Boosts:** `GuildMemberUpdate` from no `premiumSince` to one means a
  member started boosting, and gets a thank-you in the welcome channel
  that pings them. Discord sends no event when a member already boosting
  adds another boost, so those are not thanked. An uncached `before` is
  skipped, since its missing boost state would make any update look like
  a new boost.
- `WelcomeSettings` gains `wave` and `boosts` (both default on), set with
  `/welcome options`. `/welcome test` shows a random variant, the button,
  and an example boost line.
- Tests: variant splitting and picking, the button, waving once, boost
  detection and the thank-you, with boosts on and off.

---

## 2026-11-04 — Welcome in Chairwoman Akikawa's voice

Asked: the welcome should sound like Yayoi Akikawa. The default text is
rewritten as the chairwoman: short, emphatic lines, each opened by a bold
word ("**Welcome!**", "**Instruction!**", "**Expectation!**"), greeting
the newcomer as a trainer. A text saved with `/welcome message` is not
touched.

---

## 2026-11-04 — Board survives a move to a new bot account

The user is moving to their own bot application (they hold Railway but not
the old app's developer portal). A bot cannot edit another bot's messages.
The club directory already reposts when an edit fails, but the recruitment
board only reposted when the message could not be *fetched*. An unedited
foreign board would have thrown on every refresh and never moved on. Now a
failed edit also posts a fresh board. Test: an edit that throws
"authored by another user" leads to one new board, stored.

Also reverted the unused `idStatus` columns (1de37fc): the retry work they
were for was dropped, and they had broken the test fixtures.

---

## 2026-11-04 — One ask per post; a clearer ID ask

A new post got the "send your trainer ID" ping twice. `ensureApplication`
checked for a row, then waited for the opening message (up to three tries
1.5 s apart), then upserted. Two handlers for the same post (a repeated
event, or the old and new process overlapping during a deploy) both saw
no row and both reported `created`.

- The row is now made with a plain `create`. A second caller hits the
  unique key, reads the row, and gets `created: false`, so only one
  posts. `openApplication` also drops a repeat for a post it is already
  opening in this process.
- The ask now says what to type ("reply here with … for example
  `530 923 123 456`") and that a screenshot alone does not work. That post
  had the ID only in its picture.
- Tests: two concurrent opens of one post send one ask; two concurrent
  creates make one row.

---

## 2026-11-04 — Welcome message for new members

Asked: a message when someone joins the server.

- `GuildMemberAdd` posts the welcome (`lib/welcome.ts`) in the channel
  stored in the new `WelcomeSettings` table: a ping, then an embed with
  the text and the member's avatar. Bots are skipped. Only the newcomer can
  be pinged, whatever the text says. A missing channel logs a warning and
  posts nothing.
- `/welcome channel | message | test | off` (Club Managers). The text is
  edited in a modal so it can span lines. Placeholders: {user}, {server},
  {count}, {apply} (the application forum), {clubs} (the directory
  channel). The default text points newcomers to the club list and the
  application forum, with their trainer ID.
- Needs the Server Members intent for join events.
- Tests: `scripts/test-welcome.ts` (placeholders, only the newcomer
  pinged, bots skipped, off until a channel is set, custom text, a missing
  channel).

---

## 2026-11-04 — /applications tidy; Message Content check

The board after the first backfill listed 35 under "Going to": imported
accepted posts, mostly long archived. The user asked to close everything
except the posts open in the forum now.

- `tidyAction` applies these rules: a pinned post is removed; a `/resolve`
  decision is kept; a post open in the forum (active, unlocked) is set to
  Open, so it shows under Available; anything else still Open or without
  `closedAt` is closed. Accepted rows keep their status, and closing them
  is what takes them off the board. Open posts with an ID and no 30-day
  pace are re-scouted, since the backfill reads no daily data.
- Tyqical's open transfer post had been matched Joined (they are in Rose
  now); tidy puts it back to Open, since the open post is the application.
- Zix's open post begins with the ID, yet it read "no ID yet": the bot
  gets no message text. Tidy and backfill now say whether the client
  connected with the Message Content intent. Startup drops the intent
  rather than fail when the portal has it off.

---

## 2026-11-04 — Backfill: rescan, pinned posts, unread opening messages

The first real backfill (1,039 posts) found an ID in 270 of 1,037, and
every one of those was in the title; no ID came from a post body. The
pinned example post says "Trainer ID: 467492654277" in its body and was
also reported as having no ID. So the bot read no opening message text at
all. Either the Message Content intent was not in effect (Discord then
returns empty text, also for fetched messages), or the opening messages
could not be fetched. The old code swallowed both as "no trainer ID".

- `problem` now says which: "no trainer ID in the title or the opening
  message", "...; opening message could not be read (reason)", or
  "...; opening message has no text the bot can read". The report counts
  opening messages fetched with text, fetched empty, and failed. When none
  had text, the summary warns and names the likely fix.
- `rescan:true` re-reads imported posts that are done and have no ID, or
  an ID uma.moe did not find (`needsRescan`). Open posts are left to the
  live flow. Rows are upserted, keeping the post's date.
- Pinned posts (the forum's guide and example) are skipped, and deleted
  if an earlier run imported them. The example had been imported as
  Accepted.
- **Board:** "Going to" shows accepted applications only while the post
  is open (`closedAt` null). The 35 backfilled Accepted posts were mostly
  archived long ago and would have sat on it for good. The backfill now
  sets `closedAt` for every archived post.
- The no-ID posts are almost all from July 2025 to February 2026; from
  March 2026 most titles carry the ID. After fixing the reading, a rescan
  should recover the ones with the ID in the body. Posts whose ID is only
  in a screenshot stay without one.

---

## 2026-11-04 — Accepting gives the club role

Asked: on resolve, give the club role and remove every other club role;
visas stay.

- `clubMemberRole` (`applications/clubRole.ts`) picks the club's member
  role. It must be one of `CLUB_ROLE_IDS`, its name must match the club by
  `clubsForName` (the staff-role matching, so Primrose is not Rose), and it
  must not be a Trainer, Assistant or Visa role. With none, or more than
  one, it gives nothing rather than guess.
- `giveClubRole` gives it through `assignRole`, the `/role` rule. Other
  club roles and Tracen Applicant come off; everything else stays,
  including visas, which are not club roles. It checks the bot's own role
  is above the club role first.
- `/resolve` does this on accept, before the decision is posted, so the
  message can say "You now have the **Rose** role." On failure (no
  matching role, role above the bot, applicant gone), staff get an
  ephemeral note and nothing is changed.
- Rejecting, or changing a decision afterwards, does not touch roles.
- Tests: matching per club, Primrose vs Rose, decorated names, roles
  outside `CLUB_ROLE_IDS` ignored, two matches giving none, visa names.

---

## 2026-11-04 — Recruitment board; exact pings; sharper card

Asked: #recruitment should show only who is available and where they are
going, as one live message. The staff notice should drop the quota line.
An A+ post was pinging A. The card looked rough.

- **Board** (`board.ts`, new `RecruitmentBoard` table): one message in
  the recruitment channel, edited in place after every change. It has two
  sections:
  - **Available**: open applications, oldest first, one line each with
    the applicant, 30-day pace, time open and the post.
  - **Going to**: accepted applicants who have not closed their post,
    grouped by club.

  Refreshes are queued per guild. A deleted board, or a changed channel,
  means a fresh post. On its first refresh it deletes the per-application
  entries the previous version posted. The backfill's `post_open` option is
  gone; it refreshes the board once at the end instead.
- **Staff notice:** "Clears the quota of", "Highest tier cleared" and
  "Judged on" are gone, and so is the same in `/scout` elsewhere. With them
  went the dead code: `clubFits`, `fitsText`, `clubsWithQuota` and
  `headlinePace`.
- **Pings:** the A+ post pinged A because the old council roles were
  grouped by tier (`SEMI_COMP_COUNCIL_ROLE_ID` stood for A+ and A). The
  council pings and their `*_COUNCIL_ROLE_ID` variables are removed; the
  notice now pings only the exact recruiting role of each tag.
- **Badges:** the user supplied D, D+, C, C+, B and SS (310x360,
  transparent, framed like the others), so every rank uma.moe reports now
  has its picture. Their ribbon reads "CLUB RANK" where the older five read
  "CIRCLE RANK"; at 30 px it does not show.
- **Card:** drawn at 2x, with high-quality smoothing for the rank badge
  (now 30 tall). The badge files (310x360) were never the problem; the 1x
  canvas was.

---

## 2026-11-04 — Ask for the trainer ID; link Discord to trainer on close

Asked:
- With no ID in a post, ping the applicant for it, and decide only once it
  is in.
- Connect the applicant's Discord to the trainer, but for new applications
  only once the post is closed.
- Cover more ID formats.

- **No ID:** `openApplication` pings the applicant (`askForIdMessage`) and
  posts the recruitment entry as "Open, waiting for the trainer ID". The
  staff notice waits for the ID. `takeIdFromMessage` (on `messageCreate`)
  reads the applicant's own replies in their post while the application
  has no ID. The first ID found is scouted, carded and announced
  (`announceWithId`). `/scout id:` in the post does the same. Later numbers
  do not replace it; `/scout id:` does. Reading replies needs the Message
  Content intent; without it, `/scout id:` is the way.
- **`/resolve`** refuses to accept until the application has an ID.
  Rejected works without one (asked as a follow-up).
- **Linking:** `linkApplicant` writes the `/uma-id` link (`TrainerLink`)
  with `skipDuplicates`, so it never overwrites the member's link or takes
  a trainer another member has. New applications link on close, and only
  to a trainer uma.moe found (a name is known). The backfill links posts
  that are not Open, counts the links in its summary and marks them in the
  CSV.
- **ID formats:** text is NFKC-normalised first, so full-width digits and
  spaces read as ASCII. Four groups of three split by commas or dots now
  count as an ID ("467,492,654,277"). Only that exact shape counts, since
  commas and dots also group fan counts ("1,234,567,890 fans" is not an
  ID). Tested: "[467 492 654 277]", mixed separators, and a fan count
  before a real ID.

---

## 2026-11-04 — Month table: average per day in club, share of club

Asked: share of club, and average per day if possible. Both come from the
month's circle member list (`/api/v4/circles` for the circle named in that
month's profile row). That is one request per shown month, cached with the
daily view's requests: up to about 9 per applicant instead of 4.

- `clubMonthStats` runs every member's row through `monthGains`, the fan
  reports' rules: a member earns only on days they were in the circle.
- **Avg/day in club** is the trainer's in-circle fans divided by their days
  in the circle, with the days shown ("183,631 6d"). This fixes what the
  old bars got wrong: the divisor is days actually there, not the month's
  length.
- **Share of club** is the trainer's fans divided by every member's fans on
  the same days the trainer was in, with place among the members present
  then ("0.6% #21/30"). The first version measured the whole month and read
  Zix's 6-day October as 0.2% of TeamSirius; same-days gives 0.6%.
- A month in which the trainer was in two circles is measured in the circle
  the profile names. "Fans gained" still covers both circles.
- Ties share the better place.
- Follow-up: a raw 1.1% said little, so it was shown times 30. Then it was
  changed to: only who is in the club at month end counts (as in the fan
  reports, `isCurrentMember`). Leavers and kicked members are removed from
  the fans and from the headcount, and the share is multiplied by that
  month-end headcount ("vs avg member", 100% = an average member). A
  trainer who themselves left before month end shows "left before month
  end".

---

## 2026-11-04 — Backfill: match old application posts

Asked: #apply-for-club has a lot of old applicant posts; match them against
the data. `/applications backfill` (Club Managers) walks every post in the
forum: active ones, then archived ones, 100 per page. Each post without a
row gets one:

- The ID comes from the title, then the opening message. Old opening
  messages may be deleted; the title still counts.
- One uma.moe profile request per trainer (cached; 300 ms apart), with no
  daily data. Pace is the 3- and 6-month averages, and the 30-day pace is
  left empty.
- `matchApplication` sets the status in this order: in one of our clubs
  now (Joined); accepted tag (Accepted, with the latest of our clubs since
  the post's month); rejected tag (Rejected); archived or locked (the new
  `CLOSED` status, outcome unknown); otherwise Open. A trainer who was in
  one of our clubs after posting but is not now gets a note.
- The row keeps the post's own creation date. Nothing is posted unless
  `post_open:true`, and then only entries for open posts.
- It replies with a summary (statuses, how many are now in each club) and a
  CSV of every imported post. A run longer than the 15-minute interaction
  window reports in the channel instead.

Tests: the matching rules, CSV quoting, and a run over a fake forum
(pagination, other forums skipped, a deleted opening message, a second run
importing nothing).

---

## 2026-11-04 — Applicant card: month table instead of per-day bars

Asked: no per-day average on the monthly view; flag each month's club rank
instead, as a list of numbers. The per-day bars were misleading. A month's
figure depended on how many of its days uma.moe tracked the trainer, which
the profile does not say. Zix's October read 250K/day, but they were in a
circle uma.moe tracks for only part of the month.

- The bars are replaced by a table, newest first: month, club, the club's
  rank tier that month (`club_rank_name`: D to SS) and fans gained. (A
  fan-ranking column followed and was dropped the same day as noise.)
- Rank flags use `src/assets/ranks/<stem>.png` (`B+` becomes `B_PLUS`).
  D, D+, C, C+, B and SS have no picture yet; they are drawn as outlined
  labels and will switch to pictures when their files are added.
- The 3- and 6-month tiles are unchanged (still per calendar day).
- Tests: the new fields, and the rank name to file name mapping.

---

## 2026-11-04 — Club applications: scouting, /resolve, /close; club poster

Asked: show each applicant's last 30 days as a line and their last 3 to 6
months, to sort them into club areas ahead of time; draw every club on one
picture for #club-bio; add `/resolve` (a club, or Rejected) that locks the
post, then `/close` once they join; put each applicant's status and average
in #recruitment; and tell staff in #serious-discussion-only when someone
applies.

**Data (checked live against uma.moe on 2026-11-04).**

- `/api/v4/user/profile/{id}` gives the name, current circle,
  `circle_history` (one circle per month) and `fan_history.monthly`
  (monthly gain across every circle). It has no daily series.
- The daily series comes from each circle's `daily_fans` for that month.
  The values are lifetime counts, so rows from different circles and months
  merge into one timeline (`dailySeries`). `circle_history` names only one
  circle per month, so a trainer who changed circle mid-month (Zix: Indomie
  to TeamSirius in October) needs the previous month's circle as well.
  `scoutTrainer` reads both.
- `active_days` counts days with a gain, not days on record. In Zix's
  September there were 30 days on record, 17 with a gain, and
  `active_days` was 18. uma.moe's `avg_daily` is therefore per active day.
  The bot divides by calendar days instead, to match how quotas are set.
- A gap (no snapshot, often a circle uma.moe does not track): the rise
  across the gap is exact, so it is spread evenly over the gap's days and
  marked `estimated`. The card lists those days, and they do not count as
  active days. Zix had 21 estimated days of 30.
- Monthly averages leave out months uma.moe has no record of (not zero) and
  the first month on record (it may be partial), unless that month is the
  only one. The month in progress is shown but not averaged.
- The headline pace for sorting is the last 30 days when at least 7 days
  exist, else the last 3 months.

**Flow** (`src/lib/applications/`).

- `threadCreate` in `FORUM_CHANNEL_ID`: the bot finds the ID (title, then
  body; bare, bracketed or grouped digits, 9 to 12), makes a
  `ClubApplication` row, posts the card in the post, posts the
  #recruitment entry and sends the staff notice. The staff notice carries
  the card and the clubs whose per-day quota the pace clears.
- This replaces the old in-post tier ping. The same `*_COUNCIL_ROLE_ID`
  roles are now pinged in the staff channel, and Casual maps to the casual
  council along with B+.
- `/resolve`: a club's staff may accept into their own club only. Any
  club's staff, or a Club Manager, or a member with Manage Threads may
  reject. It tags the post (Club App Accepted or Rejected, the status tag
  first, so the five-tag limit drops an applicant tag rather than the
  decision), locks the post and replies with a Close post button. Running
  it again changes the decision.
- `/close` and the button: open by the applicant or club staff. An accepted
  post becomes Joined, an open one becomes Withdrawn, and a rejected one
  stays Rejected. For a tracked club, the bot checks whether uma.moe already
  shows them in the circle and notes it on the entry. Then the post is
  archived.
- Posts from before this feature get their row the first time `/scout`,
  `/resolve` or `/close` is used in them.
- Recruitment and staff channels default to the IDs given and can be set,
  or turned `off`, through `RECRUITMENT_CHANNEL_ID` and
  `STAFF_DISCUSSION_CHANNEL_ID`.

**Poster.** `/club poster [channel]`: a section per tier in directory
order, then a card per club with its avatar, expected rank, quota, uma.moe
rank and members with open spots. It is drawn at 2x scale. It is posted
once, not kept up to date like the directory.

**Not verified.** Clicking a button in a locked post was not tested against
Discord itself. Applicants cannot type in a locked post, which is why the
button exists. If the button is also refused, staff can still `/close`.

**Tests.** `scripts/test-applications.ts` (59 assertions) covers ID
parsing, the series (gaps, month boundaries, two circles), the averages,
the fits, the tags, the entry text, both images, and resolve/close against
Postgres with a fake post. `test-commands` now includes the new help page.

---


## 2026-11-04 — Monthly quotas count finished days too

Fwoxie on Primrose's day-4 report (monthly quota): "avg is still off". The
previous fix left MONTH counting through the latest snapshot, to keep the
reference replay. So Days in was 4, Avg/day was 114.05M / 4, and Expected
owed a whole day 4 that had only just begun, which put members like Auyo
(−14K) on the behind list. Fwoxie: no special case, count only what has
happened ("count less if necessary; better if so").

- MONTH is judged on the last finished day like the other periods:
  Expected, Behind, Days in and Avg/day count through it. Days remaining
  already did (2026-10-24). On day 1, before any day finishes, today counts.
- The reference replay keeps its 24 rows; expected, behind and avg/day are
  now checked for 13 finished days, worked out from each row's total and
  day-14 gain. Total, need/day and the gain still match it exactly.
- Test: day 4's monthly reset report gives 3 days, a three-day average and
  three days owed. `docs/quota-math.md` updated.

---
## 2026-11-04 — "Days in" and Avg/day count finished days (non-MONTH)

Fwoxie: Cosmos's day-2 report (Nov 3) showed "Days in 3". A report at the
reset already has a snapshot for the new day (taken just after the reset,
almost no fans), and `dataDays` counted through the latest snapshot, so
Days in was 3 and Avg/day was divided by 3: Tylina's 38.32M showed
12.77M/day instead of 19.16M.

- Outside MONTH, `dataDays` and `avgPerDay` now count through the last
  finished day, as the quota there already does. Before any day has
  finished, today counts.
- MONTH is unchanged: its quota and average count through the latest day,
  as the reference report does (pinned by the reference replay).
- Tests: day 2's report gives 2 days and the two-day average; day 1 in
  progress still counts as 1.

Also seen on that report: "To #100 (S): reached" at #199. Not this bug.
The club's points are synced right before its report, but the cutoff
points (the circle on #100 and so on) were cached for up to six hours, and
early in a month a few hours is enough for a fresh total to pass a stale
cutoff. uma.moe also updates circles over a few minutes after the reset
(Cosmos 15:00:14 UTC, the #100 circle 15:01:40), which can do the same.

- `refreshCutoffPoints()` re-reads the points on each cutoff place (four
  uma.moe requests) right before scheduled reports post, keeping the rest
  of the cached figures.
- A club ranked below the cutoff above has not reached it: "To #100" shows
  "—" instead of "reached" when the points disagree with the rank, and the
  band bar and the scene's marker stop short of the top (`bandRatio`,
  98%).
- Test: #199 with points above #100's stays short of the top.

---
## 2026-10-31 — Merge Mambo and /help; Nice Nature and Dream Journey held back

Fwoxie: merge Mambo (with `/help`), not the two themes still waiting on
their pictures. `Palette.hidden` leaves a theme out of the `/club reports`
menu; Nice Nature and Dream Journey set it. Their scenes and palettes stay
in the code, ready to show once `nature-*.png` and `journey-*.png` exist:
remove `hidden` then.

---
## 2026-10-31 — /help redesigned as a panel

Fwoxie: "design the help thing first". The embed list worked but was a wall
of text. `/help` is now a laid-out panel (Discord's components V2), only to
the asker:

- A honey-peach edge (Akikawa's avatar colour), a header with her avatar,
  who she is in a line, then the page, then a **Browse a topic** menu that
  swaps the page in place (`help:topic`, routed in `index.ts`).
- **Start here**: what every trainer uses (`/uma-id`, `/fans me`, the
  timer) and what a club's staff set (`/club reports`, `fancount`,
  `profile`). A Club Manager is told everything is open to them.
- Topic pages (Fans and quota, Clubs, Trainer Timer, Moderation and
  posting) list their commands grouped by who can use them; the timer page
  explains the panel's buttons.
- Commands are clickable mentions: `registerCommands` now keeps the IDs
  Discord returns (`commandIds.ts`); without them a name shows as code.
- Tests: every command has an audience and a page and appears on it; each
  page under 4000 characters and 40 components; the menu swaps pages; the
  reply is private and components V2; mentions with and without IDs.

---

## 2026-10-30 — /help

Fwoxie asked for "an Akikawa help that lists everything".

- `/help` (`src/commands/help.ts`) replies only to the asker with one embed:
  every command and subcommand, grouped by who can use it (everyone; a
  club's staff and Club Managers; Club Managers; moderators, with the
  Discord permission each needs), then the Trainer Timer panel's buttons.
- The list is built from the registered commands' own names and
  descriptions, so new commands appear by themselves. Only the audience is
  kept by hand (`AUDIENCE`), mirroring the handlers' permission checks.
  `index.ts` hands the command list to the help (`setHelpSource`), since
  the help cannot import the list that imports it.
- Tests: every command has an audience and no audience entry is stale;
  every command appears; fields stay under 1024 characters, the embed
  under 6000 and 25 fields (it is about 4000 and 14 now); the real handler
  replies ephemerally with the real commands.

---

## 2026-10-31 — Nice Nature and Dream Journey themes

Fwoxie: "just do some designing for Nice Nature and DoJo too". Each is a
palette (both pass `scripts/palettes.ts`) and a scene band, built like
Mambo's: her picture by mood when supplied (`nature-*.png`,
`journey-*.png`), a stand-in until then. The theme menu is at 21 of 25.

- **Nice Nature** (`drawNature`, palette `nature`): her family bar after
  hours, where articles about her hang on the walls (canon). Plank walls,
  a window onto a snowy December street (the Arima Kinen, third three
  years running), clippings ("3RD!", "ARIMA KINEN", "3RD AGAIN",
  "BRONZE"), a calendar at Dec 25, wooden menu tags (oshinagaki), a bottle
  shelf, a red lantern, the oden pot (her usual buy) and the cat from her
  phone's wallpaper on a stool. The rank band is a garland of origami
  cranes (her origami; the cranes fans brought the real horse): folded in
  her green and red up to the club's place, flat paper beyond. She stands
  behind the counter; until her picture exists a bowl of oden sits there.
  Lines: "Huh. Since when are we this good?" / "Third's not bad… right?" /
  "Eat something first. Then we fight." (and at her worst she sets out a
  bowl). Palette: dark wood cards, her green as the accent, bronze `#e8935a`
  for third.
- **Dream Journey** (`drawJourney`, palette `journey`): a railway at dusk,
  "Witness of Journey's End". Hills with town lights, telegraph poles,
  Japanese station name boards for the two ranks, the rails travelled
  gold (Stay Gold's streak of gold) up to the club's place, where she
  stands (her packed case until her picture exists: she loves packing).
  A night train waits at journey's end; her bench holds a chess game and
  chamomile (she makes it for Orfevre). The mood is a railway signal and
  the light: green at golden dusk ("Thorough preparation. All as
  planned."), yellow at nightfall ("A small detour. I'll amend the
  itinerary."), red in the dark with the white king down on the board
  ("Leave the rest to me. Personally."). Palette: dark olive cards, her
  pale gold `#e6e08a` as the accent.
- Mambo's flags: no dorm flags or emblems exist in any source found
  (Ritto/Miho have none on the wiki or fan sites); the canon sports day is
  the "Tracen Cheer Squad" story event. Fwoxie: use Tracen things instead.
  What is confirmed canon: the motto "Eclipse first, the rest nowhere."
  (唯一抜きん出て、並ぶ者なし), the Three Goddesses statue (三女神像), and
  the horseshoe (the summer uniform's clip and brooch). No crest design or
  school colours were found, so none are invented. The generic flags are
  now pennants in her blue and coral and white, each with a gold horseshoe
  (`pennantString`); the centre pole carries the motto on a banner
  (`mottoBanner`); the Three Goddesses stand in bronze between her tent
  and the school (`threeGoddesses`).
- Then a crowd at the back of the field (Fwoxie: "put small fellow umas
  and trainers behind"): `crowd()` places the pictures in
  `assets/scenes/mambo-crowd/` (chibis of other Umamusume, from Fwoxie)
  in turn with drawn trainers in suits, some cheering, each a little in
  front or behind. It keeps clear of the tent, the team banners and her.
  No pictures yet, so trainers watch alone for now.
- More of them (Fwoxie: "put the umas in more places"): with crowd
  pictures, a team of three or four on each end of the rope leans back to
  pull (`crowdChibi` with a lean), and three or four cheer in front of the
  tent, low enough to keep the banner clear.
- `scripts/shrink_chibis.py` (Python, Pillow): Fwoxie's UmaViewer
  screenshots came to 200 MB. It crops each to its character by the alpha
  channel and scales it to at most 440px (or `--height 220` for crowd
  chibis): about 140 KB each. Tried on three earlier screenshots: 1.0 MB in,
  0.4 MB out (0.1 MB at crowd size).
- Still 44 MB for Fwoxie's batch, so the script now also reduces each
  picture to 256 colours (Pillow's fast octree, which keeps alpha), and the
  defaults drop to 320px (main) and 160px (crowd), still above the 280px
  and 80px the 2x render draws them at. The same three screenshots: about
  20 KB each at 320px, 8 KB at 160px; side by side with full colour they
  are indistinguishable. `--colors 0` keeps full colour.
- The crowd itself: Fwoxie's zip had 266 chibis at crowd size (7.3 MB for
  both sizes; 2.2 MB at 160px). Near-duplicates were removed (each picture
  scaled to 12 x 24 and compared by mean colour difference; a picture
  within 0.10 of one already kept is dropped), leaving 163, 1.4 MB, in
  `assets/scenes/mambo-crowd/` as `001.png` to `163.png`. `dailyPick`
  shuffles them by the UTC day, so each day's report draws a different 28
  and the same report all day.
- "More ppl": two crowd rows (a back row at 78% size, tighter), two
  classmates to each trainer, six per tug-of-war team and six cheering at
  the tent in the wide image (four in tall), and 80 drawn a day. About 75
  umas in the wide band.
- Then (Fwoxie: the crowd as a backdrop, sitting; Mambo cheering, big;
  "signs and shit"): `seatedAudience` sits the pictures in two rows on
  coloured picnic sheets across the back of the field, each cut off below
  the waist where she sits, every fourth holding up a cheer sign on sticks
  ("MAMBO!", "ファイト!", "WASSHOI!", "がんばれ!", "110%!", "♥ MACHITAN ♥",
  "マンボ〜♪"). The tug-of-war teams and the tent cheerers are gone; the
  rope and bow still mark the club's place. Her picture is drawn nearly
  the band's full height, in front; the stand-in pom-poms are bigger too.
  Without crowd pictures the standing trainers return.
- Her picture (Fwoxie, 2026-10-31): `mambo.png`, cropped to 184 x 320 and
  256 colours, used for every mood until `mambo-calm/uneasy/yandere.png`
  arrive (Fwoxie will do her expressions). Her fallen cap at her worst is
  only drawn without a picture, since the picture wears it.
- Her expressions (Fwoxie): `mambo-calm.png` (big smile),
  `mambo-uneasy.png` (surprised "o"), `mambo-yandere.png` (crying ><),
  the same pose and crop as `mambo.png`, which stays as the fallback.
  Her hands are up behind her head, so the pom-poms (blue left, coral
  right) are drawn there, at either side of her head, over the picture.
- Better pom-poms (Fwoxie: "like real ones"). Openclipart has none on
  their own, only on cheerleaders, and the best of those (330069, cut out
  and recoloured) was a flat cartoon shape. `pomPom` is redrawn instead:
  a few hundred wide, curling, glossy strips fanning from the handle, back
  to front, shadowed at the core and lit from the upper left, with glints
  near the tips, like the real vinyl ones.
- Then in motion (Fwoxie: the ball was "too round", they can fly, "commit
  to a moving area", no dark middles): each pom-pom is a burst flung from
  her hand, strips streaming towards a throw direction (up and out on
  each side) and fanning to either side, longest along the throw, curling
  back into it; no core shading. Then ("away from her hand", "too high") thrown
  sideways at hand height instead of up, and a little smaller.
  Still "terrible": soft outline-free strands clash with the cel-shaded
  chibis. `pomPom` now draws them in the chibi style: a fringed silhouette
  with rounded strand tips and a dark outline, a flat base, a lighter lobe
  to the upper left, a few strand lines and a small shine, stretched along
  the shake. Colours deepened ("bad color"): blue `#1478c4` / `#4fb3f2`,
  coral `#d8433f` / `#ff8a78`. Still clashed ("atrocious… colour change too big?"):
  her outfit is pastel, about 30% saturation (cap `#9084c0`, coat
  `#c0d8e4`, ribbon pink). The pom-poms now take her coat's blue
  (`#8fbcd9` / `#b4d6ea`) and her ribbon's pink (`#e49aab` / `#f2bcc6`),
  with a small step between base and highlight, and a softer outline. Too
  grey ("make a proper purple/pink… same w blue"): settled between the two,
  sky blue `#4f9fe0` / `#86c2f0` and orchid `#c86ac8` / `#e39ae0`. In
  the end Fwoxie preferred the earlier round, glossy strand pom-poms
  ("the old circle one is just better"), so `pomPom` and its placement are
  back to that version (blue `#0f8dce`, coral `#ee5b56`, at her hands).
- The scenes now frame the cards (Fwoxie: "the pic colours should bleed
  through the sides"): Mambo's field, Nice Nature's counter wood and Dream
  Journey's ground run down the full image instead of stopping under the
  band, which left the sides black. Mambo's field deepens below the band.
- Mambo is a dark theme now ("swap to dark mode"): navy cards (`#131f2e`),
  her blue `#4fb3f2` as the accent, top 3 gold, ribbon pink `#f48fb1` and
  sky blue `#6fc3f5`. `scripts/palettes.ts` passes.
- Speech bubbles have no tail in any scene (Fwoxie: "most useless line
  ever", then "the other themes too"); each speaker stands beside hers. A game pom-pom from UmaViewer (Nice
  Nature's or King Halo's cheer outfit) would match best, if supplied.
- A school sports day (*undōkai*): blue sky with the sun and clouds, two
  strings of little flags hung from a pole in the middle, trees and the
  school at the horizon, children in red and white caps along the far
  edge, a packed-dirt field with chalk lane lines.
- Her cheer tent, striped coral and white, with "TALENT TAKES TIME!" (her
  tagline) on its banner and an orange cat on the roof (Hachimi, the cat
  half of the Mambo meme). Chickens loose on the field (the "Mambo oh
  yeah" clip), one at her feet.
- The rank band is a tug-of-war: a braided rope between the bottom
  cutoff's coral team pole and the next rank's blue one, chalk ticks every
  tenth beneath, her ribbon bow (her emoji) tied on at the club's place
  (`race.progress`, fan points as everywhere). She stands on it.
- Her mood (`sceneMood`), as comedy rather than Still in Love's dread:
  sunny with confetti bursting round her and "Mambo~♪ Wasshoi!"; the sky
  greying and "This time for sure!"; at her worst her own rain cloud, her
  newsboy cap on the ground, a spider let down beside her (she hates
  them) and "Wah—!? Not again…".
- Her picture: `mambo-calm.png`, `mambo-uneasy.png`, `mambo-yandere.png`
  (or `mambo.png`) when supplied; until then two pom-poms, coral and
  blue, bounce on the bow.

---

## 2026-10-30 — Mambo palette (Matikanetannhauser), colours only

The first light theme meant for a scene: her sports-festival design is
daytime. Her image colours are blue `#0f8dce` and coral `#ee5b56`; both
are too pale for text on white, so the backdrop uses bright versions and
the text uses deepened ones.

- Backdrop: her sky blue `#58b4ea` fading to coral blush `#ffc9c2`.
- Cards near-white (`#fffdf9`), panels pale sky (`#eaf5fc`).
- Accent and #1: deep blue `#0a6aa3` (5.26:1). #2 ribbon pink `#b0307a`,
  #3 bronze `#7a5600`, #4 violet `#5b4bb5`. Behind: coral-red `#c42f2a`.
- `scripts/palettes.ts`: every colour meets its floor; top 3 and behind
  colours are distinct.
- No scene yet (sports festival, tug-of-war rope, her chibi); it needs
  her art.

---

## 2026-10-30 — Behind-quota alert: a tick in /club reports

GimmeKiss asked for the report to be "only the picture", without the pings
and the behind list. That was possible (alert frequency "Never" in `/club
admin`), but only Club Managers can open that form. Fwoxie: move the
setting to `/club reports`, make "never" drop the text too, and have the
alert follow the report rather than its own timer.

- `/club reports` has a fifth field, **Behind-quota alert**, one tick:
  "Ping staff and list who is behind". Ticked, each report comes with the
  alert when anyone is behind (`alertFrequency` DAILY); unticked, the
  report is the picture only (NONE: no pings, no list). The confirmation
  says which.
- `/club admin` no longer has the alert select (it was full at five fields).
- Migration `20261030120000_alerts_with_each_report` moves clubs on
  EVERY_3_DAYS or WEEKLY to DAILY. The enum keeps those values; nothing
  offers them now. `isAlertDue` is unchanged: DAILY's 12-hour slack still
  stops a manual post and the scheduled one double-pinging.
- The rank-based race position tried earlier today was reverted: Fwoxie
  chose fans. The runner still shows the fan gap between the cutoffs.
- Tests: the reports form has the tick (ticked for a club with alerts on,
  may be left empty); unticking saves NONE, ticking saves DAILY; the admin
  form has four fields for a tracked club. README and `docs/quota-math.md`
  updated.

---

## 2026-10-26 — Still in Love theme (preview, not merged)

Fwoxie asked for a Still in Love theme: no race, her "staring at you with
evil eyes", and her yandere side shown the way her scenario turns the
screen red. Food is no longer central.

- **Palette `stillinlove`**: dark wine cards. Her blue `#6FBBF1` is the
  accent and mint means on pace. Red appears only for behind (and her
  mood), so the only red in her report is whoever is behind.
- **Scene** (`drawStillInLove`): her room at night.
  - A gallery of gothic arched windows with a crescent moon (never full;
    she dislikes full moons) and bats.
  - Her, centre stage, staring out. Until her chibi exists, her
    half-lidded red eyes in the dark.
  - A side table of red jam jars, a candle, and a mirror draped with cloth
    (she dislikes large mirrors).
  - Bobbin lace along the bottom of the band.
  - Her line, faint, under her gaze.
- **Mood** (`sceneMood`, smoothstep of the share behind: 0 under 5%, 1 at
  half the club): the walls, window sky, moon, lace, petals, candle and
  eyes all turn from calm to red, and a red vignette closes in. The line
  goes from "I still love you." to "…why are you leaving me behind?".
- Fwoxie's second pass:
  - Two windows only, standing for the rank band. The bottom cutoff is
    under a pale crescent (left) and the next rank up under a full blood
    moon (right), each named on a brass plaque. The window gallery is gone.
  - The moons are drawn, not tinted: the crescent has its own layer and
    shading; the blood moon has maria, rimmed craters, a halo and a cloud
    wisp. They no longer change colour with mood.
  - Her line is in a game-style speech bubble pointing at her.
  - Blood, scaled by mood: splats with drips on the window glass, drops
    hanging from the lace, the bubble bleeding at its worst, and spray on
    the report's outer corners and edges. That spray is drawn after the
    report, kept to the margins and corners so no figure is covered.
- Third pass ("blood splatter looks mid … put some knives and shit too"):
  - The drawn blood is replaced by public-domain Openclipart pictures in
    `src/assets/scenes/stillinlove/` (sources in its `CREDITS.md`): splat,
    drips, thin drips, smears and spray. If any file is missing, the
    scene falls back to the drawn blood.
  - Glass: drips running down each window, plus a splat past mood 0.5.
    Lace: thin drips hang from it. Report: smears and spray along the
    outer edges and the bottom margin only, so no figure is covered.
  - Knives escalate by mood. Calm (under 0.34): her jam knife lies on the
    table. Uneasy (under 0.67): it is stabbed upright into the table. At
    her worst: a cleaver and the knife are driven into the cards' outer
    top corners, dripping. `stabbed()` clips the blade at the surface so
    it reads as driven in.
- Fourth pass (Fwoxie: moonlight "ew", windows too wide, "blood bleeds
  from sides", "add some roses", "where's my SiL reference sheet?!"):
  - Windows are back to the first draft's tall, narrow shape (88 wide),
    with a slimmer ledge. The plaques sit just under the ledge.
  - `moonlight()`: one shaft per pane, so the mullions cast dark bars. The
    shafts slant in towards her, fade before the lace, pool where they land,
    and carry dust motes. They are drawn with `screen` so the table and wall
    stay visible through them. Cool from the crescent; red from the blood
    moon, stronger as she turns.
  - No more smears running in from the image's sides. Blood on the report
    is now splatter on the cards' corners, a bloody hand reaching up over
    the bottom edge (mood 0.5+), and the knives in the top corners.
    Bloody handprints appear on the wall from mood 0.4.
  - Roses (Openclipart 202514): a bud vase of three on a longer side
    table, and one lying on the calm window's ledge.
  - `docs/still-in-love-reference.md`: her design and character from the
    wiki, and what the theme uses or leaves out.
  - A red thread from her to the cards was tried and removed: without her
    body it read as a tail. It returns with the chibi.
- Fifth pass (Fwoxie: the moonlight is still "ew"; "go read on SiL and
  see what else you can add"):
  - Light redesigned as a layer (`moonlightLayer`). Each moon now sits on
    its window's outer side, so the light slants in towards her. Each pane
    casts a shaft with brighter rays and dust in it. The shafts light the
    lace and carry on, at 45% and blurred, over the top of the cards. Each
    window also casts a soft glow on the wall round it. The cool crescent
    light is fixed; the red light grows with mood.
  - From the reading (reference sheet updated): red velvet curtains tied
    back with white ribbons and gold hearts; gold heart charms and one blue
    diamond on the lace (her dress); red spider lilies in the vase for her
    "Scarlet Lily" unique skill (roses there removed); a glass of red for
    her profile's "unquenched thirst", spilling at her worst.
  - Then, at Fwoxie's ask, the light fades much faster: down to 45% a
    quarter of the way and 12% by 60%, and gone just past the top of the
    cards (`reach` hero + 40, was hero + 120).
- The lace shows the distance between the two ranks (Fwoxie: "something
  to show the proper distance … like how rgb thingies work"). Between the
  two windows' centres its holes are a light strip: lit gold from the
  bottom cutoff up to the club, the club's own hole bigger and glowing in
  her blue with her blue diamond hanging from it, and dark beyond. It uses
  the same `race.progress` as Oguri's runner. The fixed centre diamond is
  gone; the diamond now marks the club.
- Then (Fwoxie: "grow a flower field", "the uma should stand on top of the
  dot", the blue marker "looks mid"):
  - The marker is a heart (her emoji), ruby in gold, glowing in place of
    the hole. A hanging charm sat below the lace, behind the cards. The
    blue diamond is gone.
  - She stands over the marker: her eyes (and later her chibi) move with
    the club's progress. Her bubble flips to her left when it would run
    off the right edge. Wall handprints skip spots where she or her
    bubble is.
  - `lilyField`: a sparse field of red spider lilies (Openclipart 345040)
    along the lace from past the left plaque up to the marker, none
    beyond: she has walked through it.
- Then (Fwoxie: keep the blue diamond idea but do it justice, "where
  glisten"; the pale yellow on white is "a crime"; the heart "ain't
  working"; curtains not always red; "a real flower field"):
  - `blueDiamond`: a brilliant-cut gem from the side, crown and pavilion
    facets in her blues, a glow and three four-pointed glints. It replaces
    the heart as the club's marker.
  - Lit holes are saturated gold beads (`#fff0a8` → `#ffc21a` → `#c47a00`)
    with a warm glow.
  - Curtains go from deep blue velvet (calm) to red (at her worst).
  - `lilyField` is a real field now: three rows, each further back rooted
    higher up the wall, smaller and darker (brightness filter), so the
    ground recedes. In bloom up to the marker; past it, bare stalks with
    closed buds (spider lilies flower before their leaves). Under the side
    table only a short front row grows, so its things stay visible.
  - The faceted diamond read as "too specific". The marker is now
    `blueHeartGem`: a heart-cut blue diamond drawn as one polished stone
    (light pooling from the upper left through ice blue into sapphire,
    facets only hinted at, a bright rim, a soft highlight, one fine glint),
    13 px, sitting in the dot's place.
  - Then 10 px, with a five-stop sapphire gradient and light coming back
    out low on the right. The gold beads now change with mood: deep amber
    on the white lace (pale gold washed out there), bright yellow gold on
    the red lace, so they read on both.
- Her chibi (three UmaViewer poses from Fwoxie): smiling when calm,
  worried when uneasy, teeth gritted at her worst (`stillInLovePose`, the
  same thirds as her lines). She stands on the lace right over the club's
  marker, with a shadow at her feet and, past mood 0.4, a red aura behind
  her. The bubble keeps clear of her and points at her face. Petals now
  fall behind her, so none lands on her face.
- Tried without the speech bubble for Fwoxie to compare; the bubble is
  still on in the code.
- The unbloomed side looked scattered ("holy scatter"): every row of the
  field now has dark grass (`grassTuft`), and past the marker the buds
  grow in clusters of two or three stalks.
- Tested in `test-cutoff`. `scripts/palettes.ts` passes.

---

## 2026-10-26 — Live timer leaderboard; panel kept at the bottom

Asked for: "design a current lb one too", "repost panel", "show live daily
results too". The first weekly results post landed under the timer panel in
the same channel, so the panel was no longer at the bottom.

- **Live board** (`renderLiveBoard`, 2x): this week's top 10 on the left,
  top 3 bold in their place colours with bars against the leader and a line
  on who takes the weekly role. Today on the right: the day's runs and
  trainers, then its top 5 (`getDayBoard`, sharing `standingsBetween` with
  the week).
- **Kept at the bottom** (`livePanel.ts`, new `TimerPanel` table, additive
  migration `20261026170000_add_timer_panel`): `postPanelPair` deletes a
  channel's old board and panel and posts the board, then the panel.
  - `/timer panel` uses it.
  - The weekly results post and `/timer publish` repost the pair under
    themselves when it lives in the same channel (`keepPanelAtBottom`).
- **Refresh.** A finished run marks its guild dirty. The scheduler redraws
  dirty boards at most once every 30 seconds per channel; a guild stays
  dirty until redrawn, so nothing is lost inside the throttle. At each new
  day (and at startup) every board is redrawn, so "today" resets.
- **Expiry refresh** now uses the channel's current panel from
  `TimerPanel`, falling back to the panel the run started from. Runs begun
  before a repost still update the new panel.
- Tested in `test-timer`: day board, pair post and repost, and throttled
  redraw.

---

## 2026-10-26 — Oguri posed running; real dirt and flow

- Fwoxie rigged the chibi in UmaViewer into a forward-leaning dash, facing
  the finish. It is `src/assets/scenes/oguri-run.png` and is used on the
  race track. The standing `oguri.png` stays for clubs with no race.
  `sceneArt` now loads any scene picture by name.
- The run pose already leans a little too far ("her tilt is a bit *too*
  big"), so it is turned back 0.1 rad and drawn 25% smaller. The standing
  picture keeps its 0.12 rad forward tilt.
- Fwoxie: "please use real dirt and flow". The pale puffs and flat lines
  are replaced:
  - `drawDirt`: a tan dust haze along the ground fading behind her, then
    46 seeded clods of soil and torn turf. Each is an irregular lump thrown
    low and back off her heels; small bits fly furthest.
  - Tapered wind streaks were tried and removed ("remove the flow thing").

---

## 2026-10-26 — Oguri race track; last week's timer results on setup

**Race track** (Verillia's idea: "could we have the mascot run across, with
their progress depending on their position in the rank bracket?"). Fwoxie
supplied a clean, transparent chibi of Oguri in her holiday outfit, which
replaces the plush.
- When a club has rank-band points, the Oguri scene's rail becomes a track.
  - A simple starting gate (three numbered stalls) sits at the left.
  - The start sign names the band's bottom cutoff ("#500 A+") and points
    left.
  - The finish sign names the next cutoff ("#100 S"), points right, and
    sits under a chequered banner.
  - The sign posts copy the rail's dividing posts exactly.
  - Her food is piled past the finish.
- She stands at `sceneRace().progress` along it: (points − bottom
  cutoff) / (next cutoff − bottom cutoff), by points, as in the rank band
  bar. She leans forward, a little off the ground, with speed lines and dust
  behind her, and is short enough to run under the hanging food.
- Without band points (the top band, or no data), she stands by her food as
  before.
- Tested in `test-cutoff` (labels, 60% along, no race without data).
- Fwoxie supplied the game's food from UmaViewer as transparent pictures:
  burger, rice mountain, and ramen and hamburg-steak meal trays. They are
  cropped into `src/assets/scenes/food/`.
  - Past the finish, laid side by side at one scale: the ramen tray, with
    the lone burger on its left and the tall rice bowl on its right, then
    the hamburg-steak tray.
  - A first cut stacked the trays. Fwoxie: "who stacks multiple plates on
    top of each other". The burger tray was dropped.
  - The burger leans inwards against the ramen bowl (0.22 rad): bottom on
    the tray, top on the bowl's upper side.
  - The rice bowl sits a little further out, so the ramen's seaweed shows.

**Image quality.** Fwoxie: "can the pic be higher quality?". The fan report
now renders at `RENDER_SCALE` = 2 (`cards.ts`).
- Layout stays in plain pixels; each canvas is twice the size and its
  context scaled. `withScene` lays out at plain size and draws the report
  into its own 2x canvas.
- Tall is now 1800px wide and wide 3400px. Files are about 0.7-1 MB, well
  under Discord's upload limit.
- The chibi and the food pictures are large enough for 2x at the sizes
  drawn.
  - The signposts snap onto the nearest rail post (`onRailPost`). Before,
    one landed 2px beside a rail post and read as a doubled post.
  - The rail is drawn posts first, then the bars, so the bars cross in
    front, at the signposts too. Fwoxie had said the posts "feel above the
    horizontal bar". The dark shadow band under the top bar and the blue
    shade on the posts read as odd colouring. Both are now a light grey
    edge (`RAIL_SHADE`).
  - Real burgers and rice mountains hang in the garland between the drawn
    onigiri and carrots.
  - If any picture is missing, the scene draws its own food as before.

**Timer**
- Weeks already end on Sunday 24:00 Japan time (`TIMER_STREAK_TIMEZONE`,
  default `Asia/Tokyo`), unless that variable is set otherwise on the host.
- Fwoxie: "probably post last week's results too". A new `TimerSettings`
  row now starts at the week before last. The first setup is therefore
  awarded last week at the next minute's check, and posts its final board.
  - Only the latest ended week is ever awarded, so nothing older is.
  - The `/timer rewards` reply says so on first setup, and asks for the
    channel in the same command.
  - Tested in `test-timer`.
- Fwoxie: "do a one time leaderboard publish thingy". `/timer publish
  [channel] [ping]` posts last week's final board on demand: in the given
  channel, else the rewards channel, else where it is used. It pings the top
  3 unless `ping:false`, and never changes roles. The Monday award and this
  build the same post (`weekResultsPost` in `boardImage.ts`), tested in
  `test-timer`.

---

## 2026-10-26 — Distinct top 3 colours; an Oguri Cap scene

Asked for: "top 3 should have different colors", and an Oguri theme that
looks like Oguri, maybe with a free chibi of her.

- **Top 3**: gold and bronze drifted together, most of all once darkened
  for light palettes. 1st vs 3rd measured only 17 to 34 (CIE76 ΔE) in 10
  of 16 palettes. `scripts/palettes.ts` now requires ΔE ≥ 35 between each
  pair of the top 3.
  - Dark palettes use a clear gold (`#ffd23a`) and an orange bronze
    (`#ff8f3f`). The bronze is kept orange, not red, so a top-3 name never
    reads as behind.
  - Light palettes use olive gold `#6f5f00` and copper `#9c4600`.
  - The wide sidebar's "Top 3" list now numbers each place in its colour.
  - Fwoxie then clarified they meant the names. The top 3 names in the
    on-pace table, and in the sidebar's Top 3, are now bold in their place
    colour. This drops the old rule that "a coloured name means behind".
    That rule is safe to drop: the table lists only members on pace, and
    behind names sit in their own card.
  - Silver read as plain text: near-white on dark palettes, dark grey on
    light ones. It is now a steel blue, `#9fb8e6` on dark palettes and
    `#4a6898` on light ones. The check also requires ΔE ≥ 25 between each
    top 3 colour and `text`. Akikawa and Sakura swap their grey for it.
  - Fwoxie: gold "looks annoying" on light palettes; "cream looks not like
    gold". A gold dark enough to pass 4.5:1 on a light card is olive-brown.
    Medal chips were tried and rejected ("just the text color").
  - Light palettes now use a real gold, `#a87800`, about 3.2:1 on the
    cards, and a brown bronze, `#7f3f1a`, kept away from the behind red.
  - Place colours are only bold top 3 names and the 4th-place bar, so
    `scripts/palettes.ts` now holds them to the 3:1 floor for large bold
    text and graphics. (Superseded the same day; see below.)
  - Fwoxie: "you can use diff colors". So light palettes drop the medal
    colours for raspberry `#c2185b`, teal `#0b7285` and violet `#7048b8`.
    Each reads at 4.5:1 or more on every card, the three are at least ΔE
    46 apart, and they are clear of the behind red and the on-pace colour.
    The 3:1 exception is gone, and place colours are back to the 4.5:1
    floor.
- **Oguri plush**: Fwoxie supplied a photo of an Oguri Cap plush. It looks
  like official merchandise, which was flagged to Fwoxie. It is cut out of
  its warm grey backdrop by a flood fill from the edges. The backdrop is
  told apart from her cool white hair by warmth, and from her lighter, pinker
  face by brightness and green against blue. Fwoxie: "the crop is off".
  The photo's drop shadow and the shadowed hair strands are mauve-grey and
  stayed stuck to her side. GrabCut came next. Fwoxie: "that's even worse".
  It lost her left side hair and left a grey lump on the right.
  - The final cut is traced by hand: an outline of her ears, ahoge, head,
    cheeks, body and feet, in photo pixels, filled at 4x.
  - Only a thin band along that outline is cleaned of backdrop-tinted
    pixels. Her cheek rows are left alone, since their shading has nearly
    the backdrop's tint.
  - The mask is then tidied: the largest piece kept, gaps closed, edge
    softened.
  - The thin side-hair strands are left out. In a 217px JPEG they are
    barely apart from the backdrop and read as noise.
  - OpenCV was used once to make the asset; it is not a dependency.
  - The garland: pennants first. Their mid blue vanished against the sky,
    so they went navy with white edges. Then Fwoxie asked for food instead.
    Onigiri, carrots, dango and steamed buns now hang from the string on
    threads of different lengths, each swayed a little. Fwoxie will supply a
    proper chibi later; it drops in at `src/assets/scenes/oguri.png`.
  - The gold star is gone. It came from her outfit's chest star, but alone
    in the sky it read as a random sticker. The clouds now spread across
    the sky, smaller and lower, so they sit under the hanging food rather
    than behind it. The white onigiri and buns get a firm beige edge.
  - The plush stands on the turf with a shadow and an onigiri balanced on
    her head. A food pile sits at her feet: a rice bowl in her blue,
    stacked onigiri, carrots and dango.
- **Oguri scene** (`scenes.ts`): her blue sky with clouds, a garland of
  pennants in her blue, white and gold, her gold star glowing, and a white
  rail on mown turf. A stack of onigiri stands for her appetite. It
  replaces the starfield backdrop, which only showed as specks.
- **No chibi shipped**: no Oguri chibi with a clear free-use licence turned
  up. Cygames' fan-work guidelines govern what fans may make; they do not
  license other people's art. So a scene takes an optional picture from
  `src/assets/scenes/<scene>.png`, which a club adds only with permission.
  `withScene` is async to load it, and it is cached.

---

## 2026-10-26 — /club fancount is a form; Firework, Confetti, Finish Line themes

Asked for: "just do a form if you do fancount", and more designs.

- **`/club fancount`** opens a form: the quota (pre-filled exactly, e.g.
  "31M") and the period select. The old `amount` and `period` options are
  gone. A bare number still means millions (`parseClubFanAmount`), as the
  command always read it. An odd quota is pre-filled in M, so saving the
  form unchanged keeps it. Empty clears the quota. Saving refreshes the club
  directory, which shows the quota.
- **Scenes** (`scenes.ts`, `PaletteStyle.scene`): the first try drew
  fireworks and confetti as backdrop patterns. Fwoxie: "ew". The backdrop
  only shows in the 16px gaps around the cards, so a picture there reads
  as noise. A palette with a scene now renders the report on a transparent
  background (`drawFrame` skips it). `withScene` then places it on a larger
  canvas with a 170 to 190px band above the cards and 30px margins, and
  paints the scene there.
  - **fireworks:** a night-sky gradient, with stars. It has three kinds of
    burst: small distant ones, older ones that fade and droop, and big
    fresh ones. Each spark trail thins and droops under gravity, drawn with
    additive light. Rockets still climb, and a two-row city skyline sits
    where the cards begin.
  - **confetti:** a warm wash with out-of-focus lights and two twisting
    streamers. The pieces are strips, sequins, triangles and curls. Each
    narrows with its tilt and shows a darker back, near pieces cast a soft
    shadow, and they thin out down the margins.
  - Both come from fixed seeds, so the same report always looks the same.
- **`checker`** backdrop style (`cards.ts`): a chequered flag.
- **Themes**: Firework (dark navy, orange accent, fireworks scene),
  Confetti (light cream, magenta accent, confetti scene) and Finish Line
  (charcoal, square and outlined, racing blue, `checker`). All pass
  `scripts/palettes.ts`. 16 theme choices of Discord's 25.

---

## 2026-10-26 — Oguri theme; report layout ticks; quota moves to /club fancount

Asked for: a palette from Oguri Cap's two main colours (from the
Umamusume wiki), and a tick for tall/wide next to the palette choice, with
both allowed and at least one required.

- **Oguri palette** (`theme.ts`): umamusu.wiki lists her image colours as
  `#3A7AD2` (blue) and `#ECE7E7` (off-white). Light palette: off-white
  cards on a blue frame with off-white stars. The accent is a darker blue
  (`#2a63b5`), because `#3A7AD2` itself is under 4.5:1 on the cards. The
  target is gold (her star), and behind is red (her neckerchief). All
  colours pass `scripts/palettes.ts`.
- **Layouts** (`TrackedCircle.reportLayouts`, default `["tall"]`, additive
  migration `20261026150000_add_report_layouts`): `buildCircleReport`
  renders one image per ticked layout, tall first. Tall keeps its old file
  name. `CircleReport.image` became `images`, and every sender attaches
  all of them.
- **Forms**: Discord allows 5 fields per form, and `/club reports` already
  used all five. A separate `/club look` form went in first. Fwoxie then
  asked to spread the fields across the existing commands instead:
  - `/club reports` (tracked clubs only) now holds report time, time zone,
    theme, and a checkbox group for the layouts (required, 1 to 2 ticks).
    A new theme or layout is answered with a preview.
  - The quota and its period are set only with `/club fancount`. Leaving
    out the period now keeps the current one; before, it reset to month.
    Its reply carries the rank cutoff line that the form used to show.
  - Untracked clubs have no report, so `/club reports` points them to
    `/club fancount`. The form-only helpers (`quotaInputValue`, the quota
    fields) are gone.
- **Fix**: the behind card's key said "cream <1 day", left over from before
  `warn` became yellow. It now says "yellow" on dark palettes and "amber"
  on light ones.

---

## 2026-10-26 — Timer rewards: weekly top 3 role, milestones, live and final boards

Asked for: "collect id when people click the start autorun thing" so top
runners can get roles and there is a leaderboard. The timer already stored
who pressed Start and every completed run; what was missing was rewards.

- **Weeks** run Monday 00:00 to Sunday 24:00 in the timer's day time zone
  (JST, `TIMER_STREAK_TIMEZONE`), the same day keys as streaks. A run counts
  in the week its 50 minutes ended in.
- **Weekly top 3** (`rewards.ts`, `runWeeklyAwards`): 15 minutes into a new
  week the timer loop (checked once a minute) claims the old week in
  `TimerSettings.lastAwardedWeek`, so it is awarded once even across
  restarts, then takes the role off last week's holders (from
  `TimerWeeklyAward`, so only people the bot gave it to) and gives it to the
  new top 3. Ties go to whoever reached their count first. The final board
  posts in the chosen channel, pinging the winners. A new settings row starts
  at last week, so turning it on mid-week does not award an earlier week.
- **Milestones** (`TimerMilestoneRole`): kept for good; given when a run
  makes the total exactly the milestone (runs rise by one, so each is met
  once) and mentioned in the expiry ping without pinging the role; given to
  everyone already past it when added.
- **Commands**: `/timer rewards [top_role] [channel] [off]`, `/timer
  milestone add|remove`, Club Managers only. Roles the bot cannot give
  (above its own, integration roles, @everyone) are refused up front.
- **Leaderboards**: this week (live, the default for the command and panel
  button), last week (final), last 30 days, all time; the dashboard's
  training page uses the same four. The image is redrawn in the report's
  card style: a podium for the top 3 with a line on the role, then bars.
  Header totals cover everyone, not only the rows shown.
- Shared drawing pieces moved from `renderFanReport.ts` to
  `src/lib/image/cards.ts`.

Migration `20261026120000_add_timer_rewards` (three new tables). The
streak leaderboard is deferred.

---

## 2026-10-26 — Hot streaks replace "Closest to the line"

GimmeKiss (2026-10-25): "Closest to the line" listed people 50M ahead as
"close" (it filled the card with whoever came next), and it read as a
shame list for people meeting the requirement. Replaced with **Hot
streaks**: finished days in a row, ending on the last finished day, on
which a member earned at least the daily rate (`quotaPerDay`) while in the
circle (`MemberProgress.streak`). Anyone can have one, behind or not, and
it rewards consistency rather than size. Longest first, then by total; a
short bar against the longest. This month only; no streak without a quota.

Wide layout: the card takes the old card's place (under the shorter of the
table and the behind card, or beside the table when many are behind),
filling its height. Tall layout: the five longest close the report, when
anyone has one.

---

## 2026-10-25 — Rank band; top 3 of the day; lists stretch to fill

- **Rank band** (both layouts): where the club's monthly points sit between
  the cutoffs around its monthly rank. #194 is in the A+ band (#101–500): a
  bar from #500 to #100 with the club marked, "To #100 (S) +579M" and
  "Over #500 (A+) +1.40B". The club's `monthly_point` is now stored on sync
  (`monthlyPoints`, new column), and `refreshCutoff` keeps the points of the
  circle exactly on each cutoff place (`CutoffSeries.points`), which it
  already fetched, so the band costs no extra uma.moe requests.
  `rankBand()` works out the band; the top band has no place above and past
  #3000 there is none below. Both figures come from uma.moe's points, so they
  compare like with like; the edges are up to six hours old (the cutoff
  refresh), the club's own up to an hour.
- **Top 3 of the day** replaces the open-ended best-gains list in the wide
  sidebar, titled "Top 3 · Day 23" and numbered, so it reads as the day's
  best rather than a second copy of the table's leaders.
- **Flex**: table rows, behind entries and closest-to-the-line rows grow to
  fill spare card height, by at most 1.35× (1.25× for behind entries), and
  the sidebar's summary and top-3 rows likewise. A small club still leaves
  some space rather than a few huge rows.

---

## 2026-10-25 — Brighter "close" names; wide layout stress-tested

viinus (2026-10-24): the names "on the edge" (behind by under a day) were
hard to tell from normal names except on Graphite. Every palette's `warn`
was a pale cream (HSV saturation about 0.3), close to white text. It is now
a saturated yellow on dark palettes and a deep amber on light ones.
`scripts/palettes.ts` now also fails a palette whose `warn` is paler than
saturation 0.6 or within 25 degrees of hue of `behind`; that caught Clear,
whose behind is now vermillion (still Okabe-Ito, still colour-blind safe).

Wide layout, rendered across: 5 members; 30 with nobody behind (Paper);
13, 24 and 30 behind; Last 24h with the freeze note and long names; no
data. Found and fixed:

- **All behind**: the table was empty and 30 entries stacked in the right
  column (1600px tall). The behind card now spans the middle and right in
  three columns.
- **Many behind** (24): the table and the closest to the line now sit side
  by side on top, with the behind card in three columns under both. The
  layout picks whichever arrangement is shortest.
- **Capital labels** (Paper, Classic, Turf, Neon): "DAY 23" ran into
  "TARGET/DAY"; columns are spaced wider.
- **Long club names** shrink (to 70%) before they are cut short.
- **No data**: the behind card said "Everyone is on pace"; it now says there
  is no data yet.

Not fixed: a small club (about 10 members or fewer) leaves the wide
layout's cards mostly empty, because the sidebar sets a minimum height.
The tall layout suits them better.

---

## 2026-10-24 — Header and notes cut down

Feedback: turning the pink lines white did not fix them ("scattering pink
to scattering white"), and the notes at the bottom left were useless.

The problem was repetition: the report line under the club name
("biweekly report / second half · days 15–31 / day 23 of 31", wrapped over
three lines in the sidebar) said what the figures below already say. It is
gone; the identity is the name and "Oct 24, 2026 · 29 members", and
Expected's note reads "by day 23 of 31".

The notes are gone too. Headings carry the meaning ("Target/day",
"Days in"), and the behind card's key ("cream <1 day · red more") now fits
beside its title in both layouts. Only the freeze warning remains, when it
applies, so the tall layout has no footer card otherwise. In the wide
sidebar the freed space is one "Day 23" section: club gain, per member, how
many hit the daily quota, then the best gains filling the rest.

---

## 2026-10-24 — Many behind; less pink text

- **More than five behind** (`FULL_BEHIND`): entries go compact, two lines
  of 50px (name and shortfall; a bar with days behind and the daily need),
  in two columns in the tall layout. Fifteen behind is now 8 rows, not 15
  full entries.
- **Wide, many behind**: when the behind card is taller than the table,
  "Closest to the line" moves under the table instead, so both columns
  reach the bottom.
- **Text colour**: placement no longer tints names (the left bar carries
  it), and the report line under the club name is plain text, not the
  accent. A coloured name now only ever means behind; the accent stays on
  bars and structure.

---

## 2026-10-24 — Behind made clearer; wide layout rebuilt as three panels

Feedback: make "behind" clearer; the wide layout "looks really bad" (text
off, "October" should be "Oct", empty space at the end, the behind rows at
the bottom).

- **Behind entries** (both layouts) replace behind table rows: rank and
  name, the shortfall in fans ("−8.61M") and in days of quota ("2.8 days
  behind"), a bar of fans earned against expected by now, and "needs
  4.12M/day". Cream under one day short, red over; the card keys the
  colours where it fits, the wide sidebar notes otherwise.
- **Wide layout**: three panels stretched to the same height, so no frame
  shows below any of them. Sidebar: club, rank, a 2×2 of figures (quota,
  expected, next due, on pace), progress, the day's top gains filling the
  middle, notes at the foot. Middle: the on-pace table, one column
  (circles hold at most 30). Right: the behind card, then "Closest to the
  line", on-pace members by smallest cushion, filling the rest.
- Dates use short month names in both layouts.

---

## 2026-10-24 — Rank moves to /club admin; theme into the reports form; one channel field

Asked to "move rank to admin" so the theme fits in the `/club reports`
form, then to merge the report and alert channel fields so rank fits in the
`/club admin` form (both forms are at Discord's five-field limit).

- **`/club reports`** (club staff): quota, period, report time, time zone,
  report theme. Saving a new theme replies with the current report drawn in
  it (the submit defers first). The `theme:` command option is gone.
- **`/club admin`** (Club Managers): expected rank (with each rank's cutoff
  figures under it, as before), home channels, staff roles, report channel,
  staff pings. Untracked clubs: name, rank, staff roles. Club staff can no
  longer set their own expected rank.
- **One channel field.** An empty `alertChannelId` now means "the report
  channel" (`alertChannelOf`). The admin form sets the report channel; an
  alert channel that matched the old report channel is cleared so it keeps
  following, and a separately set one (`/fans circle config alert_channel:`
  or the dashboard) is kept.
- **Behaviour change:** a club with a report channel and no alert channel
  used to get no alerts. It now gets them in the report channel, unless its
  staff pings are set to Never.

---

## 2026-10-24 — Clubs pick their own report theme

New `reportTheme` column (text, null = default) and a `theme` choice on
`/club reports`: Default plus every palette (13 of Discord's 25). Picking
one saves it and replies with the club's current report drawn in it; with
no theme the command opens the form as before. It is an option, not a form
field, because the form is already at Discord's five-field limit. Stored as
text rather than an enum so a new palette needs no migration; an id that no
longer exists draws in the default (`paletteOf`). The scheduled report,
`/fans` checks and the dashboard image all use the club's theme. The
settings summary names it.

`THEME_CHOICES` sits above the command builder: a `const` declared below it
would throw at module load, which the type checker does not catch.

The slash command changed, so `npm run deploy-commands` is needed for the
option to appear.

---

## 2026-10-24 — Back to Plex Mono; palettes get styles; a wide layout

- **Font.** The report is back in IBM Plex Mono, the bot's own face (asked
  for "our old font"). `sansFont` is removed.
- **Styles, not just colours.** `Palette.style` (`PaletteStyle`): corner
  radius, card outline, glow, label style (plain or tracked capitals) and a
  backdrop pattern (gradient, solid, lanes, stars, grid). Twelve palettes:
  rose (default), classic (square, gold outline, capitals: the original
  terminal look), midnight (stars), jewel, plum, turf (was forest; mown-
  stripe racecourse), graphite, paper, akikawa, clear, and new neon
  (glowing magenta outlines on a cyan grid) and sakura (light, very round).
  All pass the contrast check.
- **Wide layout** (`renderFanReport(..., layout: 'wide')`), 1700px, after
  the ChronoGenesis landscape page: header as a left sidebar with the notes
  at its foot, members down two table columns (first half left, rest
  right; on pace first), behind members in their own card. Reports still
  post the tall layout; nothing selects wide yet. Discord shrinks a 1700px
  image to fit the chat, so it needs a tap to read, more than the tall one.
- Header figures are stacked (label, value, note) so they fit in Mono.
  Long dates and member counts wrap rather than truncate.

---

## 2026-10-24 — Fan report redrawn as cards; Rose palette is the default

Asked to rewrite the report's data for readability in the style of the
ChronoGenesis club page (dark cards on a pink frame), keeping this report's
header placement, with a place for the club's rank badge and its image.

- **Layout.** 900px wide, rounded cards on a gradient frame: header, on
  pace, behind, footer. The header keeps name top-left and rank top-right,
  adds the club image (`assets/clubs`, via `loadClubIcon`) left of the name
  and the expected-rank badge (`assets/ranks`) in the top-right corner.
  Either slot shows an empty circle when there is no picture.
- **Figures.** Compact, two decimals ("107.93M", "+7.08M") in IBM Plex Sans
  JP, whose digits are tabular (checked: 12.60px each at 20px, both
  weights). Targets round up (`shortFans(..., true)`), so the figure shown
  is never a few fans short. Column headings are plain case.
- **Expected** left the table: it is the same for everyone present all
  period, so it is one header figure ("Expected now", the most common
  value). A new **Days** column (`dataDays`) shows who joined late and so
  owes less. The header's other figures: Quota (per day and as set) and
  "Next check" or "Due by month end".
- **Behind** members get their own card. Names are cream (`warn`) when less
  than one day of quota short, red when more, as on the reference page.
- **Palettes** gain `frame`, `frameEnd` and `warn`. New `rose` palette
  (default, `DEFAULT_PALETTE`); the other nine keep their cards and get
  frames. All pass the contrast check.
- The renderer now imports `canvasUtils`, which pulls in the Prisma module,
  so `scripts/palettes.ts` needs `DATABASE_URL` set (no connection is made).

Not done: a wide two-column layout like the reference's landscape version.

---

## 2026-10-24 — Every-3-days staff pings

Asked for "day/3d/wk/none". `AlertFrequency` gains `EVERY_3_DAYS` (its own
migration, `ALTER TYPE ... ADD VALUE`, in case the first one is already
applied). `isAlertDue` is now one rule for all three: due once 1, 3 or 7
days, less 12 hours of slack, have passed since the last ping. That changes
DAILY slightly: it used to ping with every scheduled report, and now skips
one that comes within 12 hours of a ping, such as a `/fans all` earlier the
same day. Reports are a day apart, so otherwise nothing changes.

---

## 2026-10-24 — Alerts ping staff roles on a cadence; Behind column dropped; nine palettes

The club's answers to the earlier entry: keep Daily target over Behind, and
"instead of normal alert, ping all officer roles every given time frame
(day/week/none)".

**Alerts.** The alert no longer tags trainers. It lists who is behind by
name (top ten, then "…and N more") and pings the club's staff roles:
`staffRoleIds`, or else the Trainer and Assistant roles matched by name
(`staffRolesOf`, read from `client.guilds.cache`). "Officer roles" was read
as the club's own staff roles, not the server-wide Club Manager roles
(`OFFICER_ROLE_IDS`), because each alert is about one club. New columns:
`alertFrequency` (DAILY default, WEEKLY, NONE) and `lastAlertAt`, set by
Club Managers in `/club admin` (the `/club reports` form is at Discord's
five-field limit). `isAlertDue`: DAILY every scheduled report; WEEKLY once a
week has passed since the last ping, less 12 hours so minutes of drift do
not push it a day; NONE never. A week with nobody behind sends nothing and
leaves `lastAlertAt` alone, so the next behind day pings at once. `/fans all`
posts the alert whenever the club has not chosen NONE; `/fans club` and the
no-channel path of `/fans all` ping nobody, since staff ran them.

Caveat: Discord only notifies a role mention if the role is mentionable or
the bot has "Mention @everyone, @here, and All Roles". Not checked on the
live server.

**Report.** The Behind column is gone from the image and the dashboard.
Daily target turns the behind colour, and bolder, for anyone behind, so the
column's information stays on the row. Rank slips use `muted` rather than
the behind colour, which means only "behind". The image is 1200px wide; the
subtitle wraps to two lines when it does not fit (the biweekly note was cut
off at the image edge, also at 1600px). The footer no longer repeats the
window label, which ran into the total.

**Palettes.** Nine, each on a different background: classic (warm black),
midnight (navy), jewel (viinus's colours on indigo), plum, forest, graphite
(Discord's grey), paper (light, cream), akikawa (light, peach, avatar hues)
and clear (Okabe-Ito, colour-blind safe). Each palette also has a header
`panel` and a row `stripe` (zebra rows) to help follow a row across.
`scripts/palettes.ts` checks every text colour against all three of `bg`,
`panel` and `stripe`; all pass. Known weak spot: in clear, the behind orange
and target yellow are close on behind rows. Nothing selects a palette per
club yet.

---

## 2026-10-24 — Need/day fixed at the reset; alerts every day; report trimmed; palettes

**Need/day asked for less than pace (MONTH).** Reported from First on
2026-10-21: Brandee, 619 fans behind, was told to earn 7,303,814 a day, below
the 7,967,741 pace. `daysRemaining` was always $D - e + 1$, "today
included". That was right for the reference bot, which posted mid-day. Since
reports moved to the 00:00 JST reset (2026-10-17), day $e$ is finished when
the report posts. It was counted twice: once as owed in Expected, and once as
a day still to play. Now $r = D - \text{finishedDay}$: a mid-day report still
gets $D - e + 1$, a reset report gets $D - e$. Brandee's figure becomes
7,967,797 (pace plus 619 / 11). The reference replay now passes
`currentDay: 14` explicitly, since its day 14 was in progress; all 24 rows
still match. Checkpoint periods already worked this way.

**Alerts post daily in every period.** Cosmos, 2026-10-24: a biweekly report
on day 23 showed Fuzzlekins 12.4M behind, with no alert. Scheduled alerts in
checkpoint periods waited for a checkpoint to close. That rule dates from
when Expected only rose at checkpoints; since 2026-10-12 it grows daily, so
the report flagged people for days without an alert. The gate is gone; every
period alerts like MONTH. Alert lines now say what the daily figure aims at
("needs X a day until month end" / "until the day 31 check").

**Report trimmed (GimmeKiss's feedback, 2026-10-23).** Removed the 7-day
trend and Projected from the image, and Projected from the dashboard and
`/fans me`. "Need/day" is now "Daily target" everywhere, because it was read
as an extra on top of pace; it is the whole daily amount. The image is
1280px wide instead of 1600, so text is larger on phones. Behind and Expected
stay until the club answers (see `COMMUNICATIONS_LOG.md`).

**Palettes.** `theme.ts` gains `Palette` and `PALETTES` (classic, jewel, navy,
akikawa, clear). Each key carries one meaning (accent, target, good, behind,
place). Only the fan report takes a palette for now; nothing selects one per
club yet. `scripts/palettes.ts` renders the report in each palette and
checks WCAG contrast (4.5:1 for figures, 3:1 for `faint`). Classic's `faint`
failed at 2.91:1, which is why Expected was hard to read on phones; it is now
`#6e6a63` (3.66:1), in the images and the dashboard CSS.

---

## 2026-10-17 — Report and alert channels are typed, so threads work

Reported by the user with a screenshot: in `/club admin`, pasting a
thread's ID into the Report channel picker found nothing. Discord's
channel picker does not list threads, and reports often go to one. Both
fields are now text inputs, pre-filled with the current ID. They accept a
bare ID, a `<#id>` mention, or a channel, thread or message link (for a
message link, the channel part is used). On submit, the ID must resolve to
a channel or thread in this server that the bot can see and send to;
otherwise the field is named and nothing is saved. Empty still means no
report or no alerts. Home channels stay a picker, since they are
channels, not threads.

---

## 2026-10-17 — Rules and goals as a Markdown or text file

At the user's request, clubs can upload their rules and goals as a file in
`/club profile`, so they are not held to the form's 1000-character Rules
field. Accepted: `.md`, `.markdown` and `.txt`, all treated as Markdown.
The file must be valid UTF-8 text, up to 64 KB, and not empty; a leading
byte-order mark is dropped. Any other file type is refused, and so is a
file that fails these checks; the stored rules are kept.

The profile form was already at Discord's five-field limit for a Club
Manager with a banner. So the Banner field became **"Banner and rules
file"** (up to two files: an image is the banner, a .md/.txt is the
rules). The "Remove banner" checkbox became a **Remove** list (banner
and/or rules file), shown only when there is something to remove.

**Where it shows.** The rules file never goes on the card. The card says
"Rules and goals: in the messages below this card", and the file follows
in messages of its own (`club:<id>:rules:<n>` in the directory layout).
Those messages are plain text, not embeds, so all of the file's Markdown
renders. The first message starts with a `## <Club>: rules and goals`
heading. A long file becomes several messages of up to 2000 characters
(Discord's limit), split only between lines; a line is broken only if it
alone is over 2000. Mentions in the rules never ping (`NO_PINGS`). The
user first asked for long rules to be cut and then clarified that they
meant split into more messages; an attach-the-file version and a cut
version were both replaced. The `/club profile` reply sends the card, then
the rules messages (ephemeral). Changing how many messages a file needs
changes the directory layout, so the directory is reposted.

Stored as text: `TrackedCircle.rulesFile`, `rulesFileName` (migration
`20261017160000_add_club_rules_file`).

---

## 2026-10-17 — Default report time is the daily reset; reset reports show Day N

At the user's request, the default report time is now **00:00 JST**, the
game's daily reset (confirmed by the user as midnight JST, which matches the
bot's day bucketing). It was FAN_SYNC_HOUR_UTC, 13:00 UTC, which is 22:00
JST and mid-way through a game day. FAN_SYNC_HOUR_UTC now only times the
daily upkeep sync.

A report that posts at the reset shows **"Day N"**: the game day that just
ended, complete. That covers default clubs, and any club whose chosen time
is 00:00 JST in whatever zone (`isAtGameReset`). Reports at any other time
keep "Last 24h". Every "Day N" column now shows the last *finished* day
(`CircleProgress.finishedDay`, `MemberProgress.finishedDayGain`) rather
than the day still in progress. This also fixes the half-finished "Day N"
seen in reports posted mid-day.

On the 2nd JST, the day that just ended was the old month's last
(game day 1 is the 2nd). A reset report then shows **that month's final
standings**, not the new month's nearly empty first day. With no current
day, every checkpoint up to month end is judged, so the month-end alert
goes out with it.

On deploy, default clubs move from 13:00 UTC to 15:00 UTC. A club that got
its 13:00 UTC report earlier that day also gets the 15:00 UTC one, because
that is a new JST day.

Caveat (unverified): uma.moe refreshes most circles hourly. A report at
00:00 JST may be missing up to the final hour of the day it reports. If
that shows up, a default of 01:00 JST would avoid it, at the cost of a
column that is no longer exactly the reset.

---

## 2026-10-17 — Reports show fans earned in the last 24 hours

Now that each club picks its report time, the report's "Day N" column (fans
on the latest game day) is replaced by **"Last 24h"**: fans earned in the 24
hours before the report. Game-day buckets meant a report posted mid-day
showed a half-finished day. Requested by the user, who scoped it to that one
column. Total, Expected, Behind and the 7-day trend stay on game days.

**Why new storage.** `FanSnapshot` holds one total per member per game day
and is overwritten on every sync, so the bot had no record of what anyone
had 24 hours earlier. New table `FanReading` (migration
`20261017140000_add_fan_reading`): each sync of the current month records
every member's lifetime total with its time, pruned after two days. Syncs
run hourly, plus one just before each report.

**The figure** (`src/lib/fans/readings.ts`): the newest batch of readings,
minus the batch taken closest to 24 hours earlier. That batch must be
within 90 minutes of the 24-hour mark; otherwise there is no figure. A
total that went down counts as 0. Someone with no reading a day earlier
(for example a new member) shows "—". Totals are lifetime counts, so
windows across the month change work.

**Month-end freeze.** In the game, fans earned on the 1st from 17:00 to
24:00 JST (08:00–15:00 UTC) do not count. At the user's choice, a window
that overlaps that stretch is shown as is. The column header becomes
"Last 24h*" and the footer explains why.

**Rollout.** For the first ~24 hours after deploy there are no readings
from a day earlier, so the column stays "Day N" with the old figures. The
scheduled report, `/fans report` and the dashboard's report image all use
it; the dashboard image does only for the current month. The dashboard's
HTML table still shows the latest game day.

Tests: `scripts/test-report-time.ts` gains 14 checks covering freeze
overlap at both edges, choosing the closest batch, clamping, members with
no earlier reading, and pruning.

---

## 2026-10-17 — Each club sets its report time; club forms split by who edits them

Every club's daily report used to post at one time for all clubs:
FAN_SYNC_HOUR_UTC, 13:00 UTC by default. A club's staff (or a Club Manager)
now set their own report time and time zone.

**Club forms.** `/club edit` is gone. A club's settings are now three forms,
split by who may change them, within Discord's five-field limit. The user
chose this layout and the name `admin`.

| Form | Who | Fields |
| --- | --- | --- |
| `/club reports` | the club's staff and Club Managers | expected rank, quota, quota period; for a tracked club, report time and time zone |
| `/club profile` | the club's staff; Club Managers also set the tier | bio, rules, banner, tier (unchanged) |
| `/club admin` | Club Managers only | name (untracked club) or home channels (tracked), staff roles; for a tracked club, report and alert channels |

Everything that decides *who* counts as staff, and *where* things post,
is now Club Manager only, in one place. `/club member` was already Club
Manager only. Staff roles matched by name ("Cosmos Trainer") still count
when a club has no stored list. Whoever can assign server roles controls
those; dropping that fallback is an open question for the user.

**Report time** ("21:00", "9pm"; empty means the server default). The time
zone comes from 23 common zones. Japan time is listed first and is the
default, since the game runs on it. The others cover staff local time and
follow daylight saving: "US Eastern" is New York's clock, not a fixed
UTC-5. Replies give the next report as a Discord timestamp, so each reader
sees it in their own local time. `/fans circle config` still sets the
report and alert channels too.

Commands register at startup, so `/club edit` disappears on deploy.

**Scheduler.** The daily job keeps the sync, benchmark and cutoff upkeep at
FAN_SYNC_HOUR_UTC but no longer posts. `postDueReports` runs on the
existing 5-minute check. It posts each active club that has a report
channel once per local day, at or after its time, so a report can be up to
5 minutes late. A club synced in the last 10 minutes is not fetched again;
otherwise it is synced first, and a failed sync still posts the last data.
`TrackedCircle.lastReportAt` is written before the work, so a crash or
restart cannot post twice.

**Migration** `20261017120000_add_club_report_time` adds `reportMinute`,
`reportTimeZone` and `lastReportAt`. It seeds `lastReportAt` from the old
daily job's last run, so a deploy later the same day does not post every
report a second time.

**Known edge.** The behind-quota alert still posts only on the game day
after a checkpoint closes. Each local day has exactly one report, so each
game day normally gets one. Changing the time, or a daylight-saving shift
for a time within an hour of Japan's midnight, can move a report across
that boundary, so a checkpoint's alert could double or be skipped once.
This was accepted rather than adding per-checkpoint alert tracking.

Tests: `scripts/test-report-time.ts` (39 checks: parsing; Japan and New
York times, including New York leaving daylight saving on 2026-11-01; the
scheduler posting three clubs at three times over two days, never posting a
club with no channel or a paused one). `scripts/test-commands.ts` covers
both new forms: their fields for tracked and untracked clubs, pre-filled
values, staff refused from `/club admin`, and the report time round trip.

---

## 2026-10-12 — Club avatars

The 14 club pictures uploaded to `bleh bleh bleh/` are now in
`src/assets/clubs/`, resized from about 400–500 px to 256×256 (roughly
75 KB each instead of about 200 KB). Discord shows thumbnails at about
80 px, and `/club view` draws the icon at 88 px, so 256 px leaves room for
high-DPI screens.

`src/lib/clubAvatar.ts` matches a club to a file when exactly one word of
its name is a file name: "Cosmos" and "Team Cosmos" get `cosmos.png`,
"Checkrose" gets nothing, and a name matching two files gets neither. As
decided, the files are fixed in the repo rather than uploaded per club. A
new or renamed club needs a file in that folder.

The avatar is used in two places:

- Directory cards: it is the card's thumbnail. The message fingerprint
  includes files, so the first refresh after deploy re-edits every card
  once.
- `/club view`: `loadClubIcon` used to look for `assets/clubs/<club id>.png`.
  It now uses the name match, so the avatar replaces the rank badge there.

Per-club colours are still parked.

---

## 2026-10-12 — Biweekly is two halves: days 1-14 and 15 to month end

Biweekly quotas used to run in 14-day blocks: 1-14, 15-28, then a stub
from 29 to month end, with checkpoints at 14, 28 and month end. The club's
rule is two halves, days 1-14 and day 15 to month end, so checkpoints are
now only at the end of day 14 and at month end. Day 28 no longer triggers
the alert.

The second half owes quota × its length / 14. For a 31-day month that is
17/14 of a quota, at the same per-day rate as the first half (decided
2026-10-12). The rate was already quota / 14 per day, so Expected is
unchanged. Only the windows, checkpoints, need/day target and labels
("First half · days 1–14", "Second half · days 15–31") moved. Weekly is
unchanged: its 29-to-month-end stub stays.

Carry-over, also decided 2026-10-12: totals and Expected stay
month-to-date, so a shortfall carries into the next period, and so does a
surplus. Cancelling the surplus at each checkpoint was considered and
deferred, because there was no clear way to show it on the report.

---

## 2026-10-12 — Checkpoint quotas scale daily, like MONTH

This supersedes the "nothing due until a checkpoint" rule from 2026-10-04.
A biweekly Cosmos report on day 11 showed Expected 0 for all 30 members
and nobody behind, because the first check is day 14. That rule is
replaced: in daily, weekly and biweekly periods Expected now grows by
quota / period-length every day, the same way MONTH grows by
quota / days-in-month. A 47.5M biweekly quota on day 11 expects 33.9M
(10/14 of the quota through day 10).

The difference from MONTH: only finished days are judged. Both Expected
and the fans compared against it stop at the last finished day
(`judgedDay`), so a partly played day never flags anyone. Checkpoints
still set need/day (aimed at the next one), the "next check" header line,
and the scheduled alert, which still posts only on the day after a
checkpoint closes. On that day, Behind equals the checkpoint's shortfall.

`/fans me` now uses the MONTH wording ("Expected by now", "On pace (X
ahead)", "Behind by X") for every period.

---

## 2026-10-12 — Missed checkpoints stay flagged

Reported in Discord: the "behind" flags were missing on weekly and daily
quotas. They were. In checkpoint periods, `computeCircleProgress` compared
what was due at the last checkpoint with the month-to-date total. That total
includes fans earned *after* the checkpoint, so the next period's fans paid
off the missed one. With a 14M weekly quota, a trainer earning 1M/day was
shown 6M behind on day 8 (the real miss was 7M), 3M on day 11, and on pace
on day 14. In general, a trainer at a fraction $p$ of quota pace lost the
flag on day $7/p$: day 9 at 80%, day 12 at 60%. Daily quotas had a smaller
version of the same bug: today's fans counted against yesterday's check.

`behind` now uses the fans earned by the checkpoint day
(`cumulativeAt(g, checkpointDay)`), so a miss stands until the next
checkpoint. `total`, `target` and need/day are unchanged, and need/day still
carries the debt forward to the next check. MONTH is unaffected, because its
checkpoint is today.

Three tests in `scripts/test-metrics.ts` had encoded the bug (6M, 5M and 0
behind). They now expect 7M, 7M and 2M. Regression checks were added for
week-1 misses on day 14 and for daily quotas at 95% pace.

---

## 2026-10-05 — A cutoff per expected rank; B removed

Each expected rank now has its own cutoff, as the club set them: S+ is top
30, S top 100, A+ top 500, A top 1000, B+ top 3000 (`CUTOFF_BY_RANK` in
`src/lib/fans/cutoff.ts`). Each rank's option in `/club edit` shows its own
cutoff's figures, and saving shows the chosen rank's. Casual has none.

The band is 10% either side but at most 50 places ("don't make radius too
big"): 27 to 33, 90 to 110, 950 to 1050, 2950 to 3050; A+'s is 475 to 525,
as the club chose (`CUTOFF_RADIUS`). At most
11 places are sampled per band, so all five cutoffs together take about 60
uma.moe requests. A cutoff that fails (the ranking may not reach 3000 early
in a month) keeps its last figures and does not stop the others; the
six-hour staleness is timed from the last attempt, so a failing cutoff does
not make every hourly sync refetch everything.

B is no longer a rank (`20261005100000_remove_club_rank_b`). Postgres cannot
drop an enum value, so the type is rebuilt; a club set to B becomes unset.
The pre-merge backup table's rank column becomes text first, keeping its
values. Checked on a database seeded with a B club and a B backup row, and
on an empty one. The B badge image is removed.

---

## 2026-10-05 — Club profiles, the club directory, and T1000 figures in /club edit

**Club profiles.** `/club profile` opens a second form (`/club edit` already
has Discord's limit of five fields). A club's staff (by `/club member` or by
staff role) and Club Managers edit its bio (1500 characters), rules (1000;
text, or a link shown as one) and banner (an image up to 8 MB, downloaded
from Discord's CDN at submit and stored, since upload URLs expire). Club
Managers also set its tier. The reply is the card as the directory will show
it.

**Tiers** are G1 [Competitive], G2 [Semi Competitive+], G3 [Semi-Competitive]
and Debut [Casual], with the blurbs and estimated ranks from the server's
existing directory post. A tier is set explicitly, not derived from the
expected rank: the ranges overlap (A is in G2 and G3). A club with no tier is
left out of the directory, so nothing appears until Club Managers set them.

**The directory.** `/club directory channel:` (Club Managers) posts, in
order: the tier explainer (four embeds), then per tier with clubs a "Current
G1 Clubs" heading and one card per club by name, then an index embed of jump
links. A card is the banner as an image-only embed (so it sits above, like the
existing banners) and an embed in the tier's colour with Trainers and
Assistants, Requirements (the quota, so it is never typed twice), expected
rank, rules and the bio as a quote. Staff are `/club member` entries plus
holders of the club's staff roles ("Assistant" roles' holders are Assistants);
without the Server Members intent the role itself is mentioned. Nothing pings.

It updates itself after any club change: `/club profile`, `/club edit`,
`/club fancount`, create, delete, staff changes. When the same messages still
fit, it edits in place, and only messages whose content changed (each is
fingerprinted, banners included), so one club's edit does not re-upload every
banner. A new layout (a club added, removed or moved between tiers) deletes
the old run and posts it again, since Discord cannot insert messages. Running
`/club directory` again rewrites every message, which also repairs any deleted
by hand; with no channel it refreshes where it is, with one it moves.
Refreshes queue per guild so two changes in a row cannot post over each
other.

Schema (one additive migration, `20261005090000_add_club_profiles_and_directory`):
`ClubTier` enum; `tier`, `bio`, `rules` on `TrackedCircle`; `ClubBanner`
(kept apart so ordinary club queries never load image bytes); `ClubDirectory`
(channel, layout, message IDs, fingerprints).

**T1000 figures.** A Discord form cannot change as it is filled in, so the
figures cannot appear only after a rank is picked. Instead every competitive
rank option (not Casual) carries them as its dropdown description: fans per
member per day over the last 7 completed game days, oldest first, crossing
into last month when needed. Saving a competitive rank repeats them with
dates in the confirmation. The figure pools a band 10% either side of the
cutoff (ranks 900 to 1100), sampling at most 21 evenly spaced places to keep
it to about 24 uma.moe requests: a day is all sampled circles' fans that day
over all their members in the circle all day, by the `monthGains` rules, with
days next to a skipped scrape left out. They are the circles in the band now,
not whichever were there each day. Worked out at start, hourly when over six
hours old, and in the daily run; kept in memory because a form must open
within 3 seconds. `src/lib/fans/cutoff.ts`; `bandRanks` takes any cutoff
(T100 gives 90 to 110, T500 450 to 550).

Tests: new `test-cutoff` (24 checks: per-day maths, joiners, leavers, skipped
scrapes, the band, page requests, pooling, the month crossing, staleness,
text) with uma.moe stubbed; `test-commands` to 175 (profile forms and saves,
banner upload and refusals, the card, the directory's posting, edit-only-what-
changed, reposting, moving, and the T1000 option lines).

---

## 2026-10-05 — Club staff can set the expected rank

A club's own Trainers and Assistants opening `/club edit` got the quota and
its period only; the expected rank was Club Managers' alone. The club wants
staff to set it too, so the staff form now has Expected rank above the
quota, pre-selected like the Club Manager form, and the submit saves it for
either form. Name, home channels and staff roles stay Club Managers' only.

---

## 2026-10-04 — Club staff roles matched by name

A Cosmos Assistant ran `/fans club` and was refused. Club staff were only the
people added with `/club member`, and nobody had been, although the server
already gives staff roles like "Cosmos Trainer" and "Cosmos Assistant". The
bot now reads the server's roles itself and matches them to clubs by name
(`src/lib/clubLinks.ts`). A role counts as a club's staff role when its name
contains the club's name and the word Trainer or Assistant. Anyone holding
one is that club's staff everywhere `/club member` staff are (`/fans club`,
the `/club edit` quota form, `/club fancount`). `/club member` entries still
count too.

Names are compared as words: lower-cased, accents and emoji dropped, split
on anything that is not a letter or digit, and the club's words run together
must equal a run of the role's words run together. So "Alt Lair" matches
"AltLair Assistant", but "Cosmos" does not match "CosmosX Trainer" or
"Cosmo Trainer", and a plain "Cosmos" member role is not a staff role.
"the", "club" and "circle" are optional in a club's name. When one club's
match sits inside a longer club's ("Cosmos" inside "Cosmos II Trainer") only
the longer club gets it.

`/club edit` has a Staff roles picker, pre-filled with the roles the bot
actually uses. A stored list replaces the name matches. Saving the matches
unchanged, or clearing the picker, stores nothing, so the club keeps
following its name (a role made later is picked up). `/club links` lists
every club's staff roles, marking which were matched by name.

Channels are left alone: the club deferred matching them by name, so home
channels are still set with `/club edit` and `/club links` does not list
them. A first version of this change matched them by name too; it was taken
out before merging.

Schema: `TrackedCircle.staffRoleIds String[]`, an additive migration
(`20261004150000_add_club_staff_roles`). Matching is done live from the
bot's role cache, not stored, since the session has no access to the server
or production database to read the IDs ahead of time.

`test-commands` now has 123 checks: the matching rules, a role holder
allowed and a plain member role or another club's role refused, the form's
pre-fill, a stored list replacing the matches, channels not matched by
name, and `/club links`.

---

## 2026-10-04 — Club form: expected rank, the real quota, headcount from uma.moe

After the merge a club carried two copies of one number: the old club "fan
count" and the fan-tracking quota. The edit form showed the empty fan count
while Primrose's quota was 90M, so it looked as if it had not loaded the
club's values. The form now edits the quota itself, pre-filled exactly (90M
shows as "90M", so saving unchanged keeps the same number), with the quota
periods `/fans` uses. Saving clears the old fan count so it never resurfaces;
it is only shown, and pre-filled, for a club that never had a quota.
`/club fancount` sets the quota too (in millions, as its option says;
monthly unless a period is given). Quotas typed in the form are taken
literally, like everywhere else.

Headcount is no longer typed in. For a tracked club it is uma.moe's current
members by the same rule the reports use, so it matches their member count;
for an untracked club it shows as a dash. The form field and `/club
headcount` are gone. The stored `headcount` column is left in place unused.

"Rank" is now "Expected rank" in the form, `/club create` and the directory,
so it is not confused with uma.moe's monthly rank.

A Casual rank sits below B (`ClubRank` gains `CASUAL`, an additive enum
migration). There is no badge artwork for it, so it uses the drawn badge, a
muted "C".

---

## 2026-10-04 — Clubs and tracked circles are one table

To the club, a club and its uma.moe circle are the same thing, but the bot
kept them apart: a `Club` row (rank, headcount, fan count, staff) and a
`TrackedCircle` row (uma.moe ID, quota, channels, fan history), joined only
by an optional link nobody had set. `/club edit` found nothing because the
only club record had been deleted, while the circles were all there.

They are now one row, kept under the `TrackedCircle` name to avoid renaming
every query. The club fields moved onto it, `circleId` became optional (a
club need not be tracked), and `ClubMember` points at it.

Migration `20261004130000_merge_clubs_into_circles`, approved explicitly by
the club because it moves live data, decides each club's row in order: the
circle already linked to it, else the one circle with the same name ignoring
case that no other club claimed, else a new row of its own (reusing the club
ID, `circleId` NULL, same guild as the existing circles). It copies rank,
headcount and fan count, moves staff (dropping a duplicate if two clubs land
on one row), and renames `Club` to `Club_backup_20261004` rather than
dropping it. Checked by hand on a scratch database seeded with a linked club,
a name-only match in different case, a club with no circle and staff on each,
and on an empty database. The startup "is it migrated" check now looks for
`TrackedCircle`, since `Club` no longer exists under that name.

Behaviour that follows:

- Every fan query spreads `TRACKED` (`circleId` not null), so clubs without a
  uma.moe circle never sync, report or appear in `/fans` or the dashboard;
  `syncCircle` refuses one outright.
- `/club create` takes an optional `circle_id` that starts tracking at once.
  `/fans circle add` (and the dashboard's add form) folds into an untracked
  club with the same uma.moe name instead of making a second club
  (`adoptUntrackedClub`, one transaction).
- `/fans club` staff checks read the row's own staff; the circle-to-club link
  and `/fans circle config club:` are gone.
- Home channels: `/club edit` on a tracked club sets the club's own channels,
  and `/fans club` and `/fans me` work in those and in any thread inside them,
  besides the report and alert channels and #staff-commands. Channel names
  are not matched: the Club Hall's names are too inconsistent to guess safely.
  A tracked club's name comes from uma.moe and is refreshed on sync, so the
  form offers the name only for untracked clubs (a modal holds five fields).
- `/club delete` removes the club's fan history and staff too.

---

## 2026-10-04 — /club edit form, /post, and shorter /fans commands

`/club edit club:` now opens a form pre-filled with the club's info instead of
taking name and rank as options. Club Managers get name, rank, headcount, fan
count and its period; the club's own staff get headcount and fan count only,
the same split `/club headcount` and `/club fancount` already had. The form's
custom ID carries the club and which form it is, and the submit checks
permission again, since it is a separate interaction. An empty fan count
clears it.

`/post` (Club Managers) opens a form to post as Akikawa: channel (a thread
works), Markdown message, optional file, and whether to pin it. Member and
role mentions work; @everyone and @here never ping.

Both forms use Discord's newer modal components (channel and string selects,
file upload, checkbox), supported since discord.js 14.27. Modal submits are
routed by custom-ID prefix in `index.ts`, like the timer panel's buttons, so a
form opened before a restart still submits.

`/fans check all|club|me` lost the `check` level and are now `/fans all`,
`/fans club` and `/fans me`. `/fans link` and `/fans unlink` are gone;
`/uma-id id:` links and `/uma-id remove:true` unlinks, with the same rules.

---

## 2026-10-04 — /uma-id

Members did not find `/fans link`, which is what `/fans check me`, `/fans
trainer` and alert tags rely on. `/uma-id id:` is a top-level shortcut for it;
with no ID it shows the current link. It is not called "register" or
"trainer", since Trainer is a club staff role here. Both commands share
`linkTrainer`, so the rules are identical (Club Managers link others; one
viewer ID per member). Messages that pointed at `/fans link` now point at
`/uma-id`.

---

## 2026-10-04 — club and me run in any circle channel; /club fancount takes ordinary amounts

`/fans check club` and `me` only ran in an actual thread (plus #staff-commands
for `club`). Primrose reports to #bot, a plain channel, so neither could run
there, and `me` was refused in #staff-commands. Both now run in any channel or
thread a circle reports or alerts to, and in #staff-commands. The channel
decides which circles are meant (all of them in #staff-commands); `me` shows
the caller's card for each of those they are currently in, and `club` takes
the named circle, the only one, or the one linked to the caller's club.

`/club fancount` accepted only "50M" written exactly so, while its own option
says "Amount in millions"; "50" or "50 m" were refused. `parseClubFanAmount`
now takes a bare number as millions, plus K/M/B in either case, spaces and
thousands separators.

---

## 2026-10-04 — /fans check all, club and me

The club asked for quota checks grouped by who runs them, rather than an
`all` flag that would be easy to fire by accident. `/fans check` is now a
group:

- `all` (Club Managers): syncs every active circle and posts each report and
  alert to its configured channels, or into the current channel as a public
  follow-up when it has none; the caller gets a private summary, and one
  circle failing does not stop the rest. Discord turns the first follow-up
  after a deferred reply into an edit of that reply, so the private reply is
  filled in before the first follow-up is sent.
- `club` (that club's Trainers and Assistants, and Club Managers): run in a circle's thread,
  syncs that circle and posts its report and alert there, publicly.
- `me` (everyone): run in a circle's thread, shows the caller's own progress
  privately. It replaces `/fans me`.

A thread belongs to the circle whose report or alert channel it is. "Trainer"
is the `/club` role, so a circle has to be linked to its club record first:
`/fans circle config club:` sets the link (`None` unlinks). Until a circle is
linked, only Club Managers can run `club` on it. The club's Assistants may run
it too (asked for after the first version allowed Trainers only).

`club` also runs in #staff-commands (`1427571157120450733`, overridable with
`STAFF_COMMANDS_CHANNEL_IDS`; empty means the default). There is no thread
to name the circle, so it is the one linked to the caller's own `/club`, or
the one given with the new `circle:` option, which Club Managers and staff on
several clubs need. Permission is checked against that circle the same way,
and the report posts in the staff channel.

---

## 2026-10-04 — Daily, weekly and biweekly quotas are checkpoints, not resets

The first version of quota periods measured each week or day on its own:
totals reset at every boundary and people were judged against a pro-rated
share every day. The club's actual rule is different. Totals are always
month-to-date, the requirement steps up by one quota at each period end (14M
weekly is 14M due by day 7, 28M by day 14; 2.5M daily is 2.5M by end of day
1, 5M by day 2), and nobody is reported until a checkpoint has passed.

`computeCircleProgress` keeps its MONTH path exactly as it was (the reference
rows still reproduce) and computes checkpoint periods separately: the last
checkpoint passed, the next one, what was due and what will be due, with the
day in progress never judged (`currentDay`, passed in for the current month).
The daily job's alert now posts only on the day after a checkpoint closes; a
manual `/fans check` always includes it. The dashboard and image show every
column in every period and a "next check end of day N · X due" line.

---

## 2026-10-04 — /fans me and /fans trainer find the circle themselves

In a server tracking several circles, `/fans me` refused to run without a
`circle` option, though the caller's trainer link already says who they are.
Both commands now look up the circles the trainer is currently in
(`circlesForTrainer`, using the same membership rule as the reports, so a
circle they left does not match). `/fans me` shows one card per circle;
`/fans trainer` uses the first by name. Naming a circle still works.

---

## 2026-10-04 — /fans check and /fans me

Asked for an on-demand quota check like another bot's `/force_check`, plus
a personal version. `/fans check` (Club Managers) syncs the circle from
uma.moe, then posts the report image and the behind-quota alert exactly as
the daily job does: to the configured channels with a private confirmation,
or into the current channel when none is set. If the sync fails or no key
is set, it reports from stored data and says so. To share that path, the
scheduler's `postReport` was split into `buildCircleReport` (render and
alert text) and the posting itself. The alert now gives the true number of
trainers behind rather than the number listed, which is capped at ten.

`/fans me` shows the caller's own window total, expectation, status, rank
among current members, need per day and projection, privately. A trainer who
has left is told they are not a current member.

A bare quota under 1,000 was briefly going to be refused as a probable
missing "M" (Primrose's quota is stored as 90). Dropped before shipping:
quotas are taken literally, and some circles deliberately use tiny quotas
for one-fan checks. No code path drops a typed suffix; Primrose was saved as
"90" and needs re-entering as 90M.

---

## 2026-10-04 — Leavers no longer count; fans count only while in the circle; biweekly quotas

People who had left a circle were still in its report. uma.moe keeps a leaver
in that month's member list with zeros from the day they left, and the bot
never deleted the rows it had already stored, so every leaver kept their
partial month in the table, the circle total and the circle target. A data
probe of 30 top circles' September payloads confirmed the shape (leavers
trailing zeros, joiners leading zeros, no mid-month gap shared by a whole
circle) and showed two things the spec does not: `daily_fans` has 32
entries, not 31, and a member can carry negative values in a circle they are
not really in. Negatives were already dropped at ingest.

`metrics.ts` now works out membership from the snapshots themselves.
`circleSnapshots` marks which indices the circle has at all, and
`isCurrentMember` drops anyone without a value at the latest one, before any
figure is computed. `monthGains` takes that mask and counts a day only when
the member had a snapshot at both ends of it, so a joiner counts from
joining, a returning member loses the gap and anything earned during it, and
a gap the whole circle shares still reads as a skipped scrape that catches
up. Quota days follow the same mask. The trainer report returns nothing for
a leaver, and the benchmark's club line uses current members only. For
members present all month nothing changes, so the 24 reference rows still
reproduce. Past months follow the same rule, so a September report no longer
lists people who left during September.

A BIWEEKLY quota period joins DAY, WEEK and MONTH: days 1-14, 15-28, then a
2-3 day stub whose goal scales, the same restart-on-the-1st rule as weeks.
The enum migration only adds a value. Windows are labelled by the weekly
weeks they cover, so the stub reads "Week 5 · days 29–31" in both modes.

---

## 2026-10-01 — Fans this month were lifetime totals; hourly sync and history backfill

Production showed fish@duck with 1,122,234,894 fans on game day 1, while
uma.moe's own page showed a monthly gain of +258,774. uma.moe's `daily_fans`
are lifetime counts, and the bot had treated them as counts that restart each
month. The API spec also says the game month starts on the 2nd JST, which is
why the first snapshot is a starting value with no gain of its own.
`monthGains` in `metrics.ts` now subtracts each member's starting snapshot,
and the member table, trainer report and the benchmark's club line all go
through it. It also records each member's first owing day explicitly, so a
trainer who earned nothing on their first days still counts as present.
Stored rows did not change, so no data migration was needed. Rewritten in
lifetime form, the reference fixture still reproduces all 24 rows exactly,
and a check uses the fish@duck numbers to assert +258,774.

`currentGameMonth` now rolls over on the 2nd JST like uma.moe, so on the 1st
the dashboard still shows the month that is ending, and report dates put game
day 1 on the 2nd.

uma.moe refreshes live figures hourly for most circles (every 5 minutes for
the top 100), so the scheduler now syncs every active circle and the
benchmark hourly and still posts reports once a day. Past months are
imported once per circle (`backfillOnce`), newest first, up to 12 months or
until uma.moe returns an empty month, without overwriting the circle's
current name or rank. The hourly job runs it for every circle, including ones
added before this change, and adding a circle starts it at once. Creating the
`backfill:<id>` JobRun marker acts as the lock, so concurrent callers cannot
double-import or throw. `scripts/test-backfill.ts` covers this against a
local stand-in for uma.moe.

---

## 2026-10-01 — Incident: restart loop after the master merge

After the merge into master, production restart-looped with "FATAL: Discord
login failed: Used disallowed intents" and the site returned 502. The merge
asked for MessageContent on the first connection attempt, and that toggle is
off in the developer portal. The intent fallback added in the same merge never
ran, because with @discordjs/ws 1.2.x a refused intent can surface as
`login()` rejecting, and startup treated every login rejection as fatal. The
earlier incident notes said login never rejects; I relied on that without
testing the refusal path.

`connect()` in `src/lib/startup.ts` now returns 'disallowed-intents' for
either signal (the 4014 close event or that rejection) and rethrows anything
else, and startup uses it for every attempt. Four new checks in
`test-startup` cover it, including the exact production rejection. I also ran
the built bot with `login()` stubbed to refuse MessageContent: it logged which
toggle to enable, fell back to Guilds + GuildMembers, and `/healthz` returned
200 with `messageContentIntent: false`.

---

## 2026-10-01 — Daily, weekly or monthly quotas

### Why

Requested: "allow daily/weekly (cuts off on the 1st too) or monthly". Decided
with the user: weeks are days 1-7, 8-14, ... of the game month; the short
final week's goal scales by its days; the quota is entered per period.

### What

- `TrackedCircle.quotaPeriod` (`DAY` | `WEEK` | `MONTH`, default `MONTH`).
  The amount field is `quota` in code but keeps its `monthlyQuota` column via
  `@map`, so the migration only adds the enum and column; no data moves.
- `computeCircleProgress` measures inside the current window; see the new
  section in `docs/quota-math.md`. `CircleProgress` gains `period`, `quota`,
  `windowStart`, `windowEnd`, `windowLabel`.
- `/fans circle add|config` take `period`; the dashboard forms get a "Per"
  selector. An omitted period keeps the current one on update.
- Reports say "weekly report", show the window ("week 2 · days 8–14") and
  flag a scaled short week. DAY mode hides avg/day, need/day, latest-day gain
  and projection, which would only repeat the day's total or its shortfall. Applied to the current
  report design; the visual redesign is held back separately.
- `parseQuota` also accepts thousands separators ("80,000,000", "1,500M").
  K/M/B suffixes already worked.

### Verified

37 new metric checks (window edges incl. February and short weeks, weekly and
daily pace, mid-week joiner, rank reset), 5 parser checks, 8 dashboard checks
(set, reject, keep period). MONTH reference rows unchanged. Weekly and daily
reports rendered through the real maths and inspected.

---

## 2026-10-01 — Fix: adding a circle failed with "Cannot convert undefined to a BigInt"

### Root cause

uma.moe's OpenAPI spec marks **no** property as required, but
`src/lib/umamoe/types.ts` typed optional fields as `T | null`, i.e. always
present. `syncCircle` guarded `previous_circle_id` and `next_month_start` with
`=== null`; when uma.moe omitted them, `undefined` passed the guard and
`BigInt(undefined)` threw. Adding a circle runs a sync immediately and rolls
back on failure, so the error surfaced on the dashboard's add-circle form.

Reproduced end to end: a local fake uma.moe returning a member without those
fields makes the old `syncCircle` fail with exactly that message against a real
Postgres; the fixed one writes the rows with `null`.

### Fix

- Every uma.moe field is now `?: T | null`, so the compiler flags any unsafe
  use. It found ~20, all in `ingest.ts`, `client.ts` and `/fans circle search`.
- `normalizeMember` (pure, tested) resolves one raw member: absent = `null`,
  no `viewer_id` = skipped, missing year/month = the requested month.
- A response with no `circle` object now fails with a readable message.
- `scripts/test-fans.ts` gains 10 checks for omitted fields.

Also carries the September date-bomb fix for `scripts/test-fans.ts` (see the
redesign entry), since CI on this branch is red without it from 2026-10-01.

---

## 2026-10-01 — Prefix `;role add` / `;role remove` (Dyno replacement)

**Why:** Dyno deprecated prefix commands, so `;role add <user> <role>` stopped working.
Officers still type it. Akikawa now handles it.

**Usage**
```
;role add <member> <role>
;role remove <member> <role>
```
- `<member>`: mention, ID, username, nickname, or the start of one. Quote it if it has spaces (`"Mara M"`).
- `<role>`: mention, ID, or full/partial role name. Everything after the member is the role.
- Matching order (case-insensitive): exact, then prefix, then substring (roles only).
  Several hits in the same tier is reported as ambiguous instead of guessing.
- Needs **Manage Roles**. Prefix comes from `COMMAND_PREFIX` (default `;`).

**Files**
- `src/prefix/index.ts` — `messageCreate` dispatcher, tokenizer (supports `"quoted args"`).
- `src/prefix/role.ts` — the command.
- `src/lib/resolvers.ts` — text -> member/role. Member names use the REST member-search
  endpoint, so the privileged GuildMembers intent is NOT needed.
- `src/lib/roleAssignment.ts` — club-role rules, moved out of `src/commands/role.ts` so
  `/role` and `;role` share them.

**Behaviour changes to `/role`**
- Now refuses roles at/above the caller's highest role (Discord's own rule; owner exempt),
  roles at/above the bot's highest role, managed roles, and @everyone. Before, anyone with
  Manage Roles could hand out any role below the bot.
- Role changes now carry an audit-log reason.

**Deployment requirements**
- Enable **Message Content Intent** in the developer portal (Bot -> Privileged Gateway
  Intents). Without it `;role` stays off. Since the merge into master the bot no
  longer fails to log in over it: startup steps down `INTENT_LADDER` in
  `src/index.ts` and logs which intent to enable; `/healthz` reports
  `messageContentIntent`.
- Dyno still answers `;` with its deprecation notice. Change or disable Dyno's prefix,
  or set `COMMAND_PREFIX` to something else.

**Verification**
- `tsc --noEmit` passes with zero errors once `prisma generate` has run.
  (`prisma generate` needs `DATABASE_URL` set, even a placeholder, because
  `prisma.config.ts` uses `env()`; the Dockerfile already sets one.)
- `ts-node src/index.ts` compiles and reaches Discord login with the env vars set.
- An earlier note here claimed `tsc` and `ts-node` were broken. That was wrong: both
  failures came from the test sandbox (no `DATABASE_URL`, a test file outside `src/`).

---

## 2026-09-19 — Incident: restart loop after enabling the GuildMembers intent

### What happened

Requesting the `GuildMembers` intent took the bot offline. It is a privileged
intent that must also be enabled in the Discord developer portal; it was not,
so Discord refused the gateway connection. Two follow-up fixes ("exit with a
clear message", then "fall back to base intents") both changed nothing,
because both keyed off `client.login()` rejecting — and it never does.

### Root cause

`discord.js/src/client/websocket/WebSocketManager.js`, lines 249–259: on an
unrecoverable close code (4014 DisallowedIntents among them) the manager sets
the shard to `Disconnected`, emits `shardDisconnect`, logs at debug level, and
**returns**. No throw, no rejection, no `ready`. The process sat un-ready
forever. The dashboard — and with it `/healthz` — was started inside the
`ClientReady` handler, so nothing ever bound the port. Railway's health check
failed after 300 s, the container was killed and restarted, and the public URL
alternated between a hard timeout and a 502 indefinitely.

Two independent mistakes compounded: assuming a library rejects on failure
without checking, and coupling HTTP liveness to Discord readiness.

### Fix

- `src/lib/startup.ts`: `waitForConnectOutcome(client)` listens for `ready`
  and for unrecoverable `shardDisconnect` codes and resolves to `ready`,
  `disallowed-intents` or `fatal`. Recoverable blips are ignored.
- `start()` races that against `login()`. On `disallowed-intents` it destroys
  the client, logs the exact portal path, and reconnects with the base
  intents. On `fatal` it exits naming the token.
- The dashboard starts **before** any login, bound to a getter for the current
  client. `/healthz` answers from the first second and reports
  `discord: false` until the gateway is up. A Discord failure now degrades one
  feature instead of taking the container down.
- Tested without a network by driving a bare `Client`'s emitter (8 assertions,
  including that the helper's listener is removed on settle, measured against
  discord.js's own baseline listener).

Both newest migrations were replayed against a production-shaped database
while diagnosing, to rule them out. They apply cleanly.

### Correction to the diagnosis

While waiting for the fix to deploy I read a second cause into the timing --
a ~2-minute 502 window looked like the entrypoint's migration retry loop, so
I proposed a stuck migration (P3009) on the production database. That was
wrong. When the fix finally went live, `/healthz` showed migrations applied on
attempt 1. The real reason the fix "wasn't working" was simpler: five pushes
in 25 minutes, and Railway builds them sequentially at 3–5 minutes each, so
the commit I was probing for had not been deployed yet. The gateway-hang root
cause was correct; the migration theory was over-fitted to timing.

The migration-in-process change stands regardless: it made `/healthz` show
the answer directly, which is what ended the guessing.

### Also this session

- CI added: Postgres service, migrate, typecheck, all suites, build, and a
  Docker image build with a font-registration smoke test inside the image. The
  first run proved the Dockerfile builds; the only failure was the smoke test
  running through the migration entrypoint, fixed with `--entrypoint node`.
- `/fans circle debug` and stored transfer signals, for the late-joiner
  question.

---

## 2026-09-19 — Dashboard retheme, training heatmap, monthly rank

### Dashboard

Moved onto the same system as the rendered images: IBM Plex served to the
browser from the bundled files via `/fonts`, the theme palette in CSS,
tracked uppercase headings, flat hairline panels, placement tints and the
"behind" bar as a left border on table rows, em dashes for empty cells.

Added: sortable tables (a tiny dependency-free script; numeric cells compare
as numbers after stripping separators, dashes sort last), a month picker on
the circle page backed by `listCircleMonths`, and the projected column. The
training table now resolves display names through the bot's member cache
rather than printing raw IDs.

Verified by driving the real app in headless Chromium against seeded data and
inspecting every page. Playwright is installed with `--no-save` for that, so
it stays out of `package.json`.

### Training heatmap

`getHourlyHeatmap` buckets completed runs by weekday and hour in the streak
timezone; the stats card draws it as a 7×24 grid under the bar chart. Tested
with runs that cross the date line: Monday 15:30 UTC lands on Tuesday 00h JST,
Sunday 14:00 UTC on Sunday 23h JST. Without that, the heatmap would be offset
by nine hours and show people training at times they were asleep.

### Monthly rank

`syncCircle` received uma.moe's `monthly_rank` and discarded it, so every
report header read "UNRANKED". Stored on `TrackedCircle` (nullable, additive
migration) and passed to all three render sites.

---

## 2026-09-19 — Visual restyle and richer reports

### Direction

Reference supplied by the user: uma-legends-cup's race tables. Monospace
throughout, tracked uppercase headings, one accent (gold) for structure and
targets, red reserved for a single meaning, warm near-black, placement tints on
a left bar, em dashes for empty cells. Every renderer now sits on
`src/lib/image/theme.ts`, which owns the palette and the text helpers.

### Fonts

IBM Plex Mono (Latin, digits) and IBM Plex Sans JP (CJK), bundled in
`src/assets/fonts` and registered at import. One superfamily, so mixed-script
rows read as a single face. Plex Mono's digits are tabular by nature; canvas
cannot toggle `tnum`, so a proportional face would make numeric columns wobble.
Details in `docs/fonts.md`.

### Additions (no extra API calls; all derived from ingested data)

**Fan report** — seven-day sparkline per member scaled to their own range, so
it shows the shape of the week rather than magnitude; straight-line month-end
projection per member and for the club; a club-wide progress bar with a tick
at where the club *should* be today, so it reads as pace rather than
accumulation. Club-level figures stay in millions throughout.

**Trainer report** — rank and percentile in the circle, best single day this
month, consecutive days at or above the daily quota, and the daily quota drawn
as a guide line on the chart so each day is read against the target.

**Benchmark** — the club overlaid as a fourth series, with its current
fans/member/day and where that places it ("outside top 100"). Turns "what does
it take" into "where are we".

### Fixes found while restyling

- Chart point labels collided with the legend when the peak sat at the top of
  the plot. The plot now reserves headroom when point labels are on.
- A patch script swapped a colour literal before a regex that matched on it,
  leaving the club directory on the old gradient. Replaced with a flat fill.

### Not restyled

Rank tier badges and headcount bar colours on the club directory encode
meaning (tier, fill level) and were left alone.

---

## 2026-09-19 — Removed the session secret; commands self-register

### `DASHBOARD_SESSION_SECRET` is no longer required

Asking an operator with no terminal to "generate 32 random bytes" was a bad
requirement. The bot already holds a secret nobody else has — its Discord
token — and anyone in possession of that token owns the bot outright, so
deriving the cookie-signing key from it adds no new attack surface.

The key is `HMAC-SHA256(DISCORD_TOKEN, "akikawa:dashboard-session:v1")`, not
the raw token, so what ends up in cookie signatures cannot be replayed against
Discord. Rotating the bot token rotates the key and signs everyone out, which
is the right outcome. An explicit `DASHBOARD_SESSION_SECRET` still overrides
the derivation, for anyone who wants sessions to survive a token rotation.

Verified: dashboard starts without the variable; derived key is 64 hex chars,
stable across loads, distinct per token, and not equal to the token; a cookie
sealed with it verifies through the real app; explicit override wins.

### Slash commands register on startup

`npm run deploy-commands` from a developer's machine is no longer part of a
deploy. The bot bulk-PUTs its command set on `ClientReady`, using the
application ID from the logged-in client. Idempotent, so every boot simply
re-asserts the set. Failure is logged, not fatal. The script remains for
pushing commands without starting the bot.

---

## 2026-09-17 — Hosting on Railway

Everything runs in one process, so Railway needs two services: this repo and a
Postgres database.

### `railway.json` is load-bearing

Railway's default builder ignores the `Dockerfile`. The `Dockerfile`'s
entrypoint is what runs `prisma migrate deploy`, so building with anything else
would leave the schema empty and reproduce the original P2021 outage exactly.
`builder: "DOCKERFILE"` is pinned to prevent that.

Also set: `sleepApplication: false` (a sleeping container drops the gateway and
stops the schedulers), `numReplicas: 1` (timer delivery is already
exactly-once via `DELETE … RETURNING`, but two replicas would race the daily
job marker and could double-post reports), and a health check with a 300s
timeout for the migration step on a cold deploy.

### Port binding

The dashboard read `DASHBOARD_PORT` only. Every PaaS injects `PORT` and routes
traffic to it — binding anything else means the health check never connects and
no traffic arrives. Precedence is now `PORT` → `DASHBOARD_PORT` → `3000`, and
the server binds `0.0.0.0` explicitly rather than loopback.

`DASHBOARD_BASE_URL` now falls back to `https://$RAILWAY_PUBLIC_DOMAIN`, so the
OAuth callback URL does not have to be hand-copied and kept in sync. An
explicit value still wins, for custom domains and local runs.

### `/healthz`

Unauthenticated and registered before every other route — a probe that
redirected to the login flow would read as unhealthy and restart-loop the
container. It checks the database as well as the process, so a deploy that
cannot reach Postgres fails loudly.

This was validated by accident: Postgres stopped mid-session and the endpoint
correctly returned `503 {"ok":false,"error":"database unreachable"}`, then
`200 {"ok":true,"discord":true}` once it came back.

### Removed Redis

`ioredis` and the Compose `redis` service were never imported anywhere in
`src/`. On Railway that would have been a third service costing money to sit
idle. Dependency and service both dropped; lockfile verified in sync so
`npm ci` still succeeds.

### Not verified here

No Docker daemon in this environment, so the image was not built. Verified
instead: the entrypoint is valid `sh`, both font packages resolve in Debian,
the lockfile matches `package.json`, TypeScript compiles, and all 272
assertions pass. The first Railway build is the real test of the image.

---

## 2026-09-16 — Dashboard, and two more startup bugs

### Dashboard

Self-hosted, Discord OAuth, running **inside the bot process**. One container,
one connection pool, and no way for the dashboard's view of the data to drift
from the bot's. Disabled unless configured, so the bot still starts without it.

Sessions are a signed, stateless cookie: nothing to lose on restart, no session
store, and the Discord access token is used once during callback and then
discarded rather than being kept in the cookie.

Charts on the dashboard are the bot's own PNG renderers served as `<img>`, so
every figure has exactly one implementation.

Reading is open to any guild member. Every mutation requires a Club Manager
role **and** a CSRF token. `scripts/test-dashboard.ts` drives the real app over
HTTP and covers the parts that are expensive to get wrong:

| Concern | Covered |
| --- | --- |
| Anonymous access | pages redirect, images refuse, no data leaks |
| Forged cookie | tampered signature rejected |
| Role separation | members cannot see or perform mutations |
| CSRF | missing and wrong tokens both refused, state unchanged |
| XSS | a circle named `<script>alert(1)</script>` renders escaped |
| Open redirect | `https://evil` and `//evil` both refused |
| Tenancy | another guild's circle is a 404 |
| Bad input | non-numeric IDs 404 rather than crash |

42 assertions, all passing.

### Second startup bug: /settag crashed the whole bot

Found while smoke-testing the compiled build. With `TAG_TRANSFER_ID` or
`TAG_CLUB_APP_ACCEPTED_ID` unset, `setTag.ts` passed `{ value: undefined }` to
`addChoices`, which throws inside discord.js option validation **at module
load** — the process died before it ever signed in, with a
`@sapphire/shapeshift` stack trace that named neither `/settag` nor the missing
variable.

Same class as the P2021 outage: a one-line configuration problem presenting as
an opaque failure somewhere else entirely.

Fixed three ways:

1. **`src/lib/env.ts`** validates the environment at startup and reports every
   missing variable at once, in plain language, separating what stops the bot
   from what merely disables a feature. Imported before the command modules,
   since several read configuration at load time.
2. **`setTag.ts`** builds its choice list only from IDs that are configured,
   and skips `addChoices` entirely when none are. An unconfigured tag now
   simply does not appear.
3. The command checks at runtime that the chosen tag is configured.

### Third bug: /settag wiped a thread's existing tags

`setAppliedTags([tagId])` replaced every tag on the thread, while the code
immediately above computed `newTags` (append) and checked it against Discord's
five-tag limit. The computed value was discarded, which also made that limit
check unreachable. Now applies `newTags`.

Also fixed: the five-tag guard replied and then fell through to reply a second
time, throwing `InteractionAlreadyReplied`.

### Test suite

`npm test` — 272 assertions across five suites, all passing:

| Suite | Assertions | Covers |
| --- | --- | --- |
| metrics | 148 | quota maths against a real reference report |
| fans | 34 | snapshot round-trip, quota parsing, gap handling |
| dashboard | 42 | auth, CSRF, XSS, redirects, tenancy |
| timer | 33 | streaks, leaderboards, lifecycle |
| scheduler | 15 | offline recovery, exactly-once delivery |

---

## 2026-09-16 — Independent Training timer

A 50-minute Independent Training timer with a button panel, persistence across
restarts, and statistics.

### Fixed duration, on purpose

The timer models one specific game mechanic, so there are no custom or preset
durations. `TRAINING_MINUTES` is a constant, not configuration.

### Timers survive downtime

The reference bot discards any timer that reaches zero while it is offline.
Ours does not. Timers are rows in Postgres, never in-process `setTimeout`
handles, and the scheduler is a 10-second poll over an indexed `expiresAt`
column. On boot the first tick runs immediately, so everything that came due
during downtime is delivered at once. The ping says so explicitly:

> This run ended about 40 minutes ago while the bot was offline. It still counted.

Runs are credited to their scheduled `expiresAt`, not to delivery time, so a
late ping cannot distort daily counts or streaks. `deliveryLagS` records the
gap for diagnostics.

Expiry claiming uses a single `DELETE ... RETURNING` statement. Two overlapping
ticks therefore cannot both claim the same timer and double-ping a trainer.

### Engagement

Statistics exist to make accumulated effort visible:

- `/timer stats` renders a card: total runs, current streak, runs this week,
  total time trained, guild placement, and a 14-day bar chart.
- `/timer leaderboard` renders a ranked table with bars scaled to the leader,
  over 7 / 30 / all-time windows.
- Expiry pings call out run milestones (1, 10, 25, 50, 100, 250, 500, 1000,
  2500) and new personal-best streaks.
- The panel shows a live roster, runs completed guild-wide today, and who is
  leading today.

Streaks are bucketed by calendar day in `TIMER_STREAK_TIMEZONE` (default
`Asia/Tokyo`, matching the game reset), not UTC. A streak stays alive if the
trainer trained yesterday but not yet today, so it is not reported as broken
partway through a day.

### Panel

Countdowns use Discord relative timestamps (`<t:unix:R>`), which tick client
side, so the roster stays live without the bot editing the message on a timer.
Buttons route by custom ID rather than through a component collector, so panels
posted before a restart keep working afterwards.

### Notification cleanup

Expiry pings are deleted after 10 minutes. Pending deletions live in their own
table rather than on the timer row, so a trainer can start their next run the
instant they are pinged instead of waiting out the notification's lifetime.

### Tests

`npm test` runs both suites against a real Postgres.

- `scripts/test-timer.ts` — 33 assertions covering streaks (gaps, multiple runs
  per day, month boundaries, yesterday-anchored streaks), leaderboard windows,
  ranking, and the start/reset/stop lifecycle. All passing.
- `scripts/test-scheduler.ts` — 15 assertions driving the real scheduler with a
  stub Discord client, covering offline expiry recovery, in-progress timers
  being left alone, exactly-once delivery across ticks, lag recording, and
  notification auto-deletion. All passing.

---

## 2026-09-16 — Fix: every Prisma-backed command failed

### Symptom

`/club list` and `/club create` both replied with the embed
`Error — Something went wrong running that command.` Other commands that never
touch the database (`/role`, `/settag`) kept working.

### Root cause

Prisma error **P2021**: `The table 'public.Club' does not exist in the current
database.` Reproduced locally against a real Postgres 16 instance by running
the exact queries both subcommands issue.

Nothing in the deployment path ever applied migrations:

- `npm ci` triggers `postinstall` → `prisma generate`, which only generates the
  TypeScript client. It never contacts the database.
- The `Dockerfile` went straight from `npm run build` to `node dist/index.js`.
- `docker compose up` creates an **empty** `pgdata` volume on first boot.

So the container started fine, logged in to Discord, registered commands, and
then failed on the first query against a table that had never been created.
Both failing commands hit Prisma before doing anything else, which is why they
failed identically while the non-database commands were unaffected.

### Fixes

1. **`docker-entrypoint.sh` (new)** — runs `prisma migrate deploy` before
   `exec`ing the bot, with bounded backoff retries so a slow Postgres on first
   boot does not crash-loop the container. This is the actual fix.
2. **`Dockerfile`** — `ENV DATABASE_URL=<placeholder>` became `ARG`. As an
   `ENV` it was baked into the runtime image, where it would satisfy the bot's
   `if (!process.env.DATABASE_URL)` guard while pointing at a database that
   does not exist. That turned a loud misconfiguration into a silent one.
3. **`docker-compose.yml`** — `depends_on` now waits on a Postgres
   `healthcheck` (`condition: service_healthy`) instead of mere container
   start, removing the boot race.
4. **`src/db/prisma.ts`** — added `assertDatabaseReady()`, which checks
   connectivity and verifies the `Club` table exists via `to_regclass`.
   Called on `ClientReady`; a failure logs a specific reason and exits, so the
   restart policy retries and the container log states the problem on line one.
5. **`src/lib/errors.ts` (new)** — classifies thrown errors into actionable
   messages. Known Prisma and Discord REST codes get a specific explanation;
   anything else gets a short incident ID that is also written to the log for
   correlation. This is the meta-fix: the generic message is what made a
   one-line configuration problem expensive to diagnose.
6. **`.env.example` (new)** — `src/db/prisma.ts` told users to "see
   .env.example" but the file did not exist. Documents every variable and calls
   out that inside Compose the database host is `postgres`, not `localhost`.

### Verified

| Database state | `assertDatabaseReady()` |
| --- | --- |
| Migrated | passes |
| Reachable, no tables | fails with "not migrated: the Club table does not exist. Run `npx prisma migrate deploy`" |
| Server down | fails with Prisma P1001, classified as "Database Unreachable" |

After `prisma migrate deploy`, both originally failing queries succeed.

### Also corrected

`src/lib/api.ts` sent `Authorization: BEARER <key>`. uma.moe's OpenAPI spec
(`https://uma.moe/api/docs/openapi.yaml`) declares `ApiKeyAuth` as
`in: header, name: X-API-Key`. The old header would have been ignored and every
call rejected with `403 browser_proof_required`. Not the cause of this outage —
nothing calls this module yet — but the same class of latent bug.

## 2026-11-05: `/role give-club-members`

- New subcommand `/role give-club-members role:<role>`, Club Managers only.
  It adds the role to every member who holds any club role (`CLUB_ROLE_IDS`).
  It only adds: no role is removed, members who already have it and bots are skipped.
- Refuses a club role or the default role (it would break the one-club-role rule),
  and a role above the actor's or the bot's highest role.
- Loads the full member list, so it needs the Server Members intent.
- Selection logic: `membersToGrant` in `src/lib/roleAssignment.ts`; tests in `scripts/test-roles.ts`.

## 2026-11-05: Member role sync; `/role give-club-members` removed

- The bulk run gave Member to 448 club members, so the one-off command is gone.
- `syncMemberRole` (`src/lib/roleAssignment.ts`) runs on every GuildMemberUpdate:
  a club role means Member is added, no club role means it is removed. The change it makes fires
  another update that needs nothing, so it does not loop.
- `MEMBER_ROLE_ID` overrides the role (default 1567786901140807730); empty turns it off.
  With `CLUB_ROLE_IDS` empty, nothing is removed.
- Changes made while the bot is offline are fixed at the member's next update, not at startup.
- `/help`: the timer page now lists the Specials and Settings buttons; the tools page explains the Member role.

## 2026-11-07: Leaderboard button shows last week and all time

- The timer panel's Leaderboard button now replies (only to the presser) with two images:
  last week's final board and the all-time board. This week is already on the live board above the panel.
- `/help` updated to match.
- Note: one local run of `test:timer` failed "delivery lag recorded (~1800s)" twice; reruns on this
  branch and on master passed 84/84. That test looks timing-sensitive; unrelated to this change.

## 2026-11-08: Matikanetannhauser guaranteed for Tylina

- `SPECIAL_LOCKS` entry now has `ownerChance: 1`; `chooseOpener` treats 1 or more as a guarantee:
  the owner's next ping is the locked special on any roll. Nobody else can get it meanwhile.
- The find is recorded on that ping, which lifts the lock; then it is a normal special (4% over all 12).
- Test-scheduler: the 2% sweep checks became one guarantee check; the other lock checks stand.

## 2026-11-08: Member sync on club role deletion (Rigil leaving)

- Deleting a role sends one GuildRoleDelete event, not a member update per holder, so the
  per-member sync never ran for ex-members. `handleClubRoleDeleted` (`src/lib/roleAssignment.ts`)
  now runs on GuildRoleDelete for a club role: it fetches every member fresh and syncs them all
  (`syncMemberRoles`). Ex-members with no club role left lose Member.
- No Tracen Applicant role is given (staff: not wanted).
- Tests: `scripts/test-roles.ts`, fake guild and members.
- Rigil's role is 1393416636136161340; staff should drop it from `CLUB_ROLE_IDS` in Railway after deleting it.

## 2026-11-08: Member role sync at startup

- On ClientReady, after the member cache is warmed, every guild's members go through
  `syncMemberRoles` once. This fixes role changes missed while the bot was offline, including a
  club role deleted during a deploy (Rigil may have been deleted before #53 deployed).
- Risk: a club role missing from `CLUB_ROLE_IDS` makes its members lose Member at every start.
  Keep the variable in step with the real club roles.

## 2026-11-10: Club directory image grouped by expected rank

- `renderClubList` groups clubs under section headers in rank order S+, S, A+, A, B+, Casual,
  then "Rank not set"; names are sorted within a group (`groupByRank`, tested in test-commands).
- Casual now wears the C badge artwork (`C.png`); before, it was a drawn "C" circle.
- `drawRankBadge` saves and restores canvas state; the drawn badges left `textBaseline = middle`,
  which pushed the next club name a few pixels down.
- The SS, B, C+, D+ and D badges are in-game ranks for the applicant card; expected ranks have no such values.
- Same day: quotas read "102.3M / month" everywhere (`describeQuota`). The directory image has an
  EFF. DAILY column (`clubDailyRequirement`: monthly quota over the current game month's days,
  weekly over 7, 2-weekly over 14), and clubs sort by it within a rank, highest first.
  Short figures ("533K") keep the column from running into the quota.
- Same day: `/club` commands accept a club name typed and sent without picking a suggestion
  (`findClubByIdOrName`: ID, then exact name ignoring case, then a single partial match).
  Staff hit "That club could not be found." twice (Rigil, Ascella) from pressing Enter on a typed name.
  test-metrics expected the old "per 2 weeks" wording; updated.

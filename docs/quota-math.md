# Quota mathematics

How every column of the club fan report is derived, and how those formulas were
verified.

## Source data

`GET /api/v4/circles?circle_id=…` returns each member with:

```
daily_fans: int64[32]   // the trainer's LIFETIME fan count, one snapshot per day
```

The spec says 31 elements; the live API sends 32 (index 0 plus up to 31 game
days, checked 2026-10-04).

Corrected 2026-10-01: these are lifetime counts, not counts that restart each
month. A trainer with 1.1B fans shows about 1.1B on every day. The game month
starts on the 2nd JST, so index 0 (taken on the 1st) is the month's starting
value and index $d$ is that plus everything earned over the first $d$ game
days. A member who joins mid-month has their starting value at a later index.
Days not reached, and days before the member joined, are `0`. uma.moe's own
"Monthly Gain" is the latest snapshot minus the starting value, and
`monthGains` in `src/lib/fans/metrics.ts` computes exactly that. Every formula
below works on those gains, with day numbers meaning game days.

## Definitions

Let:

- $Q$ — the configured monthly quota per member (e.g. $80{,}000{,}000$)
- $D$ — days in the game month (e.g. $30$)
- $e$ — game days elapsed: the latest index any member has a snapshot for
- $s_i$ — the index of member $i$'s starting snapshot; their first owing day is $f_i = s_i + 1$
- $d_i$ — member $i$'s data days, $d_i = e - f_i + 1 = e - s_i$
- $T_i$ — member $i$'s fans this month, $T_i = \text{daily\_fans}[e] - \text{daily\_fans}[s_i]$

## Formulas

**Quota per day** is floored, not rounded:

$$q = \left\lfloor \frac{Q}{D} \right\rfloor$$

**Effective quota** re-multiplies that floor:

$$Q_{\text{eff}} = q \cdot D$$

This matters. With $Q = 80{,}000{,}000$ and $D = 30$, $q = 2{,}666{,}666$ and
$Q_{\text{eff}} = 79{,}999{,}980$, which is $20$ fans below the configured
quota. Using the raw $Q$ makes every `Need/Day` figure disagree with the
reference report by about $2$; using $Q_{\text{eff}}$ matches it exactly.

**Expected**, **Behind**, **Average per day**:

$$E_i = q \cdot d_i \qquad B_i = \max(0,\ E_i - T_i) \qquad A_i = \left\lfloor \frac{T_i}{d_i} \right\rfloor$$

**Days remaining** counts every day not yet finished. Let $c$ be the game
day in progress, when the report is for the current month. The last
finished day is $f = \min(e, c - 1)$, or $f = e$ for a past month, and

$$r = D - f$$

The reference report was posted mid-day, with day $e$ in progress, so for it
$f = e - 1$ and $r = D - e + 1$: today counts. A report at the 00:00 JST
reset shows day $e$ finished, so $f = e$ and $r = D - e$. Until 2026-10-24
the code always used $D - e + 1$. At the reset that counted the finished day
twice, once as owed in $E_i$ and once as still to play. That spread the gap
over one day too many, so a member 619 fans behind was asked for less than
the pace rate $q$ (see `DEVELOPMENT_LOG.md`, 2026-10-24).

**Only finished days are owed and averaged** (since 2026-11-04). $d_i$ in
$E_i$ and $A_i$ counts the member's days in the circle through $f$, the last
finished day, not through $e$: the day in progress has a snapshot from just
after the reset but almost no fans yet, so counting it charged a full day
nobody had played and cut the average (Primrose, day 4: 114.05M averaged
over 4 days instead of 3). Before any day has finished ($f = 0$, day 1 in
progress) today counts. The reference report did count today in $E_i$ and
$A_i$; its replay in `scripts/test-metrics.ts` now checks those figures for
13 finished days, worked out from the same rows.

**Need per day**, shown only when the member is behind:

$$N_i = \left\lfloor \frac{Q_{\text{eff}} - T_i}{r} \right\rfloor$$

**Latest day's gain**:

$$G_i = T_i - \text{daily\_fans}[e - 2]$$

## Verification

`scripts/test-metrics.ts` replays an actual Freakrose report — September 2026,
day 14 of 30, quota 80.0M — and asserts every derived column against the
published figures.

**24 of 24 members reproduced exactly; 148 assertions, 0 failures.**

Worked example, Jords:

| Quantity | Computation | Result | Reference |
| --- | --- | --- | --- |
| $q$ | $\lfloor 80{,}000{,}000 / 30 \rfloor$ | $2{,}666{,}666$ | — |
| $E$ | $2{,}666{,}666 \times 14$ | $37{,}333{,}324$ | $37{,}333{,}324$ |
| $B$ | $37{,}333{,}324 - 35{,}702{,}583$ | $1{,}630{,}741$ | $1{,}630{,}741$ |
| $A$ | $\lfloor 35{,}702{,}583 / 14 \rfloor$ | $2{,}550{,}184$ | $2{,}550{,}184$ |
| $N$ | $\lfloor (79{,}999{,}980 - 35{,}702{,}583) / 17 \rfloor$ | $2{,}605{,}729$ | $2{,}605{,}729$ |

## Open question: late joiners

For members present since day 1, `Expected` and `Average per day` use the same
day count, and the formulas above match the reference exactly.

For a small number of members they diverge. In the reference report one member
shows `Expected` computed over $13$ days while `Average per day` divides by
$14$; another shows $12$ against $13$. In both cases `Expected` uses exactly one
day fewer than the member's data span — but a third member present from day 1
uses the same count for both.

The most plausible explanation is that `Expected` counts **days since the
trainer joined the circle**, a signal uma.moe tracks separately (it exposes
`previous_circle_id` and `next_month_start`) and which cannot be recovered from
`daily_fans` alone. A member who transferred in on day 2 has 14 days of fan
data but has only owed this circle's quota for 13 of them.

Rather than guess, `QuotaOptions.quotaDaysOffset` exposes the adjustment
explicitly and defaults to `0`, which counts every day with data as a day the
member owed quota. The effect is bounded: a late joiner's `Expected` may read
one day's quota high, which is the conservative direction — it never
under-reports someone who is behind.

**Partly resolved (2026-10-01).** With snapshots read as lifetime counts, a
member's first snapshot is their starting value, so they owe quota for one day
fewer than their span of snapshots. That is exactly the reference's `Expected`
for late joiners, with no offset needed. The reference's `Average per day` for
those members still divides by the full span, while this bot divides by the
days owed, so a late joiner's average here can read slightly higher than the
reference's. Members present all month are unaffected.

## Membership: leavers and joiners (added 2026-10-04)

Only current members count, and only for days they spent in the circle.

uma.moe keeps a member who left in that month's list, with zeros from the day
they left (checked against 30 top circles' September data on 2026-10-04). A
member who joined mid-month has zeros before joining. Values that are not
positive (the API sometimes sends negatives for someone who is really in
another circle) are never stored, so they read as zeros too. One exception
(2026-12-25): a negative month-start value followed by a real day 1 value is
a transfer at the turn of the month; its absolute value is kept as the
member's start (`monthStartTransfer`), so their first day counts. uma.moe scrapes a
circle as a whole, so a snapshot index the circle has at all is one where
every current member has a value.

That gives the rules in `metrics.ts`:

- **Leavers are dropped entirely.** Let $L$ be the latest index any member
  has a value for. A member with no value at $L$ is not a current member and
  appears nowhere: not in the table, the circle total, the circle target, the
  trainer report or the benchmark's club line. For a past month, $L$ is the
  month's last snapshot, so someone who left before month end is dropped
  from that month too.
- **Joiners count from joining.** Their first snapshot is the baseline, so
  fans earned before they joined never count, and they owe quota from their
  first full day in the circle.
- **A gap only one member has is time outside the circle.** Nothing earned
  across it counts, they owe no quota for it, and if they come back their
  first snapshot after returning is a new baseline.
- **A gap the whole circle has is a skipped scrape.** The previous value
  carries forward and the next snapshot catches up. None were seen in the
  September scan, but the rule costs nothing.

The probe (31 circles, September and October) found 83 one-member gaps, all
in three high-churn circles, and the ones cross-checked were members hopping
to another circle and back, not missed scrapes. So treating a one-member gap
as time outside the circle is correct, not merely cautious. In the user's
circle, Primrose (130718412), the rule leaves exactly 27 current members on
3 October, matching uma.moe's `member_count`.

**The last day of a month is intentionally short.** A month's last index
often differs from `next_month_start`, which equals the next month's index 0
(they matched for 273 of 908 September rows). The game closes monthly counts
some hours before the next month opens (about 5-6 hours, per the club; not
checked against the API), so fans earned in that gap belong to neither
month. The last index is the month's final count, and the bot ends the month
there on purpose. Do not "fix" this by ending a month at `next_month_start`.

Formally, member $i$ is in the circle on game day $d$ when they have a value at
both index $d-1$ and index $d$ (an index nobody has counts as having one).
$T_i$ is the sum of $\text{daily\_fans}[d] - \text{daily\_fans}[d-1]$ over
those days, and $d_i$ counts them. For someone present all month that is the
same $T_i = \text{daily\_fans}[e] - \text{daily\_fans}[s_i]$ and
$d_i = e - s_i$ as above, so the reference rows are unchanged.

## Quota periods (added 2026-10-01, reworked 2026-10-04)

A circle's quota applies to a period, set with `/fans circle add|config period:`
or the dashboard's "Per" selector. The amount is entered *for that period*
("14M per week"). Everything above describes MONTH, which is the default and
whose figures are unchanged (the reference rows in `scripts/test-metrics.ts`
still reproduce exactly).

Totals are month-to-date in every period. The period decides only when the
requirement steps up and when people are judged against it. The first
version (2026-10-01) measured each week or day on its own, resetting totals
at every boundary; the club pointed out that is not how a weekly quota works,
and it was replaced by the checkpoint model below.

| Period | Checkpoints (end of game day) | Due at checkpoint $c$ |
| --- | --- | --- |
| MONTH | none; judged every day | `floor(quota / D)` × finished days so far |
| DAY | every day | $\lfloor Q \cdot c / 1 \rfloor$ |
| WEEK | 7, 14, 21, 28, month end | $\lfloor Q \cdot c / 7 \rfloor$ |
| BIWEEKLY | 14, 28, month end | $\lfloor Q \cdot c / 14 \rfloor$ |

Here $Q$ is the quota as entered for the period, $D$ the days in the game
month, and $c$ the checkpoint's game day, counting only days the member was
in the circle.

So a 14M weekly quota is 14M due by the end of day 7 and 28M by day 14, and a
2.5M daily quota is 2.5M by the end of day 1 and 5M by day 2. Periods restart
on the 1st, so the last one is 2-3 days long and its step scales: a 31-day
month with a 14M weekly quota ends at $\lfloor 14\text{M} \cdot 31 / 7 \rfloor
= 62\text{M}$. Weekly labels read "Week 2 · days 8–14"; biweekly labels name the
weekly weeks they cover ("Weeks 3–4 · days 15–28", "Week 5 · days 29–31").

In checkpoint periods:

- **`expected`** grows by $Q$ / period-length every day, through the last
  finished day (since 2026-10-12; before that it only rose at checkpoints).
- **`behind`** is `expected` minus the fans earned through the same day.
  It is no longer a column on the report (2026-10-24); it still decides who
  is behind, and appears in the alert and `/fans me`.
- **The day in progress is never judged.** `loadCircleProgress` passes the
  current game day as `currentDay`, and only days before it count as over.
  On day 7 of a weekly circle, week 1 has not been checked yet; on day 8 it
  has.
- **`target`** is what will be due at the next checkpoint, and `needPerDay`
  spreads the gap to it over the days left, every day after the last
  finished one. It is the whole daily amount, not an extra on top of pace,
  and it is shown even
  for someone on pace, since that is the "increasing requirement".
- **A joiner** owes the share of each period they were in the circle for: a
  day-10 joiner owes 5/7 of week 2.
- **The alert** no longer waits for a checkpoint to close (since
  2026-10-24). That rule was left over from when `expected` only rose at
  checkpoints; with daily growth, the report showed people behind for days
  with no alert. Whether it posts is the club's `alertFrequency`, the same
  in every period, and it pings the club's staff roles rather than the
  trainers behind. Since 2026-10-30 it is a tick in `/club reports`: with
  each report (`DAILY`) or never (`NONE`, the picture only); the every-3-days
  and weekly cadences were dropped and moved to every report.

The projection (`projectedTotal`) is still computed but no longer shown
anywhere (removed 2026-10-24 at the club's request).

## Quota changes within a month (added 2026-11-30)

A quota changed partway through a month applies from the day it was made
(the game day in progress), unless `/club fancount` is told to cover the
whole month. Each change is kept as a `QuotaChange` row: from game day $c$
of a month, the quota is $Q$ per period $P$. The first change for a club
also keeps the quota it replaced (as year 0), so earlier days and months
keep it.

Each day $d$ owes the daily rate of the change in force that day,

$$r_d = \begin{cases} \lfloor Q / D \rfloor & P = \text{MONTH},\ D \text{ the days in the month} \\ Q / L & P \in \{\text{DAY}, \text{WEEK}, \text{BIWEEKLY}\},\ L \in \{1, 7, 14\} \end{cases}$$

and a member owes the sum over the days they were in the circle, through
the judged day $J$, less the first `quotaDaysOffset` of those days ($O$):

$$\text{expected} = \Big\lfloor \sum_{d \in S_J} r_d \Big\rfloor, \qquad S_J = \text{the member's in-circle days } d \le J \text{, without the first } O.$$

The sum is taken in fourteenths ($14 r_d$ is a whole number for every
period), so it is exact before the single floor. With one quota all month,
$r_d$ is constant and this is the earlier formula: $\lfloor Q \cdot n / L \rfloor$ for
$n$ owed days, or $\lfloor Q / D \rfloor \cdot n$ in MONTH. The month's goal is the sum
over every day; a checkpoint's target is the sum through its day. The
checkpoint schedule always follows the club's current period: only the rate
each day owes changes.

The streak counts finished days in a row on which the member earned at
least that day's $\lfloor r_d \rfloor$; a day with no quota ends it. A streak that
reaches day 1 carries on from the previous month, when that month's data
runs to its last day, up to 12 months back. Each month's days are judged at
that month's own rates.

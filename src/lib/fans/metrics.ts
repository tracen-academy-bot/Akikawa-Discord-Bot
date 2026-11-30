/**
 * Quota mathematics for circle fan tracking.
 *
 * The formulas here were derived from, and checked against, a reference report
 * produced by the bot this feature replaces. See `docs/quota-math.md` for the
 * verification, including which parts are confirmed exactly and which carry a
 * known open question.
 *
 * All figures are whole fans. Fractions are floored, never rounded, so a
 * trainer is never told they are on pace when they are one fan short.
 *
 * A circle's quota applies to a *period*: a day, a week, two weeks, or the
 * whole month. Totals are always month-to-date; the period only decides when
 * the requirement steps up and when people are judged against it.
 *
 *   MONTH     the original, reference-verified behaviour: the requirement
 *             grows by quota / days-in-month every day, today included, and
 *             anyone under it is behind.
 *   DAY, WEEK, BIWEEKLY
 *             checkpoints at the end of every day; of days 7, 14, 21, 28 and
 *             month end for WEEK; and of day 14 and month end for BIWEEKLY,
 *             whose second half runs from day 15 to month end.
 *             The requirement grows by quota / period-length every day, so a
 *             14M weekly quota is 2M by the end of day 1 and 14M by the end
 *             of day 7, 28M by day 14. Only finished days are judged: the day
 *             in progress is not, so a partial day never flags anyone. The
 *             checkpoints drive need/day (aimed at the next one) and the
 *             scheduled alert (posted the day after one closes). Periods
 *             restart on the 1st, so the last one is short and its target
 *             scales by its length (a 3-day stub owes 3/7 of a weekly quota).
 *
 * Only current members count. A member with no snapshot on the circle's latest
 * snapshot has left and is dropped entirely, and a member's fans count only
 * while they are in the circle. See `currentMembers` and `monthGains`.
 *
 * In MONTH mode, for a circle nobody has left, every figure is identical to the
 * pre-period code.
 */

/** Window a quota is measured over. Mirrors the Prisma `QuotaPeriod` enum. */
export type QuotaPeriod = 'DAY' | 'WEEK' | 'BIWEEKLY' | 'MONTH';

/** A member's daily fan figures for one game month. */
export interface MemberSeries {
    viewerId: number;
    trainerName: string;
    /**
     * `daily_fans` straight from the API: the trainer's *lifetime* fan count,
     * one entry per snapshot. Index 0 is the month's starting value (taken at
     * the game-month start, the 2nd JST), and index i is that plus everything
     * earned over the first i game days. Zero means no snapshot: a day not yet
     * reached, or a day the member was not in the circle. See `monthGains`.
     */
    dailyFans: number[];
    shameScore: number | null;
}

/** Derived progress for one member. */
export interface MemberProgress {
    viewerId: number;
    trainerName: string;
    /** Fans earned this month in the circle, as of the latest day with data. */
    total: number;
    /**
     * Fans due by now; grows every day. Checkpoint periods count finished
     * days only.
     */
    expected: number;
    /** How far short of `expected` they are, by the same days. Zero when on pace. */
    behind: number;
    /**
     * Fans due by the next checkpoint (checkpoint periods), or by month end
     * (MONTH). What `needPerDay` aims at.
     */
    target: number;
    /** Mean fans per day over their days in the circle this month. */
    avgPerDay: number;
    /**
     * Fans per day needed to reach `target` in the days left before it is
     * due. MONTH: null when on pace. Checkpoint periods: null once `target`
     * is already met.
     */
    needPerDay: number | null;
    /** Fans gained on the most recent day, which may still be in progress. */
    latestDayGain: number;
    /** Fans gained on `CircleProgress.finishedDay`, the last complete game day. */
    finishedDayGain: number;
    /**
     * Finished days in a row, ending on `CircleProgress.finishedDay`, on which
     * the member earned at least that day's quota rate while in the circle.
     * Zero if the last finished day fell short. `computeCircleProgress`
     * counts this month only; `loadCircleProgress` carries a run that reaches
     * day 1 on from the months before.
     */
    streak: number;
    /** Days this month, through the latest day, that this member spent in the circle. */
    dataDays: number;
    /** Days counted toward `expected`. See `QuotaOptions.quotaDaysOffset`. */
    quotaDays: number;
    onPace: boolean;
    shameScore: number | null;
    /**
     * Fans gained on each of the last seven days with data, oldest first. Fewer
     * than seven entries when the member has less history. Drives the trend
     * sparkline; the shape matters more than the values.
     */
    recentGains: number[];
    /**
     * Where the member lands at month end if their average holds. A
     * straight-line projection, deliberately simple so it can be reasoned
     * about at a glance.
     */
    projectedTotal: number;
    /** 1-based placement by month-to-date total. */
    rank: number;
    /**
     * Places gained since the previous day. Positive is an improvement,
     * negative a slip, zero no change. Null on the month's first day, when
     * there is nothing to compare against.
     */
    rankChange: number | null;
}

/** Whole-circle derived figures. */
export interface CircleProgress {
    period: QuotaPeriod;
    /** The quota as configured, for the period. */
    quota: number;
    /**
     * First and last day of the current period, 1-based and inclusive: the
     * one the next checkpoint closes. The whole month in MONTH mode.
     */
    windowStart: number;
    windowEnd: number;
    /** e.g. "October", "Week 2 · days 8–14", "Day 9". Month name supplied by the caller. */
    windowLabel: string;
    /** Latest day of the game month that has data, 1-based. */
    daysElapsed: number;
    /** The last complete game day: `daysElapsed`, or the day before today in the current month. 0 if none. */
    finishedDay: number;
    daysInMonth: number;
    /**
     * Checkpoint periods: the last checkpoint that has passed (0 before the
     * first) and the next one, as game days. MONTH: `daysElapsed` and month end.
     */
    checkpointDay: number;
    nextCheckpointDay: number;
    /**
     * True when the latest finished day was a checkpoint, so `behind` has just
     * been judged at it. Always true in MONTH mode, which judges every day.
     */
    checkpointJustClosed: boolean;
    /**
     * Days left before `nextCheckpointDay` is due: every day after the last
     * finished one, so today counts only while it is still in progress.
     */
    daysRemaining: number;
    /** Per-day rate: quota / days in month, quota / 14, quota / 7, or quota, floored. */
    quotaPerDay: number;
    /**
     * A full-month member's requirement at month end. In MONTH mode it is
     * `quotaPerDay * daysInMonth`, which sits slightly below the configured
     * quota whenever it does not divide evenly; that is what makes
     * `needPerDay` agree with the reference report exactly.
     */
    effectiveQuota: number;
    /** A full-period member's requirement at the next checkpoint. */
    nextCheckpointTarget: number;
    members: MemberProgress[];
    /** Sum of every member's month-to-date total. */
    totalFans: number;
    /** What the whole circle owes by month end: members times effective quota. */
    quotaTarget: number;
    /** Sum of every member's straight-line projection. */
    projectedTotalFans: number;
    /** Members currently at or ahead of expectation. */
    onPaceCount: number;
}

/** Tuning for quota calculations. */
export interface QuotaOptions {
    /** Fans each member is expected to earn per period. */
    quota: number;
    /** Period the quota applies to. Defaults to MONTH. */
    period?: QuotaPeriod;
    /** Window label in MONTH mode, e.g. "October". */
    monthName?: string;
    /** Length of the game month. Defaults to the calendar month's length. */
    daysInMonth: number;
    /**
     * Days subtracted from a member's `dataDays` when computing `expected`.
     *
     * The reference report counts a late-joining member's expectation from the
     * day *after* they appear, so their target is one day's quota lower than
     * their data span implies. That offset is exposed here rather than
     * hard-coded, because the underlying signal — the day a trainer joined the
     * circle — is not recoverable from `daily_fans` alone. Default 0 treats
     * every day with data as a day the member owed quota.
     */
    quotaDaysOffset?: number;
    /**
     * The game day in progress, when this is the current month. That day is
     * not over, so no checkpoint at its end has been judged yet. Omit for a
     * past month, where every day with data is finished.
     */
    currentDay?: number;
    /**
     * Quotas that took over partway through the month, oldest first: from
     * `fromDay` on, each day owes `quota` per `period` at that period's daily
     * rate. Days before the first entry owe `quota` per `period` above. Omit
     * when one quota held all month. The checkpoint schedule always follows
     * `period`; only the rate each day owes changes.
     */
    quotaChanges?: QuotaChangeEntry[] | undefined;
}

/** A quota that applies from one game day of the month on. */
export interface QuotaChangeEntry {
    fromDay: number;
    quota: number;
    period: QuotaPeriod;
}

/**
 * Fourteen times one day's quota rate, so every period's daily rate is a
 * whole number (DAY is quota, WEEK quota / 7, BIWEEKLY quota / 14) and a sum
 * over days is exact until it is floored once. MONTH's rate is floored per
 * day first, as `quotaPerDayFor` does.
 */
function rate14(quota: number, period: QuotaPeriod, daysInMonth: number): number {
    if (period === 'MONTH') return Math.floor(quota / daysInMonth) * 14;
    return (quota * 14) / periodLength(period);
}

/**
 * Length of a month's `daily_fans` array: the starting snapshot plus up to 31
 * game days. Longer arrays are not an error; JavaScript arrays grow.
 */
export const DAILY_FANS_LENGTH = 32;

/** Days in a calendar month. `month` is 1-based. */
export function daysInCalendarMonth(year: number, month: number): number {
    // Day 0 of the next month is the last day of this one.
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Converts a Prisma BigInt to a number, refusing values that would lose
 * precision. Fan counts are int64 in the API but comfortably inside the safe
 * integer range in practice, so a failure here means something is wrong.
 */
export function toSafeNumber(value: bigint): number {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(-Number.MAX_SAFE_INTEGER)) {
        throw new RangeError(`Fan count ${value} exceeds the safe integer range.`);
    }
    return Number(value);
}

/** A member's fans earned this month, derived from lifetime snapshots. */
export interface MonthGains {
    /** Index d-1 holds fans earned through game day d. Zero before `firstDay`. */
    gains: number[];
    /** First game day the member can earn (and owes quota) in this month; 0 if no data. */
    firstDay: number;
    /** Latest game day with a snapshot; 0 if only the starting value exists. */
    lastDay: number;
    /**
     * Index d-1 is true when the member was in the circle for all of game day
     * d: they had a snapshot at its start and at its end. Only these days earn
     * fans and owe quota.
     */
    inCircle: boolean[];
}

/**
 * Which snapshot indices the circle has at all: index i is true when any
 * member has a non-zero value there.
 *
 * uma.moe scrapes a whole circle at once, so a missing value on an index that
 * other members have means that member was not in the circle at that moment,
 * while an index nobody has is a scrape that did not happen.
 */
export function circleSnapshots(raws: number[][]): boolean[] {
    const length = Math.max(0, ...raws.map((r) => r.length));
    return Array.from({ length }, (_, i) => raws.some((r) => (r[i] ?? 0) > 0));
}

/** Latest index the circle has a snapshot for, or -1 when it has none. */
export function latestSnapshot(scraped: boolean[]): number {
    return scraped.lastIndexOf(true);
}

/**
 * True when the member is in the circle as of its latest snapshot.
 *
 * Someone who left has no value there: uma.moe stops recording them, and the
 * bot's stored rows for them stop at the day they left. Either way they are
 * not a current member and are not counted at all. A circle with no snapshots
 * keeps everyone, which is nobody.
 */
export function isCurrentMember(raw: number[], scraped: boolean[]): boolean {
    const latest = latestSnapshot(scraped);
    return latest < 0 || (raw[latest] ?? 0) > 0;
}

/**
 * Turns uma.moe's lifetime snapshots into this month's gains.
 *
 * uma.moe's `daily_fans` holds lifetime fan counts, not counts that restart
 * each month: a trainer with 1.1B lifetime fans shows ~1.1B on every day.
 * The first snapshot of the month (index 0 for a member present from the
 * start, a later index for someone who joined mid-month) is the baseline,
 * and a day's gain is the rise from one snapshot to the next. For a member
 * present all month that totals exactly uma.moe's own "Monthly Gain"; for a
 * mid-month joiner it counts only fans earned after joining, which is why
 * they owe quota for one day fewer than their span of snapshots.
 *
 * `scraped` (from `circleSnapshots`) separates two kinds of hole:
 *
 *   - An index the whole circle is missing is a skipped scrape. The previous
 *     value carries forward, so it reads as a zero-gain day rather than a drop
 *     and a spike, and the member still counts as in the circle.
 *   - An index only this member is missing means they were out of the circle.
 *     Nothing earned across the gap counts; if they come back, counting
 *     restarts from their first snapshot after returning.
 *
 * Without `scraped`, every hole is treated as a skipped scrape.
 */
export function monthGains(raw: number[], scraped?: boolean[]): MonthGains {
    let first = -1;
    let last = -1;
    raw.forEach((v, i) => {
        if (v > 0) {
            if (first < 0) first = i;
            last = i;
        }
    });
    if (first < 0) return { gains: [], firstDay: 0, lastDay: 0, inCircle: [] };

    const gains = new Array<number>(last).fill(0);
    const inCircle = new Array<boolean>(last).fill(false);
    let earned = 0;
    // Latest value while in the circle; null after a day spent outside it.
    let carried: number | null = raw[first]!;
    for (let i = first + 1; i <= last; i += 1) {
        const v = raw[i] ?? 0;
        if (v > 0) {
            if (carried !== null) {
                // Lifetime counts never fall; treat a lower value as no gain.
                if (v > carried) earned += v - carried;
                inCircle[i - 1] = true;
                carried = Math.max(carried, v);
            } else {
                // Back in the circle: this snapshot is the new baseline.
                carried = v;
            }
        } else if (scraped?.[i]) {
            carried = null;
        } else if (carried !== null) {
            inCircle[i - 1] = true;
        }
        gains[i - 1] = earned;
    }
    return { gains, firstDay: first + 1, lastDay: last, inCircle };
}

/** One window of a period inside the game month. */
export interface PeriodWindow {
    start: number;
    end: number;
    /** 1-based block number in WEEK mode, half (1 or 2) in BIWEEKLY; 1 otherwise. */
    index: number;
}

/**
 * The window containing `day` (1-based). Day 0, meaning "no data yet", is
 * treated as day 1 so an empty circle still has a sensible window.
 */
export function periodWindow(period: QuotaPeriod, day: number, daysInMonth: number): PeriodWindow {
    const d = Math.min(Math.max(1, day), daysInMonth);
    if (period === 'DAY') return { start: d, end: d, index: 1 };
    if (period === 'BIWEEKLY') {
        return d <= BIWEEKLY_HALF ? { start: 1, end: Math.min(BIWEEKLY_HALF, daysInMonth), index: 1 } : { start: BIWEEKLY_HALF + 1, end: daysInMonth, index: 2 };
    }
    if (period === 'WEEK') {
        const length = periodLength(period);
        const index = Math.floor((d - 1) / length) + 1;
        const start = (index - 1) * length + 1;
        return { start, end: Math.min(start + length - 1, daysInMonth), index };
    }
    return { start: 1, end: daysInMonth, index: 1 };
}

/** Biweekly halves are days 1-14 and 15 to month end. */
const BIWEEKLY_HALF = 14;

/**
 * Days whose end is a checkpoint: the last one passed by `finished` (0 if
 * none) and the next one (month end once every check has passed).
 */
function checkpointsAround(period: 'DAY' | 'WEEK' | 'BIWEEKLY', finished: number, daysInMonth: number): { last: number; next: number } {
    if (finished >= daysInMonth) return { last: daysInMonth, next: daysInMonth };
    if (period === 'BIWEEKLY') {
        return finished >= BIWEEKLY_HALF ? { last: BIWEEKLY_HALF, next: daysInMonth } : { last: 0, next: Math.min(BIWEEKLY_HALF, daysInMonth) };
    }
    const length = periodLength(period);
    const last = Math.floor(Math.max(0, finished) / length) * length;
    return { last, next: Math.min(last + length, daysInMonth) };
}

/**
 * Days over which one quota is earned, for the per-day rate. MONTH varies, so
 * it is excluded. A biweekly half longer or shorter than 14 days owes its
 * length / 14 of a quota.
 */
function periodLength(period: 'DAY' | 'WEEK' | 'BIWEEKLY'): number {
    return period === 'DAY' ? 1 : period === 'WEEK' ? 7 : 14;
}

/** Per-day rate for a quota, floored. */
export function quotaPerDayFor(period: QuotaPeriod, quota: number, daysInMonth: number): number {
    if (period === 'MONTH') return Math.floor(quota / daysInMonth);
    return Math.floor(quota / periodLength(period));
}

/** Lower-case unit for a period, as in "80.0M per week". */
export function periodUnit(period: QuotaPeriod): string {
    return { DAY: 'day', WEEK: 'week', BIWEEKLY: '2wk', MONTH: 'month' }[period];
}

/** "Daily" / "Weekly" / "Biweekly" / "Monthly". */
export function periodAdjective(period: QuotaPeriod): string {
    return { DAY: 'Daily', WEEK: 'Weekly', BIWEEKLY: 'Biweekly', MONTH: 'Monthly' }[period];
}

/** e.g. "80.0M/week". */
export function describeQuota(quota: number, period: QuotaPeriod): string {
    return `${formatCompactFans(quota)}/${periodUnit(period)}`;
}

/**
 * Label for a window, e.g. "Week 2 · days 8–14" or "Second half · days 15–31".
 * MONTH returns `monthName` as given.
 */
export function windowLabel(period: QuotaPeriod, window: PeriodWindow, monthName = 'Month'): string {
    if (period === 'DAY') return `Day ${window.start}`;
    if (period === 'MONTH') return monthName;
    const span = window.start === window.end ? `day ${window.start}` : `days ${window.start}–${window.end}`;
    if (period === 'BIWEEKLY') return `${window.index === 1 ? 'First' : 'Second'} half · ${span}`;
    const firstWeek = Math.floor((window.start - 1) / 7) + 1;
    const lastWeek = Math.floor((window.end - 1) / 7) + 1;
    const weeks = firstWeek === lastWeek ? `Week ${firstWeek}` : `Weeks ${firstWeek}–${lastWeek}`;
    return `${weeks} · ${span}`;
}

/**
 * One line on the checkpoint schedule for checkpoint periods, e.g.
 * "next check end of day 14 · 28.0M due". Null in MONTH mode, which has no
 * checkpoints, and once the month's last checkpoint has passed.
 */
export function checkpointNote(p: CircleProgress): string | null {
    if (p.period === 'MONTH') return null;
    if (p.daysRemaining === 0) return `month closed · ${formatCompactFans(p.effectiveQuota)} was due`;
    return `next check end of day ${p.nextCheckpointDay} · ${formatCompactFans(p.nextCheckpointTarget)} due`;
}

/**
 * Computes progress for every member of a circle.
 *
 * `daysElapsed` is taken from the data rather than from the wall clock: it is
 * the latest day any member has a total for. That keeps the report consistent
 * with whatever uma.moe has actually published, instead of showing an empty
 * column for a day that has not been ingested yet.
 *
 * Members who have left (see `isCurrentMember`) are dropped before anything is
 * computed: they appear nowhere and add nothing to the circle's totals.
 */
export function computeCircleProgress(series: MemberSeries[], options: QuotaOptions): CircleProgress {
    const { quota, daysInMonth } = options;
    const period = options.period ?? 'MONTH';
    const quotaDaysOffset = options.quotaDaysOffset ?? 0;

    // Only people in the circle now count; leavers vanish from every figure.
    const scraped = circleSnapshots(series.map((m) => m.dailyFans));
    const current = series.filter((m) => isCurrentMember(m.dailyFans, scraped));

    // Everything below works on fans earned in the circle, not lifetime totals.
    const month = new Map(current.map((m) => [m.viewerId, monthGains(m.dailyFans, scraped)]));
    const gainsOf = (m: MemberSeries) => month.get(m.viewerId)!;

    // Game days elapsed: the latest day any member has a snapshot for. Zero on
    // the first day of the month, when only starting values exist.
    const daysElapsed = Math.min(daysInMonth, Math.max(0, ...[...month.values()].map((g) => g.lastDay)));
    // The last complete game day: the day in progress is not, when known.
    const finishedDay = options.currentDay === undefined ? daysElapsed : Math.max(0, Math.min(daysElapsed, options.currentDay - 1));
    // Each day's rate (times 14): the quota in force that day.
    const changes = [...(options.quotaChanges ?? [])].sort((a, b) => a.fromDay - b.fromDay);
    const dayRate14: number[] = [];
    for (let day = 1; day <= daysInMonth; day += 1) {
        const entry = changes.filter((c) => c.fromDay <= day).at(-1);
        dayRate14.push(entry ? rate14(entry.quota, entry.period, daysInMonth) : rate14(quota, period, daysInMonth));
    }
    /** One day's rate, floored to whole fans. */
    const rateOn = (day: number) => Math.floor((dayRate14[Math.min(daysInMonth, Math.max(1, day)) - 1] ?? 0) / 14);
    /** Fans due over every day from 1 through `day`, regardless of membership. */
    const dueThrough = (day: number) => {
        let sum = 0;
        for (let d = 1; d <= Math.min(day, daysInMonth); d += 1) sum += dayRate14[d - 1]!;
        return Math.floor(sum / 14);
    };
    // The rate shown on reports: today's, or the last day's in a past month.
    const quotaPerDay = rateOn(options.currentDay ?? Math.max(1, daysElapsed));

    /**
     * Fans earned this month through the end of `day`: zero before day 1,
     * and held at the member's latest value past their last snapshot.
     */
    const cumulativeAt = (g: MonthGains, day: number) =>
        day < 1 || g.lastDay === 0 ? 0 : (g.gains[Math.min(day, g.lastDay) - 1] ?? 0);
    /** Days in the circle from day 1 through `day`, counting days not reached yet as in. */
    const daysInCircleThrough = (g: MonthGains, day: number) => {
        let count = 0;
        for (let d = 1; d <= Math.min(day, daysElapsed); d += 1) if (g.inCircle[d - 1]) count += 1;
        return count + Math.max(0, day - daysElapsed);
    };

    // ── Period schedule ──────────────────────────────────────────────────────
    let window: PeriodWindow;
    let checkpointDay: number;
    let nextCheckpointDay: number;
    let checkpointJustClosed: boolean;
    let daysRemaining: number;
    /** Last day judged: today in MONTH, the last finished day otherwise. */
    let judgedDay: number;
    let effectiveQuota: number;
    let nextCheckpointTarget: number;

    if (period === 'MONTH') {
        window = periodWindow(period, daysElapsed, daysInMonth);
        checkpointDay = daysElapsed;
        nextCheckpointDay = daysInMonth;
        checkpointJustClosed = true;
        // Every day not yet finished can still earn: today too when it is in
        // progress, but not a day that has already ended (a report at the
        // reset shows the day that just closed, so counting it again would
        // spread the gap over one day too many and ask for less than pace).
        daysRemaining = Math.max(0, daysInMonth - finishedDay);
        // Owed through the last finished day: the day in progress is not
        // over, so it is neither owed nor averaged yet (only on day 1, before
        // any day has finished, does today count).
        judgedDay = finishedDay > 0 ? finishedDay : daysElapsed;
        effectiveQuota = dueThrough(daysInMonth);
        nextCheckpointTarget = effectiveQuota;
    } else {
        // Days that are over. The day in progress cannot have been missed yet.
        const finished = options.currentDay === undefined ? daysElapsed : Math.min(daysElapsed, options.currentDay - 1);
        ({ last: checkpointDay, next: nextCheckpointDay } = checkpointsAround(period, finished, daysInMonth));
        checkpointJustClosed = checkpointDay > 0 && finished === checkpointDay;
        window = periodWindow(period, Math.max(1, nextCheckpointDay), daysInMonth);
        daysRemaining = Math.max(0, nextCheckpointDay - finished);
        judgedDay = Math.max(0, finished);
        // Exact division, floored once (see `rate14`), so a 14M weekly quota
        // is exactly 28M after two weeks and a 3-day stub owes 3/7 of a week.
        // A 17-day biweekly half owes 17/14 of a quota.
        effectiveQuota = dueThrough(daysInMonth);
        nextCheckpointTarget = dueThrough(nextCheckpointDay);
    }

    const members = current.map<MemberProgress>((member) => {
        const g = gainsOf(member);
        const total = cumulativeAt(g, daysElapsed);

        // Quota is owed only for days spent in the circle: a mid-month joiner
        // from their first full day, and a returning member not for the gap.
        const firstDay = g.firstDay;
        // Days in and the average count finished days, as the quota does: the
        // day in progress has a snapshot from just after the reset but almost
        // no fans yet, so counting it said "3 days" on day 2's report and cut
        // the average by a third. Before any day has finished, today counts.
        const averagedThrough = finishedDay > 0 ? finishedDay : daysElapsed;
        const dataDays = daysInCircleThrough(g, averagedThrough);
        const quotaDays = Math.max(0, daysInCircleThrough(g, judgedDay) - quotaDaysOffset);
        /**
         * Fans owed from day 1 through `day`: each day in the circle at that
         * day's rate, less the first `quotaDaysOffset` of them. Days not
         * reached yet count as in the circle.
         */
        const owedFans = (day: number) => {
            let sum = 0;
            let skip = quotaDaysOffset;
            for (let d = 1; d <= Math.min(day, daysInMonth); d += 1) {
                if (d <= daysElapsed && !g.inCircle[d - 1]) continue;
                if (skip > 0) {
                    skip -= 1;
                    continue;
                }
                sum += dayRate14[d - 1]!;
            }
            return Math.floor(sum / 14);
        };

        const expected = owedFans(judgedDay);
        // Fans and requirement over the same days. In MONTH this is `total`.
        const behind = Math.max(0, expected - cumulativeAt(g, judgedDay));
        const onPace = behind === 0;
        const avgPerDay = dataDays === 0 ? 0 : Math.floor(cumulativeAt(g, averagedThrough) / dataDays);

        let target: number;
        let needPerDay: number | null;
        if (period === 'MONTH') {
            target = effectiveQuota;
            const shortfall = Math.max(0, effectiveQuota - total);
            needPerDay = onPace || daysRemaining === 0 ? null : Math.floor(shortfall / daysRemaining);
        } else {
            target = owedFans(nextCheckpointDay);
            needPerDay = daysRemaining === 0 || total >= target ? null : Math.floor((target - total) / daysRemaining);
        }

        // Days in a row at or above each day's rate, back from the last
        // finished day. A day with no quota ends it: otherwise every day would
        // count. `loadCircleProgress` carries a streak on from last month.
        let streak = 0;
        for (let day = finishedDay; day >= 1 && rateOn(day) > 0 && g.inCircle[day - 1]; day -= 1) {
            if (cumulativeAt(g, day) - cumulativeAt(g, day - 1) < rateOn(day)) break;
            streak += 1;
        }

        const previous = cumulativeAt(g, daysElapsed - 1);
        // A cumulative series should never decrease; clamp in case it does.
        const latestDayGain = Math.max(0, cumulativeAt(g, daysElapsed) - previous);

        // Daily gains over the trailing week, from the member's first day with
        // data at the earliest.
        const recentGains: number[] = [];
        const trendStart = Math.max(firstDay || 1, daysElapsed - 6);
        for (let day = trendStart; day <= daysElapsed; day += 1) {
            recentGains.push(Math.max(0, cumulativeAt(g, day) - cumulativeAt(g, day - 1)));
        }

        return {
            viewerId: member.viewerId,
            trainerName: member.trainerName,
            total,
            expected,
            behind,
            target,
            avgPerDay,
            needPerDay,
            latestDayGain,
            finishedDayGain: finishedDay === 0 ? 0 : Math.max(0, cumulativeAt(g, finishedDay) - cumulativeAt(g, finishedDay - 1)),
            streak,
            recentGains,
            // MONTH keeps its reference-matching form; elsewhere a joiner is
            // projected over the days they will actually be in the circle.
            projectedTotal: period === 'MONTH' ? avgPerDay * daysInMonth : total + avgPerDay * (daysInMonth - daysElapsed),
            dataDays,
            quotaDays,
            onPace,
            shameScore: member.shameScore,
            // Assigned after sorting, below.
            rank: 0,
            rankChange: null,
        };
    });

    // Highest month-to-date total first, matching the reference report.
    members.sort((a, b) => b.total - a.total);

    // Yesterday's placement, for the movement arrows. Derived by re-ranking
    // rather than stored, so it stays correct even if a day was ingested late.
    const previousRanks = new Map<number, number>();
    if (daysElapsed - 1 >= 1) {
        const yesterday = current
            .map((m) => ({ viewerId: m.viewerId, total: cumulativeAt(gainsOf(m), daysElapsed - 1) }))
            .filter((m) => m.total > 0)
            .sort((a, b) => b.total - a.total);
        yesterday.forEach((m, index) => previousRanks.set(m.viewerId, index + 1));
    }

    members.forEach((member, index) => {
        member.rank = index + 1;
        const previous = previousRanks.get(member.viewerId);
        member.rankChange = previous === undefined ? null : previous - member.rank;
    });

    return {
        period,
        quota,
        windowStart: window.start,
        windowEnd: window.end,
        windowLabel: windowLabel(period, window, options.monthName),
        daysElapsed,
        finishedDay,
        daysInMonth,
        checkpointDay,
        nextCheckpointDay,
        checkpointJustClosed,
        daysRemaining,
        quotaPerDay,
        effectiveQuota,
        nextCheckpointTarget,
        members,
        totalFans: members.reduce((sum, m) => sum + m.total, 0),
        quotaTarget: members.length * effectiveQuota,
        projectedTotalFans: members.reduce((sum, m) => sum + m.projectedTotal, 0),
        onPaceCount: members.filter((m) => m.onPace).length,
    };
}

/** Formats a fan count as "80.0M", "1.5B" or a plain number below a million. */
export function formatCompactFans(value: number): string {
    if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
    if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
    return value.toLocaleString('en-US');
}

/** Formats a fan count with thousands separators, e.g. "113,157,048". */
export function formatFans(value: number): string {
    return value.toLocaleString('en-US');
}

/**
 * Formats a fan count in millions, e.g. "1531.5M".
 *
 * Circle totals reach the billions but are conventionally quoted in millions in
 * this game's community, so they are never rescaled to "B".
 */
export function formatMillionsFans(value: number): string {
    return `${(value / 1_000_000).toFixed(1)}M`;
}

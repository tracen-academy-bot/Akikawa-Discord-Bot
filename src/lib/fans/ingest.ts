import type { QuotaPeriod, TrackedCircle } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { recordReadings } from './readings';
import { getCircle, getTopCircles, isConfigured } from '../umamoe/client';
import type { UmaCircleMember } from '../umamoe/types';
import {
    computeCircleProgress,
    DAILY_FANS_LENGTH,
    daysInCalendarMonth,
    toSafeNumber,
    type CircleProgress,
    type MemberSeries,
    type QuotaChangeEntry,
} from './metrics';

/**
 * Pulls circle fan data from uma.moe into Postgres.
 *
 * Snapshots are stored one row per member per day, mirroring the API's
 * `daily_fans` array. That shape makes the sync idempotent: re-running it for a
 * day overwrites that day rather than appending a duplicate, so the job can run
 * as often as needed and can safely retry after a failure.
 */

/**
 * Where-clause fragment for clubs whose fans are tracked. Clubs and circles
 * share one table since 2026-10-04, and a club without a uma.moe circle has
 * nothing to sync or report, so every fan query spreads this in.
 */
export const TRACKED = { circleId: { not: null } } as const;

/** Cutoffs tracked for the benchmark chart. */
export const BENCHMARK_TIERS = [10, 30, 100] as const;

/** The game month advances at 02:00 JST; day bucketing follows the same clock. */
const GAME_TIMEZONE = 'Asia/Tokyo';

/** Outcome of syncing one circle. */
export interface SyncResult {
    circleId: number;
    name: string;
    membersSeen: number;
    daysWritten: number;
}

/**
 * Current game year, month and day, in the game's timezone.
 *
 * The game month starts on the 2nd JST, not the 1st (uma.moe's API: "the
 * current game month starting at the 2nd JST"). The 1st is the previous
 * month's final day and the new month's starting snapshot, so on the 1st this
 * still returns the previous month, as uma.moe does. `day` is the game day:
 * the 2nd is day 1.
 */
export function currentGameMonth(now = new Date()): { year: number; month: number; day: number } {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: GAME_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);

    const [y, m, d] = parts.split('-').map(Number);
    // One calendar day back: the 2nd becomes day 1, the 1st the previous month's last.
    const game = new Date(Date.UTC(y!, m! - 1, d! - 1));
    return { year: game.getUTCFullYear(), month: game.getUTCMonth() + 1, day: game.getUTCDate() };
}

/** One member's fields as stored, with every optional API field resolved. */
export interface MemberRecord {
    viewerId: bigint;
    trainerName: string | null;
    shameScore: number | null;
    year: number;
    month: number;
    previousCircleId: bigint | null;
    previousCircleName: string | null;
    nextMonthStart: bigint | null;
    /** Days with a non-zero cumulative total, 1-based. */
    days: { day: number; cumulativeFans: number }[];
}

/** `BigInt` for a field the API may send as a number, `null`, or not at all. */
function optionalBigInt(value: number | null | undefined): bigint | null {
    return value === null || value === undefined ? null : BigInt(value);
}

/**
 * A member who moved circles at the turn of the month (owner, 2026-12-25).
 *
 * uma.moe sends the month's starting value (index 0) as a negative number
 * when it was recorded in the member's previous circle, e.g.
 * `[-798796946, 808477242, ...]`. Negatives are dropped as "not in this
 * circle", so such a member lost their whole first day: the report started
 * them from day 1's value, one day and one day's fans short of uma.moe.
 *
 * When index 0 is negative and day 1 (index 1) is a real value no lower than
 * it, the member was in this circle from the month's first snapshot, so its
 * absolute value is their starting value. Returns `daily` with that one
 * entry made positive; anything else is returned as it is. A member who
 * joined later in the month is not touched: their values before joining
 * stay out, as before (docs/quota-math.md).
 */
export function monthStartTransfer(daily: readonly number[]): number[] {
    const start = daily[0];
    const first = daily[1];
    if (typeof start !== 'number' || typeof first !== 'number' || !(start < 0) || !(first > 0) || -start > first) return [...daily];
    return [-start, ...daily.slice(1)];
}

/**
 * Resolves one raw uma.moe member into what gets stored.
 *
 * uma.moe's spec marks no field as required, so any of them can be absent.
 * Absent and `null` are treated alike. A member without a `viewer_id` cannot
 * be keyed and is skipped (returns null) rather than failing the whole sync;
 * a missing year or month falls back to the month that was requested.
 */
export function normalizeMember(member: UmaCircleMember, fallback: { year: number; month: number }): MemberRecord | null {
    if (member.viewer_id === null || member.viewer_id === undefined) return null;

    const days = monthStartTransfer(member.daily_fans ?? [])
        .map((cumulativeFans, index) => ({ day: index + 1, cumulativeFans }))
        .filter((row) => typeof row.cumulativeFans === 'number' && row.cumulativeFans > 0);

    return {
        viewerId: BigInt(member.viewer_id),
        trainerName: member.trainer_name ?? null,
        shameScore: member.shame_score ?? null,
        year: member.year ?? fallback.year,
        month: member.month ?? fallback.month,
        previousCircleId: optionalBigInt(member.previous_circle_id),
        previousCircleName: member.previous_circle_name ?? null,
        nextMonthStart: optionalBigInt(member.next_month_start),
        days,
    };
}

/**
 * Fetches one circle and writes its members' daily totals.
 *
 * Only days with a non-zero total are written. A zero means the day has not
 * happened yet, or the member was not in the circle, and storing those would
 * make an absent member indistinguishable from one who earned nothing.
 */
export async function syncCircle(
    circle: TrackedCircle,
    month?: number,
    year?: number,
    /** False when importing a past month, so its name and rank do not overwrite today's. */
    { updateCircle = true }: { updateCircle?: boolean } = {},
): Promise<SyncResult> {
    if (circle.circleId === null) {
        throw new Error(`${circle.name} has no uma.moe circle to sync. Add one with \`/club create circle_id:\` or \`/fans circle add\`.`);
    }
    const circleId = toSafeNumber(circle.circleId);
    const response = await getCircle(circleId, month, year);

    if (!response.circle || response.circle.circle_id === undefined) {
        throw new Error(`uma.moe returned no circle for ID ${circleId}. Check the ID at uma.moe/circles.`);
    }

    const current = currentGameMonth();
    const fallback = { year: year ?? current.year, month: month ?? current.month };
    const members = (response.members ?? [])
        .map((m) => normalizeMember(m, fallback))
        .filter((m): m is MemberRecord => m !== null);

    let daysWritten = 0;

    for (const member of members) {
        const fields = {
            trainerName: member.trainerName,
            shameScore: member.shameScore,
            previousCircleId: member.previousCircleId,
            previousCircleName: member.previousCircleName,
            nextMonthStart: member.nextMonthStart,
        };

        for (const row of member.days) {
            await prisma.fanSnapshot.upsert({
                where: {
                    trackedCircleId_viewerId_year_month_day: {
                        trackedCircleId: circle.id,
                        viewerId: member.viewerId,
                        year: member.year,
                        month: member.month,
                        day: row.day,
                    },
                },
                create: {
                    trackedCircleId: circle.id,
                    viewerId: member.viewerId,
                    year: member.year,
                    month: member.month,
                    day: row.day,
                    cumulativeFans: BigInt(row.cumulativeFans),
                    ...fields,
                },
                update: { cumulativeFans: BigInt(row.cumulativeFans), ...fields },
            });
            daysWritten += 1;
        }
    }

    // Each member's newest lifetime total, for "last 24h" in reports. Only
    // a sync of the current month sees today's numbers.
    if (fallback.year === current.year && fallback.month === current.month) {
        const totals = members.flatMap((m) => {
            const latest = m.days.reduce<{ day: number; cumulativeFans: number } | null>((a, b) => (!a || b.day > a.day ? b : a), null);
            return latest ? [{ viewerId: m.viewerId, total: latest.cumulativeFans }] : [];
        });
        await recordReadings(circle.id, totals);
    }

    const name = response.circle.name ?? circle.name;
    if (updateCircle) {
        await prisma.trackedCircle.update({
            where: { id: circle.id },
            data: {
                name,
                monthlyRank: response.circle.monthly_rank ?? null,
                monthlyPoints: response.circle.monthly_point == null ? null : BigInt(response.circle.monthly_point),
                lastSyncedAt: new Date(),
            },
        });
    }

    return { circleId, name, membersSeen: members.length, daysWritten };
}

/**
 * After a new tracked circle's first sync, folds it into an existing club of
 * the same name that has no uma.moe circle yet, so adding tracking for a club
 * created with `/club create` does not make a second club.
 *
 * The match is the synced uma.moe name against club names, ignoring case, and
 * only when exactly one untracked club has it. The new row's snapshots move to
 * the club, the new row is removed, and the club takes its circle ID and
 * tracking settings, in one transaction.
 *
 * @returns The row that now tracks the circle: the club, or `circle` itself
 *          when there was nothing to fold into.
 */
export async function adoptUntrackedClub(circle: TrackedCircle): Promise<TrackedCircle> {
    const fresh = await prisma.trackedCircle.findUniqueOrThrow({ where: { id: circle.id } });
    const clubs = await prisma.trackedCircle.findMany({
        where: { guildId: fresh.guildId, circleId: null, name: { equals: fresh.name, mode: 'insensitive' }, NOT: { id: fresh.id } },
    });
    if (clubs.length !== 1) return fresh;
    const club = clubs[0]!;

    const [, , adopted] = await prisma.$transaction([
        prisma.fanSnapshot.updateMany({ where: { trackedCircleId: fresh.id }, data: { trackedCircleId: club.id } }),
        // Removed before the club takes the circle ID, which must stay unique.
        prisma.trackedCircle.delete({ where: { id: fresh.id } }),
        prisma.trackedCircle.update({
            where: { id: club.id },
            data: {
                circleId: fresh.circleId,
                name: fresh.name,
                quota: fresh.quota,
                quotaPeriod: fresh.quotaPeriod,
                monthlyRank: fresh.monthlyRank,
                monthlyPoints: fresh.monthlyPoints,
                lastSyncedAt: fresh.lastSyncedAt,
                active: true,
            },
        }),
    ]);
    return adopted;
}

/** How many past months a backfill reaches back, at most. */
export const BACKFILL_MONTHS = 12;

/** The game month `back` months before the given one. */
export function monthsBefore(year: number, month: number, back: number): { year: number; month: number } {
    const d = new Date(Date.UTC(year, month - 1 - back, 1));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/**
 * Imports a circle's past months from uma.moe, newest first, stopping at the
 * first month with no members (the circle did not exist yet, or uma.moe keeps
 * no older history) or after BACKFILL_MONTHS. Snapshot writes are upserts, so
 * running it twice is harmless.
 *
 * @returns The months imported, as "YYYY-MM".
 */
export async function backfillCircle(circle: TrackedCircle, maxMonths = BACKFILL_MONTHS): Promise<string[]> {
    const { year, month } = currentGameMonth();
    const imported: string[] = [];
    for (let back = 1; back <= maxMonths; back += 1) {
        const target = monthsBefore(year, month, back);
        const result = await syncCircle(circle, target.month, target.year, { updateCircle: false });
        if (result.membersSeen === 0) break;
        imported.push(`${target.year}-${String(target.month).padStart(2, '0')}`);
    }
    return imported;
}

/**
 * Runs `backfillCircle` once per circle, ever. The marker is written before
 * the work so a crash or restart cannot start a second import alongside the
 * first; a failed import records its error and can be retried by deleting
 * the `backfill:<id>` JobRun row. Never throws.
 */
export async function backfillOnce(circle: TrackedCircle): Promise<void> {
    const id = `backfill:${circle.id}`;
    try {
        // Creating the marker is the lock: if two callers race (the hourly job
        // and an add-circle request), the second create fails and that caller
        // backs off. Callers fire this without awaiting, so it must not throw.
        await prisma.jobRun.create({ data: { id, lastRunAt: new Date(), note: 'started' } });
    } catch {
        return;
    }
    try {
        const months = await backfillCircle(circle);
        await prisma.jobRun.update({ where: { id }, data: { note: `imported ${months.length}: ${months.join(' ') || 'none'}` } });
        console.log(`Backfilled ${circle.name}: ${months.length} past month(s).`);
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await prisma.jobRun.update({ where: { id }, data: { note: `failed: ${message}` } });
        console.error(`Backfill for ${circle.name} failed:`, message);
    }
}

/** Syncs every active tracked circle. Individual failures do not stop the run. */
export async function syncAllCircles(): Promise<{ results: SyncResult[]; errors: string[] }> {
    const circles = await prisma.trackedCircle.findMany({ where: { active: true, ...TRACKED } });
    const results: SyncResult[] = [];
    const errors: string[] = [];

    for (const circle of circles) {
        try {
            results.push(await syncCircle(circle));
        } catch (e) {
            errors.push(`${circle.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    return { results, errors };
}

/**
 * Records today's fans-per-member-per-day at each benchmark cutoff.
 *
 * uma.moe publishes only current circle totals, never their history, so this
 * chart is built from snapshots the bot accumulates. History therefore begins
 * at the first successful sync rather than at the start of the month.
 */
export async function syncBenchmark(): Promise<{ tier: number; entry: number; average: number }[]> {
    const { year, month, day } = currentGameMonth();
    const deepest = Math.max(...BENCHMARK_TIERS);
    const circles = await getTopCircles(deepest);

    // Fans per member per day. Circles with no members or no points cannot
    // contribute a meaningful rate and are dropped rather than counted as zero.
    const rates = circles
        .map((c) => {
            const points = c.monthly_point ?? 0;
            const members = c.member_count ?? 0;
            if (points <= 0 || members <= 0) return null;
            return Math.floor(points / members / day);
        })
        .filter((rate): rate is number => rate !== null);

    const written: { tier: number; entry: number; average: number }[] = [];

    for (const tier of BENCHMARK_TIERS) {
        if (rates.length < tier) continue;

        const slice = rates.slice(0, tier);
        // "Entry" is the value on the cutoff itself: what it takes to be tier-th.
        const entry = slice[tier - 1]!;
        const average = Math.floor(slice.reduce((sum, r) => sum + r, 0) / tier);

        await prisma.benchmarkSnapshot.upsert({
            where: { year_month_day_tier: { year, month, day, tier } },
            create: { year, month, day, tier, entryValue: BigInt(entry), avgValue: BigInt(average) },
            update: { entryValue: BigInt(entry), avgValue: BigInt(average) },
        });

        written.push({ tier, entry, average });
    }

    return written;
}

/** Orders (year, month) pairs: year 0 is the baseline before any change. */
const monthKey = (year: number, month: number) => year * 12 + month;

/**
 * The quotas in force through one month of a club, for `computeCircleProgress`:
 * whichever applied when the month began (from day 1), then each change made
 * during it. Undefined when no change was ever recorded, so the club's
 * current quota holds.
 */
export async function quotaChangesFor(circleId: string, year: number, month: number): Promise<QuotaChangeEntry[] | undefined> {
    const rows = await prisma.quotaChange.findMany({
        where: { trackedCircleId: circleId },
        orderBy: [{ year: 'asc' }, { month: 'asc' }, { day: 'asc' }],
    });
    if (rows.length === 0) return undefined;
    const target = monthKey(year, month);
    const entries: QuotaChangeEntry[] = [];
    const before = rows.filter((r) => monthKey(r.year, r.month) < target).at(-1);
    const startsOwn = rows.some((r) => monthKey(r.year, r.month) === target && r.day === 1);
    if (before && !startsOwn) entries.push({ fromDay: 1, quota: toSafeNumber(before.quota), period: before.period });
    for (const r of rows) if (monthKey(r.year, r.month) === target) entries.push({ fromDay: r.day, quota: toSafeNumber(r.quota), period: r.period });
    return entries.length > 0 ? entries : undefined;
}

/**
 * Records a club's new quota from `fromDay` of the game month in progress
 * (1 for the whole month). Changes made later in the month are dropped: this
 * one replaces them. The first change for a club also records the quota it
 * replaces, as year 0, so the days and months before it keep that quota.
 *
 * @param previous The club's quota and period before this change.
 */
export async function recordQuotaChange(
    circleId: string,
    previous: { quota: bigint; period: QuotaPeriod },
    next: { quota: bigint; period: QuotaPeriod },
    fromDay: number,
    now = new Date(),
): Promise<void> {
    const { year, month } = currentGameMonth(now);
    const existing = await prisma.quotaChange.count({ where: { trackedCircleId: circleId } });
    await prisma.$transaction([
        ...(existing === 0
            ? [prisma.quotaChange.create({ data: { trackedCircleId: circleId, year: 0, month: 1, day: 1, quota: previous.quota, period: previous.period } })]
            : []),
        prisma.quotaChange.deleteMany({ where: { trackedCircleId: circleId, year, month, day: { gte: fromDay } } }),
        prisma.quotaChange.deleteMany({ where: { trackedCircleId: circleId, OR: [{ year: { gt: year } }, { year, month: { gt: month } }] } }),
        prisma.quotaChange.create({ data: { trackedCircleId: circleId, year, month, day: fromDay, quota: next.quota, period: next.period } }),
    ]);
}

/** How many months back a streak may be carried. */
const STREAK_CARRY_MONTHS = 12;

/**
 * Rebuilds a circle's progress from stored snapshots.
 *
 * Reads from the database rather than calling the API, so reports stay fast and
 * keep working during a uma.moe outage. Returns null when nothing has been
 * ingested for that month yet.
 */
export async function loadCircleProgress(
    circle: TrackedCircle,
    year: number,
    month: number,
    quotaDaysOffset = 0,
    carryMonths = STREAK_CARRY_MONTHS,
): Promise<CircleProgress | null> {
    const snapshots = await prisma.fanSnapshot.findMany({
        where: { trackedCircleId: circle.id, year, month },
        orderBy: [{ viewerId: 'asc' }, { day: 'asc' }],
    });

    if (snapshots.length === 0) return null;

    const now = currentGameMonth();
    const byViewer = new Map<string, MemberSeries>();

    for (const snapshot of snapshots) {
        const key = snapshot.viewerId.toString();
        let series = byViewer.get(key);
        if (!series) {
            series = {
                viewerId: toSafeNumber(snapshot.viewerId),
                trainerName: snapshot.trainerName ?? key,
                dailyFans: new Array<number>(DAILY_FANS_LENGTH).fill(0),
                shameScore: snapshot.shameScore,
            };
            byViewer.set(key, series);
        }
        series.dailyFans[snapshot.day - 1] = toSafeNumber(snapshot.cumulativeFans);
        // The latest row wins for name and shame score.
        if (snapshot.trainerName) series.trainerName = snapshot.trainerName;
        if (snapshot.shameScore !== null) series.shameScore = snapshot.shameScore;
    }

    const progress = computeCircleProgress([...byViewer.values()], {
        quotaChanges: await quotaChangesFor(circle.id, year, month),
        quota: toSafeNumber(circle.quota),
        period: circle.quotaPeriod,
        monthName: new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }),
        daysInMonth: daysInCalendarMonth(year, month),
        quotaDaysOffset,
        // In the current month today is not over, so its checkpoint is still open.
        ...(year === now.year && month === now.month ? { currentDay: now.day } : {}),
    });
    await carryStreaks(circle, year, month, quotaDaysOffset, carryMonths, progress);
    return progress;
}

/**
 * Carries streaks over from last month. A streak that reaches back to day 1
 * (or, before any day of this month has finished, every member's) goes on
 * with the streak the member ended last month on, when last month's data
 * runs to its last day; that streak was carried the same way, up to
 * `STREAK_CARRY_MONTHS` months back. Each month's days are judged at that
 * month's own rates.
 */
async function carryStreaks(circle: TrackedCircle, year: number, month: number, quotaDaysOffset: number, carryMonths: number, progress: CircleProgress) {
    if (carryMonths <= 0) return;
    const start = progress.finishedDay;
    const carrying = progress.members.filter((m) => (start === 0 ? true : m.streak === start));
    if (carrying.length === 0) return;
    const prev = monthsBefore(year, month, 1);
    const last = await loadCircleProgress(circle, prev.year, prev.month, quotaDaysOffset, carryMonths - 1);
    // A missing last day breaks the run rather than bridging it.
    if (!last || last.finishedDay < last.daysInMonth) return;
    const ended = new Map(last.members.map((m) => [m.viewerId, m.streak]));
    for (const m of carrying) m.streak += ended.get(m.viewerId) ?? 0;
}

/** Benchmark history for the chart, oldest first. */
export async function loadBenchmarkHistory(days = 14): Promise<
    { day: number; month: number; tiers: Record<number, { entry: number; average: number }> }[]
> {
    // The newest rows, put back in date order: oldest-first with `take`
    // would keep the first days ever recorded and never show a new one.
    const rows = (
        await prisma.benchmarkSnapshot.findMany({
            orderBy: [{ year: 'desc' }, { month: 'desc' }, { day: 'desc' }],
            take: days * BENCHMARK_TIERS.length,
        })
    ).reverse();

    const byDate = new Map<string, { day: number; month: number; tiers: Record<number, { entry: number; average: number }> }>();

    for (const row of rows) {
        const key = `${row.year}-${row.month}-${row.day}`;
        let entry = byDate.get(key);
        if (!entry) {
            entry = { day: row.day, month: row.month, tiers: {} };
            byDate.set(key, entry);
        }
        entry.tiers[row.tier] = {
            entry: toSafeNumber(row.entryValue),
            average: toSafeNumber(row.avgValue),
        };
    }

    return [...byDate.values()].slice(-days);
}

/** True when a uma.moe key is present, so callers can explain the gap. */
export const hasApiKey = isConfigured;

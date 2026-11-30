/**
 * Rebuilds past days of the rank cutoffs (`CutoffReading`) from uma.moe.
 *
 * uma.moe ranks circles only as they stand now: its list ignores a month,
 * and keeps no daily history of the ranking. It does keep each circle's
 * members' daily fan totals for any month (`/circles?month=&year=`), and a
 * circle's monthly points are its members' fans earned that month: on
 * 2026-11-30 the sum matched uma.moe's points for the rank-500 circle to
 * within 0.07% at three moments (now, yesterday, live). So a day's ranking
 * can be rebuilt by summing each circle's members through that day and
 * sorting; the cutoff is the circle at that place.
 *
 * Only circles fetched can be ranked, so the band fetched is wide: the
 * current top `depth` (about 1.3 times the deepest cutoff). Ranks churn a
 * lot (circles now around 3000th were 1438th to 6054th a month before), but
 * places near a cutoff are only 0.3M to 0.5M points apart, so a circle
 * missed above a cutoff moves it by that much, well under 0.1%.
 *
 * - This month: every circle in the current top `depth`.
 * - Last month: those whose `last_month_rank` is within `depth`, fetched
 *   for last month. uma.moe's exact final points at each cutoff
 *   (`last_month_point` of the circle whose `last_month_rank` is the
 *   cutoff) replace the rebuilt last day when that circle is in the band.
 * - Older months have no ranking to pick circles by, and are not rebuilt.
 *
 * Readings already stored are kept: they were read straight from uma.moe.
 *
 * Not run by the bot: the last 7 days come from the band around each
 * cutoff on every refresh (`bandPointsByDay`), at no extra cost. This is for
 * a whole month, by hand: `npm run cutoff-history`.
 */

import { prisma } from '../../db/prisma';
import { UmaMoeError, getCircle, get as umaGet } from '../umamoe/client';
import type { UmaCircle } from '../umamoe/types';
import { CUTOFF_BY_RANK, circlePointsByDay } from './cutoff';

export { circlePointsByDay };
import { currentGameMonth, monthsBefore } from './ingest';

/** How deep into the current ranking to fetch, as a multiple of the deepest cutoff. */
export const HISTORY_DEPTH_FACTOR = 1.3;
/**
 * Time between requests. uma.moe answered a burst of a few hundred requests
 * with 429 and `Retry-After: 300` (2026-11-30), which points to roughly one
 * request a second sustained; half that leaves room for the bot's own syncs.
 * About 7,000 requests, so a full rebuild takes about four hours.
 */
export const HISTORY_INTERVAL_MS = 2000;
/** How long to back off after a 429, as uma.moe's `Retry-After` asked. */
export const RATE_LIMIT_WAIT_MS = 300_000;
/** 429s in a row on one request before giving up on it. */
const RATE_LIMIT_TRIES = 4;
/**
 * How deep the current ranking is scanned for last month's circles, as a
 * multiple of the deepest cutoff. Ranks churn: a circle in last month's top
 * 3900 may sit far lower now. A page holds 100, so this is cheap.
 */
export const HISTORY_SCAN_FACTOR = 4;

/** The cutoffs, smallest first. */
function cutoffs(): number[] {
    return [...new Set(Object.values(CUTOFF_BY_RANK))].sort((a, b) => a - b);
}

/**
 * Each cutoff's points on each day, from every fetched circle's points by
 * day: on day d, the cutoff-th highest among the circles with data that day.
 */
export function cutoffsByDay(circles: number[][], wanted = cutoffs()): { day: number; cutoff: number; points: number }[] {
    const lastDay = Math.max(0, ...circles.map((c) => c.length));
    const out: { day: number; cutoff: number; points: number }[] = [];
    for (let day = 1; day <= lastDay; day += 1) {
        const sorted = circles
            .filter((c) => c.length >= day)
            .map((c) => c[day - 1]!)
            .sort((a, b) => b - a);
        for (const cutoff of wanted) if (sorted.length >= cutoff) out.push({ day, cutoff, points: sorted[cutoff - 1]! });
    }
    return out;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One uma.moe request, paced: at least `interval` after the last one, and
 * after a 429 a wait of `RATE_LIMIT_WAIT_MS` before trying again.
 */
function pacer(interval: number, log: (line: string) => void) {
    let last = 0;
    return async <T>(request: () => Promise<T>): Promise<T> => {
        for (let attempt = 1; ; attempt += 1) {
            const wait = last + interval - Date.now();
            if (wait > 0) await sleep(wait);
            last = Date.now();
            try {
                return await request();
            } catch (e) {
                if (!(e instanceof UmaMoeError && e.status === 429) || attempt >= RATE_LIMIT_TRIES) throw e;
                log(`rate limited; waiting ${RATE_LIMIT_WAIT_MS / 60_000} minutes`);
                await sleep(RATE_LIMIT_WAIT_MS);
            }
        }
    };
}

/**
 * The current ranking, a page of 100 at a time: at least `depth` circles,
 * then on until every one of last month's top `depth` has been seen (by
 * `last_month_rank`) or `scan` circles have been read.
 */
async function currentRanking(depth: number, scan: number, paced: <T>(request: () => Promise<T>) => Promise<T>): Promise<UmaCircle[]> {
    const circles: UmaCircle[] = [];
    const lastMonthSeen = new Set<number>();
    for (let page = 0; circles.length < scan && (circles.length < depth || lastMonthSeen.size < depth); page += 1) {
        const response = await paced(() =>
            umaGet<{ circles?: UmaCircle[] }>('/api/v4/circles/list', { limit: 100, page, sort_by: 'monthly_point', sort_dir: 'desc' }),
        );
        const batch = response.circles ?? [];
        circles.push(...batch);
        for (const c of batch) if (c.last_month_rank && c.last_month_rank <= depth) lastMonthSeen.add(c.last_month_rank);
        if (batch.length < 100) break;
    }
    return circles;
}

/** What one month's rebuild found. */
export interface MonthRebuild {
    year: number;
    month: number;
    circles: number;
    failed: number;
    readings: { day: number; cutoff: number; points: number }[];
    /** Rebuilt against uma.moe's exact points, where uma.moe gives them. */
    checks: { day: number; cutoff: number; rebuilt: number; exact: number }[];
}

/**
 * Rebuilds this month's and last month's cutoffs by day. Does not store
 * anything: see `storeRebuild`.
 */
export async function rebuildCutoffHistory(
    options: { depth?: number; scanFactor?: number; intervalMs?: number; now?: Date; log?: (line: string) => void } = {},
): Promise<MonthRebuild[]> {
    const log = options.log ?? (() => undefined);
    const wanted = cutoffs();
    const depth = options.depth ?? Math.ceil(Math.max(...wanted) * HISTORY_DEPTH_FACTOR);
    const paced = pacer(options.intervalMs ?? HISTORY_INTERVAL_MS, log);
    const game = currentGameMonth(options.now);
    const prev = monthsBefore(game.year, game.month, 1);

    const scanned = await currentRanking(depth, Math.ceil(Math.max(...wanted) * (options.scanFactor ?? HISTORY_SCAN_FACTOR)), paced);
    const ranking = scanned.slice(0, depth);
    const lastMonth = scanned.filter((c) => (c.last_month_rank ?? 0) > 0 && c.last_month_rank! <= depth);
    log(`ranking: ${scanned.length} circles read; this month's top ${ranking.length}; last month's top ${depth}: ${lastMonth.length} found`);
    // Last month's places above each cutoff that the scan did not find: each
    // one lowers that cutoff's rebuilt points by about one place.
    for (const cutoff of wanted) {
        const found = lastMonth.filter((c) => c.last_month_rank! <= cutoff).length;
        log(`last month T${cutoff}: ${found}/${cutoff} of the places above it found`);
    }
    const months = [
        { ...game, circles: ranking },
        { ...prev, day: 0, circles: lastMonth },
    ];

    const results: MonthRebuild[] = [];
    for (const target of months) {
        const byDay: number[][] = [];
        let failed = 0;
        let done = 0;
        for (const circle of target.circles) {
            try {
                const response = await paced(() => getCircle(circle.circle_id!, target.month, target.year));
                const points = circlePointsByDay((response.members ?? []).map((m) => m.daily_fans ?? []));
                if (points.length > 0) byDay.push(points);
            } catch (e) {
                failed += 1;
                // The first few reasons, so a run that goes wrong says why.
                if (failed <= 3) log(`${target.year}-${target.month}: circle ${circle.circle_id} failed: ${e instanceof Error ? e.message : e}`);
            }
            done += 1;
            if (done % 250 === 0) log(`${target.year}-${target.month}: ${done}/${target.circles.length}`);
        }
        const readings = cutoffsByDay(byDay, wanted);

        // Checks against uma.moe's exact figures.
        const checks: MonthRebuild['checks'] = [];
        const exactAt = (cutoff: number) =>
            target === months[0]
                ? ranking[cutoff - 1]?.monthly_point ?? null
                : ranking.find((c) => c.last_month_rank === cutoff)?.last_month_point ?? null;
        // This month's points are through the day before the one in progress.
        const exactDay = target === months[0] ? game.day - 1 : Math.max(0, ...readings.map((r) => r.day));
        for (const cutoff of wanted) {
            const exact = exactAt(cutoff);
            const rebuilt = readings.find((r) => r.day === exactDay && r.cutoff === cutoff);
            if (exact !== null && exact !== undefined && rebuilt) {
                checks.push({ day: exactDay, cutoff, rebuilt: rebuilt.points, exact });
                // Last month's end is known exactly: use it.
                if (target !== months[0]) rebuilt.points = exact;
            }
        }
        // This month's day in progress has only part of its fans.
        const finished = target === months[0] ? readings.filter((r) => r.day < game.day) : readings;
        results.push({ year: target.year, month: target.month, circles: byDay.length, failed, readings: finished, checks });
        log(`${target.year}-${target.month}: ${byDay.length} circles, ${failed} failed, ${finished.length} readings`);
    }
    return results;
}

/** Stores rebuilt readings, keeping any already stored. Returns how many were added. */
export async function storeRebuild(months: MonthRebuild[]): Promise<number> {
    let added = 0;
    for (const m of months) {
        const result = await prisma.cutoffReading.createMany({
            data: m.readings.map((r) => ({ year: m.year, month: m.month, day: r.day, cutoff: r.cutoff, points: BigInt(r.points) })),
            skipDuplicates: true,
        });
        added += result.count;
    }
    return added;
}

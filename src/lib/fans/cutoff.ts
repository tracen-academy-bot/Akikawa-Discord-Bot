import type { ClubRank } from '@prisma/client';
import { getCircle, getCirclesAtRanks } from '../umamoe/client';
import type { UmaCircleMember } from '../umamoe/types';
import { circleSnapshots, latestSnapshot, monthGains } from './metrics';
import { currentGameMonth, monthsBefore } from './ingest';
import { prisma } from '../../db/prisma';

/**
 * What each expected rank is up against: fans per member per day over the
 * last 7 completed game days, for the circles ranked around that rank's
 * cutoff by monthly points on uma.moe. Shown under each expected rank in
 * `/club admin`, and with the quota `/club fancount` sets.
 *
 * The cutoffs, as the club set them on 2026-10-05: S+ is top 30, S top 100,
 * A+ top 500, A top 1000, B+ top 3000. Casual has none.
 *
 * One circle sitting exactly on a cutoff is noisy, so each figure pools a
 * band around it: 10% either side, but never more than 50 places (27 to 33
 * for T30, 90 to 110 for T100, 950 to 1050 for T1000, 2950 to 3050 for
 * T3000), except where `CUTOFF_RADIUS` sets it (475 to 525 for T500, as the
 * club chose). At most 11 evenly spaced places in a band are sampled, to keep
 * uma.moe requests down (about 60 for all five cutoffs).
 *
 * A day's figure is the fans all sampled circles' members earned that game
 * day, divided by how many members were in their circle all day, by the same
 * rules the club reports use (`monthGains`): a member counts only on days
 * they were in the circle, and a day either side of a skipped uma.moe scrape
 * is left out of that circle's figures rather than shown as nothing and then
 * double. Pooling (rather than averaging each circle's figure) keeps a small
 * circle from counting as much as a full one. The 7 days run back into last
 * month near the start of a month.
 *
 * These are the circles in the band now, not whichever were there on each
 * day; uma.moe's list only ranks the present. Opening a form must not wait on
 * uma.moe (Discord allows 3 seconds), so the figures are worked out by the
 * fan scheduler and kept in memory.
 */

/** Each expected rank's cutoff: the ranking place it means being within. */
export const CUTOFF_BY_RANK: Partial<Record<ClubRank, number>> = {
    S_PLUS: 30,
    S: 100,
    A_PLUS: 500,
    A: 1000,
    B_PLUS: 3000,
};
/** How far either side of a cutoff its band reaches, as a share of it... */
export const CUTOFF_BAND = 0.1;
/** ...but never more places than this either side. */
export const CUTOFF_MAX_RADIUS = 50;
/** Bands set by hand, as places either side, overriding the rule above. */
export const CUTOFF_RADIUS: Record<number, number> = { 500: 25 };
/** Most places sampled in a band. */
export const CUTOFF_SAMPLES = 11;
/** How many completed game days to show. */
export const CUTOFF_DAYS = 7;
/** How old the figures may get before the hourly sync works them out again. */
export const CUTOFF_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** One game day's figure. */
export interface CutoffDay {
    year: number;
    month: number;
    day: number;
    /** Fans earned that day per member in their circle all day. */
    perMember: number;
    /** Members counted, across the sampled circles. */
    members: number;
}

/** The figures as last worked out. */
export interface CutoffSeries {
    rank: number;
    /** The band's first and last place. */
    from: number;
    to: number;
    /** Circles that contributed. */
    circles: number;
    /** Oldest first, at most `CUTOFF_DAYS`. */
    days: CutoffDay[];
    /**
     * Monthly points of the circle exactly at the cutoff place, for the rank
     * band on reports. Null when that place was missing; absent in figures
     * made before this was kept.
     */
    points?: number | null;
    computedAt: Date;
}

/** The figures as last worked out, by cutoff. */
const latest = new Map<number, CutoffSeries>();
/** When every cutoff was last attempted, whether or not each succeeded. */
let lastRefreshAt: Date | null = null;

/** A cutoff's figures as last worked out, or null before its first run succeeds. */
export function currentCutoff(cutoff: number): CutoffSeries | null {
    return latest.get(cutoff) ?? null;
}

/** The figures for an expected rank's cutoff; null for Casual, no rank, or none yet. */
export function cutoffForRank(rank: ClubRank | null): CutoffSeries | null {
    const cutoff = rank ? CUTOFF_BY_RANK[rank] : undefined;
    return cutoff ? currentCutoff(cutoff) : null;
}

/** Replaces all kept figures. For tests. */
export function setCutoffsForTest(series: CutoffSeries[]): void {
    latest.clear();
    lastRefreshAt = null;
    for (const s of series) latest.set(s.rank, s);
}

/**
 * The places sampled for a cutoff: up to `samples` evenly spaced across its
 * band, ends included. T1000 gives 950, 960, ..., 1050; T30 every place from
 * 27 to 33.
 */
export function bandRanks(rank: number, band = CUTOFF_BAND, samples = CUTOFF_SAMPLES, maxRadius = CUTOFF_MAX_RADIUS): number[] {
    const radius = CUTOFF_RADIUS[rank] ?? Math.min(Math.round(rank * band), maxRadius);
    const from = Math.max(1, rank - radius);
    const to = rank + radius;
    const span = to - from;
    if (span + 1 <= samples) return Array.from({ length: span + 1 }, (_, i) => from + i);
    return [...new Set(Array.from({ length: samples }, (_, i) => from + Math.round((span * i) / (samples - 1))))];
}

/**
 * Fans earned and members counted for each completed game day of one
 * circle's month, from its members' `daily_fans` (index 0 the month's
 * start, index d the end of game day d). Days next to a skipped scrape, and
 * days with nobody in the circle, are left out.
 */
export function dailyTotals(raws: number[][]): { day: number; total: number; members: number }[] {
    const scraped = circleSnapshots(raws);
    const last = latestSnapshot(scraped);
    const series = raws.map((raw) => monthGains(raw, scraped));
    const out: { day: number; total: number; members: number }[] = [];
    for (let day = 1; day <= last; day += 1) {
        // A skipped scrape at either end makes the day read as 0 or as two days.
        if (!scraped[day] || !scraped[day - 1]) continue;
        let total = 0;
        let members = 0;
        for (const member of series) {
            if (!member.inCircle[day - 1]) continue;
            total += (member.gains[day - 1] ?? 0) - (day >= 2 ? member.gains[day - 2] ?? 0 : 0);
            members += 1;
        }
        if (members > 0) out.push({ day, total, members });
    }
    return out;
}

/** One circle's figures, per member: `dailyTotals` divided out. */
export function dailyPerMember(raws: number[][]): { day: number; perMember: number; members: number }[] {
    return dailyTotals(raws).map((d) => ({ day: d.day, perMember: Math.round(d.total / d.members), members: d.members }));
}

/**
 * One circle's monthly points through the end of each game day: index d-1
 * is through day d, for d = 1 to the circle's latest snapshot. A day uma.moe
 * did not scrape is interpolated from the days either side, so a gap does
 * not drop the circle down that day's ranking.
 */
export function circlePointsByDay(raws: number[][]): number[] {
    const scraped = circleSnapshots(raws);
    const last = scraped.lastIndexOf(true);
    if (last < 1) return [];
    const members = raws.map((raw) => monthGains(raw, scraped));
    const at = (day: number) =>
        members.reduce((sum, g) => (g.lastDay === 0 ? sum : sum + (g.gains[Math.min(day, g.lastDay) - 1] ?? 0)), 0);
    const points: (number | null)[] = [];
    for (let day = 1; day <= last; day += 1) points.push(scraped[day] ? at(day) : null);
    // Fill gaps linearly between known days; a gap before any known day counts from 0.
    for (let i = 0; i < points.length; i += 1) {
        if (points[i] !== null) continue;
        let j = i;
        while (j < points.length && points[j] === null) j += 1;
        const before = i === 0 ? 0 : points[i - 1]!;
        const after = j < points.length ? points[j]! : before;
        for (let k = i; k < j; k += 1) points[k] = Math.round(before + ((after - before) * (k - i + 1)) / (j - i + 1));
    }
    return points as number[];
}

/** The members' `daily_fans`, for `dailyTotals`. */
function raws(members: UmaCircleMember[] | undefined): number[][] {
    return (members ?? []).map((m) => m.daily_fans ?? []);
}

/**
 * Samples the band around one cutoff and works out the last `CUTOFF_DAYS`
 * days, keeping the result for `currentCutoff`.
 */
export async function refreshCutoff(cutoff: number, now = new Date()): Promise<CutoffSeries> {
    const places = bandRanks(cutoff);
    const ranked = await getCirclesAtRanks(places);
    const circles = [...ranked.values()].filter((c) => c.circle_id);
    if (circles.length === 0) throw new Error(`uma.moe has no circles ranked ${places[0]} to ${places.at(-1)}`);

    const { year, month, day: today } = currentGameMonth(now);
    const prev = monthsBefore(year, month, 1);
    // Pooled per game day, keyed "year-month-day".
    const pooled = new Map<string, { year: number; month: number; day: number; total: number; members: number }>();
    const add = (y: number, m: number, rows: { day: number; total: number; members: number }[]) => {
        for (const r of rows) {
            const key = `${y}-${m}-${r.day}`;
            const into = pooled.get(key) ?? { year: y, month: m, day: r.day, total: 0, members: 0 };
            into.total += r.total;
            into.members += r.members;
            pooled.set(key, into);
        }
    };

    // Each sampled circle's points by day, keyed "year-month", for the band's
    // readings below.
    const pointsByMonth = new Map<string, number[][]>();
    const keepPoints = (y: number, m: number, members: UmaCircleMember[] | undefined) => {
        const key = `${y}-${m}`;
        pointsByMonth.set(key, [...(pointsByMonth.get(key) ?? []), circlePointsByDay(raws(members))]);
    };

    let contributed = 0;
    for (const circle of circles) {
        const id = circle.circle_id!;
        const current = (await getCircle(id, month, year)).members;
        const thisMonth = dailyTotals(raws(current));
        add(year, month, thisMonth);
        keepPoints(year, month, current);
        if (thisMonth.filter((d) => d.day < today).length < CUTOFF_DAYS) {
            const before = (await getCircle(id, prev.month, prev.year)).members;
            add(prev.year, prev.month, dailyTotals(raws(before)));
            keepPoints(prev.year, prev.month, before);
        }
        contributed += 1;
    }

    // The day in progress is not over: its fans so far would read as a bad day.
    const days = [...pooled.values()]
        .filter((d) => !(d.year === year && d.month === month && d.day >= today))
        .sort((a, b) => a.year - b.year || a.month - b.month || a.day - b.day)
        .map((d) => ({ year: d.year, month: d.month, day: d.day, perMember: Math.round(d.total / d.members), members: d.members }));

    const series: CutoffSeries = {
        rank: cutoff,
        from: places[0]!,
        to: places.at(-1)!,
        circles: contributed,
        days: days.slice(-CUTOFF_DAYS),
        points: ranked.get(cutoff)?.monthly_point ?? null,
        computedAt: now,
    };
    latest.set(cutoff, series);
    if (series.points !== null && series.points !== undefined) await recordCutoffPoints(cutoff, series.points, now);
    await recordBandPoints(cutoff, bandPointsByDay(series.days, pointsByMonth));
    return series;
}

/**
 * The cutoff's points on each of `days`, from the band sampled around it: on
 * each day, the median of the sampled circles' points through that day. The
 * band is centred on the cutoff, so its middle circle stands for it. These
 * are the circles in the band now, but over a week ranks barely move, and
 * places near a cutoff are only 0.3M to 0.5M points apart.
 */
export function bandPointsByDay(
    days: { year: number; month: number; day: number }[],
    pointsByMonth: Map<string, number[][]>,
): { year: number; month: number; day: number; points: number }[] {
    const out: { year: number; month: number; day: number; points: number }[] = [];
    for (const d of days) {
        const values = (pointsByMonth.get(`${d.year}-${d.month}`) ?? [])
            .filter((c) => c.length >= d.day)
            .map((c) => c[d.day - 1]!)
            .sort((a, b) => a - b);
        if (values.length === 0) continue;
        const mid = Math.floor(values.length / 2);
        const median = values.length % 2 === 1 ? values[mid]! : Math.round((values[mid - 1]! + values[mid]!) / 2);
        out.push({ ...d, points: median });
    }
    return out;
}

/**
 * Stores band readings for days that have none: a reading taken from
 * uma.moe's ranking that day is exact, and is kept over these.
 */
async function recordBandPoints(cutoff: number, days: { year: number; month: number; day: number; points: number }[]): Promise<void> {
    if (days.length === 0) return;
    try {
        await prisma.cutoffReading.createMany({
            data: days.map((d) => ({ year: d.year, month: d.month, day: d.day, cutoff, points: BigInt(d.points) })),
            skipDuplicates: true,
        });
    } catch (e) {
        console.warn(`Recording T${cutoff}'s past days failed:`, e instanceof Error ? e.message : e);
    }
}

/**
 * The game day uma.moe's monthly points are through: the day before the one
 * in progress. They update once a day, at the reset (on 2026-11-30, during
 * game day 29, a circle's points matched its members' fans through day 28).
 * On day 1 that is the last day of the month before.
 */
export function pointsDay(now = new Date()): { year: number; month: number; day: number } {
    const game = currentGameMonth(now);
    if (game.day > 1) return { ...game, day: game.day - 1 };
    const prev = monthsBefore(game.year, game.month, 1);
    return { ...prev, day: new Date(Date.UTC(prev.year, prev.month, 0)).getUTCDate() };
}

/**
 * Keeps a cutoff's points as the reading for the day they are through (see
 * `pointsDay`), replacing any earlier one for that day. A failed write is
 * logged, never thrown: the trend is a record, and the figures it records are
 * already in memory.
 */
export async function recordCutoffPoints(cutoff: number, points: number, now = new Date()): Promise<void> {
    const { year, month, day } = pointsDay(now);
    try {
        await prisma.cutoffReading.upsert({
            where: { year_month_day_cutoff: { year, month, day, cutoff } },
            create: { year, month, day, cutoff, points: BigInt(points), takenAt: now },
            update: { points: BigInt(points), takenAt: now },
        });
    } catch (e) {
        console.warn(`Recording T${cutoff}'s points failed:`, e instanceof Error ? e.message : e);
    }
}

/** Every cutoff's daily readings for one game month, oldest first. */
export async function cutoffReadings(year: number, month: number): Promise<{ cutoff: number; day: number; points: number; takenAt: Date }[]> {
    const rows = await prisma.cutoffReading.findMany({ where: { year, month }, orderBy: [{ cutoff: 'asc' }, { day: 'asc' }] });
    return rows.map((r) => ({ cutoff: r.cutoff, day: r.day, points: Number(r.points), takenAt: r.takenAt }));
}

/**
 * Works out every rank's cutoff, one after another. A cutoff that fails (the
 * ranking may not reach 3000 early in a month) keeps its last figures and is
 * reported; the rest still update.
 */
export async function refreshCutoffs(now = new Date()): Promise<{ done: number[]; failed: string[] }> {
    lastRefreshAt = now;
    const done: number[] = [];
    const failed: string[] = [];
    for (const cutoff of [...new Set(Object.values(CUTOFF_BY_RANK))].sort((a, b) => a - b)) {
        try {
            await refreshCutoff(cutoff, now);
            done.push(cutoff);
        } catch (e) {
            failed.push(`T${cutoff}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    return { done, failed };
}

/**
 * Re-reads just the points of the circle on each cutoff place, keeping the
 * rest of the figures: four uma.moe requests (the ranking is paged by 100).
 * Called right before scheduled reports, whose club points are synced fresh,
 * so the rank band compares points from the same moment. The full figures
 * are only redone every six hours, and early in a month a few hours is
 * enough for a fresh club total to pass a stale cutoff.
 */
export async function refreshCutoffPoints(): Promise<void> {
    const cutoffs = [...new Set(Object.values(CUTOFF_BY_RANK))];
    const ranked = await getCirclesAtRanks(cutoffs);
    for (const cutoff of cutoffs) {
        const series = latest.get(cutoff);
        const points = ranked.get(cutoff)?.monthly_point;
        if (points === undefined || points === null) continue;
        if (series) latest.set(cutoff, { ...series, points });
        await recordCutoffPoints(cutoff, points);
    }
}

/**
 * Works the figures out again when the last attempt is older than
 * `CUTOFF_MAX_AGE_MS`. Timed from the attempt, not each cutoff's success, so
 * a cutoff that keeps failing is retried every six hours, not every hour.
 */
export async function refreshCutoffsIfStale(now = new Date()): Promise<{ done: number[]; failed: string[] } | null> {
    if (lastRefreshAt && now.getTime() - lastRefreshAt.getTime() < CUTOFF_MAX_AGE_MS) return null;
    return refreshCutoffs(now);
}

/** Expected-rank names for each cutoff, as shown on reports. */
export const CUTOFF_TIER: Record<number, string> = { 30: 'S+', 100: 'S', 500: 'A+', 1000: 'A', 3000: 'B+' };

/** One edge of a rank band: a cutoff place and the points sitting on it. */
export interface BandEdge {
    rank: number;
    /** The expected rank that cutoff stands for, e.g. "S" for #100. */
    tier: string;
    /** Monthly points of the circle on that place; null until known. */
    points: number | null;
}

/**
 * Where a circle sits between the cutoffs around its monthly rank: #194 is in
 * the A+ band (101 to 500), between #100 (S) above and #500 (A+) below.
 */
export interface RankBand {
    rank: number;
    points: number;
    /** The band's expected rank: the cutoff below, e.g. "A+"; "below B+" past the last. */
    tier: string;
    /** The next cutoff up; null in the top band. */
    above: BandEdge | null;
    /** The cutoff this circle must stay within; null below the last one. */
    below: BandEdge | null;
}

/**
 * The rank band for a circle's monthly rank and points, using the points
 * kept at each cutoff by `refreshCutoff`. Null without a rank or points.
 */
export function rankBand(rank: number | null, points: number | null): RankBand | null {
    if (rank === null || points === null || rank < 1) return null;
    const cutoffs = [...new Set(Object.values(CUTOFF_BY_RANK))].sort((a, b) => a - b);
    const edge = (c: number | undefined): BandEdge | null =>
        c === undefined ? null : { rank: c, tier: CUTOFF_TIER[c] ?? `T${c}`, points: currentCutoff(c)?.points ?? null };
    const above = edge([...cutoffs].reverse().find((c) => c < rank));
    const below = edge(cutoffs.find((c) => c >= rank));
    return { rank, points, tier: below ? below.tier : `below ${above?.tier ?? ''}`.trim(), above, below };
}

/** A per-member figure as millions with two decimals: 1234567 is "1.23M". */
function millions(value: number): string {
    return `${(value / 1_000_000).toFixed(2)}M`;
}

/**
 * The figures in one line, oldest day first, short enough for a select
 * option's description (100 characters). Null when there are none.
 */
export function cutoffLine(series: CutoffSeries | null): string | null {
    if (!series || series.days.length === 0) return null;
    const line = `T${series.rank} (${series.from}–${series.to}) per member/day, last ${series.days.length} days: ${series.days.map((d) => millions(d.perMember)).join(' ')}`;
    return line.slice(0, 100);
}

/** The figures with their dates, for a message. Null when there are none. */
export function cutoffDetail(series: CutoffSeries | null): string | null {
    if (!series || series.days.length === 0) return null;
    const days = series.days.map((d) => `${d.month}/${d.day}: **${millions(d.perMember)}**`).join(' · ');
    return `T${series.rank} (${series.circles} circles ranked ${series.from}–${series.to}), fans per member per day: ${days}`;
}

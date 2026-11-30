/**
 * `/club trend`: the monthly points sitting on each ranking cutoff (T30,
 * T100, T500, T1000, T3000), day by day, so a change in how fast the
 * competition earns shows the day it happens.
 *
 * The readings are the cutoffs' points as the bot last saw them on each game
 * day (`CutoffReading`). uma.moe ranks only the present, so there is no
 * history before the bot started keeping it. A day's gain is its last
 * reading less the day before's, so it is only as exact as the readings'
 * times: the hourly refresh keeps them within about an hour of the reset.
 * The day in progress has only part of its fans, so it shows in the points
 * but never as a gain.
 */

import { CUTOFF_BY_RANK, CUTOFF_TIER } from './cutoff';

/** How many finished days the average gain covers. */
export const TREND_AVERAGE_DAYS = 7;

/** One stored reading. */
export interface TrendReading {
    cutoff: number;
    day: number;
    points: number;
}

/** One cutoff's line in the table. */
export interface TrendRow {
    cutoff: number;
    /** The expected rank it stands for, e.g. "A+". */
    tier: string;
    /** The latest points on record this month; null with none. */
    points: number | null;
    /** Points gained on the last finished day; null when unknown. */
    lastGain: number | null;
    /** Mean daily gain over up to `TREND_AVERAGE_DAYS` finished days; null with none. */
    averageGain: number | null;
}

/** A club as `/club trend` is given it. */
export interface TrendClubInput {
    name: string;
    points: number | null;
    rank: number | null;
}

/** A club's line in the clubs table. */
export interface TrendClub extends TrendClubInput {
    /** The club's points less each cutoff's, by cutoff: positive is ahead. Null without both. */
    gaps: Record<number, number | null>;
}

/** Everything `renderCutoffTrend` draws. */
export interface CutoffTrend {
    /** "November 2026". */
    monthLabel: string;
    /** The last finished game day charted; 0 before any. */
    lastFinishedDay: number;
    rows: TrendRow[];
    /** Day numbers along the chart, 1 to `lastFinishedDay`. */
    days: number[];
    /** Each cutoff's gain per charted day; null where a reading is missing. */
    gains: Record<number, (number | null)[]>;
    /** Clubs to compare, most points first; empty for none. */
    clubs: TrendClub[];
}

/**
 * Builds the trend from one month's readings.
 *
 * @param today The game day in progress, or null for a past month (every
 *              day with a reading is then finished).
 */
export function buildCutoffTrend(
    readings: TrendReading[],
    options: { monthLabel: string; today: number | null; clubs: TrendClubInput[] },
): CutoffTrend {
    const cutoffs = [...new Set(Object.values(CUTOFF_BY_RANK))].sort((a, b) => a - b);
    const byCutoff = new Map<number, Map<number, number>>();
    for (const r of readings) {
        if (!byCutoff.has(r.cutoff)) byCutoff.set(r.cutoff, new Map());
        byCutoff.get(r.cutoff)!.set(r.day, r.points);
    }

    const finished = (day: number) => options.today === null || day < options.today;
    const readDays = readings.map((r) => r.day).filter(finished);
    const lastFinishedDay = readDays.length ? Math.max(...readDays) : 0;
    const days = Array.from({ length: lastFinishedDay }, (_, i) => i + 1);

    const gains: Record<number, (number | null)[]> = {};
    const rows: TrendRow[] = cutoffs.map((cutoff) => {
        const points = byCutoff.get(cutoff) ?? new Map<number, number>();
        // Points reset with the month, so day 1's gain is its reading.
        const gainOn = (day: number): number | null => {
            const now = points.get(day);
            const before = day === 1 ? 0 : points.get(day - 1);
            return now === undefined || before === undefined ? null : Math.max(0, now - before);
        };
        gains[cutoff] = days.map(gainOn);

        const known = gains[cutoff]!.map((g, i) => ({ day: i + 1, g })).filter((d): d is { day: number; g: number } => d.g !== null);
        const recent = known.slice(-TREND_AVERAGE_DAYS);
        const latestDay = points.size ? Math.max(...points.keys()) : null;
        const latest = latestDay === null ? null : points.get(latestDay)!;
        return {
            cutoff,
            tier: CUTOFF_TIER[cutoff] ?? '',
            points: latest,
            lastGain: lastFinishedDay > 0 ? gainOn(lastFinishedDay) : null,
            averageGain: recent.length ? Math.round(recent.reduce((s, d) => s + d.g, 0) / recent.length) : null,
        };
    });

    const clubs: TrendClub[] = [...options.clubs]
        .sort((a, b) => (b.points ?? -1) - (a.points ?? -1))
        .map((club) => ({
            ...club,
            gaps: Object.fromEntries(rows.map((r) => [r.cutoff, club.points === null || r.points === null ? null : club.points - r.points])),
        }));
    return { monthLabel: options.monthLabel, lastFinishedDay, rows, days, gains, clubs };
}

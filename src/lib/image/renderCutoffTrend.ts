import { createCanvas } from '@napi-rs/canvas';
import { THEME, drawLabel, drawRule, drawText } from './theme';
import { font } from './fonts';
import { drawChart, type LineStyle, type Marker } from './chart';
import { formatCompactFans } from '../fans/metrics';
import type { CutoffTrend } from '../fans/trend';

/**
 * `/club trend`: the rank cutoffs' points this month. A table of where each
 * cutoff stands (points now, the last day's gain, the week's average gain),
 * with clubs a table of how far ahead or behind each is of each cutoff,
 * then a chart of each
 * cutoff's daily gain, so a cutoff speeding up or slowing down stands out
 * the day it happens.
 */

const WIDTH = 1200;
const MARGIN = 40;
const ROW_HEIGHT = 40;
/** Days charted: the last week, so a day's change is visible. */
const CHART_DAYS = 7;
/** Height of one cutoff's chart, title included, and the gap between them. */
const PANEL_HEIGHT = 210;
const PANEL_GAP = 24;

/** Per-cutoff styling: colour and line style both differ, for legibility. */
const CUTOFF_STYLE: Record<number, { color: string; style: LineStyle; marker: Marker }> = {
    30: { color: THEME.place[0], style: 'solid', marker: 'circle' },
    100: { color: THEME.gold, style: 'solid', marker: 'triangle' },
    500: { color: THEME.green, style: 'dashed', marker: 'diamond' },
    1000: { color: THEME.text, style: 'dashed', marker: 'circle' },
    3000: { color: THEME.muted, style: 'dotted', marker: 'triangle' },
};

/** Flags listed at most; the rest are counted. */
const MAX_FLAGS = 8;

/** One flag as a line, e.g. "Day 24 · T500 · spike: +540.2M, 2.1× its usual +261.0M". */
function flagLine(flag: CutoffTrend['flags'][number]): string {
    const head = `Day ${flag.day} · T${flag.cutoff} · `;
    if (flag.kind === 'fell') return `${head}points fell by ${formatCompactFans(-flag.gain)}: monthly points never fall, so check uma.moe's data`;
    const ratio = flag.usual ? (flag.gain / flag.usual).toFixed(1) : '?';
    return `${head}${flag.kind}: +${formatCompactFans(flag.gain)}, ${ratio}× its usual +${formatCompactFans(flag.usual ?? 0)}`;
}

/** "+1.2B" / "−300.0M": a signed compact amount. */
function signed(value: number): string {
    return `${value >= 0 ? '+' : '−'}${formatCompactFans(Math.abs(value))}`;
}

/** Renders the trend as a PNG. */
export async function renderCutoffTrend(data: CutoffTrend): Promise<Buffer> {
    const headerHeight = 72;
    const tableHeight = 44 + data.rows.length * ROW_HEIGHT;
    const clubsHeight = data.clubs.length ? 40 + 44 + data.clubs.length * ROW_HEIGHT : 0;
    const shownFlags = data.flags.slice(0, MAX_FLAGS);
    const flagsHeight = shownFlags.length ? 50 + shownFlags.length * 26 + (data.flags.length > MAX_FLAGS ? 26 : 0) : 0;
    const panelRows = Math.ceil(Math.max(1, data.rows.length) / 2);
    const chartHeight = panelRows * PANEL_HEIGHT + (panelRows - 1) * PANEL_GAP;
    const height = headerHeight + tableHeight + clubsHeight + chartHeight + flagsHeight + 150;

    const canvas = createCanvas(WIDTH, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, WIDTH, height);

    drawText(ctx, 'RANK CUTOFFS', MARGIN, 46, { spec: '500 26px', color: THEME.gold, tracking: 4 });
    drawLabel(ctx, `${data.monthLabel} · monthly points`, WIDTH - MARGIN, 44, THEME.muted, 12, 'right');
    drawRule(ctx, MARGIN, headerHeight - 6, WIDTH - MARGIN * 2, THEME.gold, 1.5);

    // ── Table ────────────────────────────────────────────────────────────────
    const colName = MARGIN + 22;
    const colPoints = 620;
    const colLast = 870;
    const colAvg = WIDTH - MARGIN;
    const hy = headerHeight + 22;
    drawLabel(ctx, 'Cutoff', colName, hy, THEME.muted);
    drawLabel(ctx, 'Points', colPoints, hy, THEME.muted, 12, 'right');
    drawLabel(ctx, data.lastFinishedDay ? `Day ${data.lastFinishedDay}` : 'Last day', colLast, hy, THEME.muted, 12, 'right');
    drawLabel(ctx, 'Avg / day', colAvg, hy, THEME.muted, 12, 'right');
    drawRule(ctx, MARGIN, headerHeight + 32, WIDTH - MARGIN * 2, THEME.line);

    let y = headerHeight + 44;
    for (const row of data.rows) {
        const cy = y + ROW_HEIGHT / 2 + 5;
        const style = CUTOFF_STYLE[row.cutoff];
        if (style) {
            ctx.fillStyle = style.color;
            ctx.fillRect(MARGIN, y + 8, 3, ROW_HEIGHT - 16);
        }
        drawText(ctx, `T${row.cutoff}`, colName, cy, { spec: '700 16px', color: THEME.text });
        // Flagged on the latest day: worth a look.
        if (data.flags.some((f) => f.cutoff === row.cutoff && f.day === data.lastFinishedDay)) {
            drawText(ctx, '!', colName - 14, cy, { spec: '700 16px', color: THEME.red });
        }
        if (row.tier) drawText(ctx, row.tier, colName + 70, cy, { spec: '400 14px', color: THEME.muted });
        drawText(ctx, row.points === null ? '—' : formatCompactFans(row.points), colPoints, cy, { spec: '700 16px', color: THEME.text, align: 'right' });
        drawText(ctx, row.lastGain === null ? '—' : `+${formatCompactFans(row.lastGain)}`, colLast, cy, { spec: '400 16px', color: THEME.muted, align: 'right' });
        drawText(ctx, row.averageGain === null ? '—' : `+${formatCompactFans(row.averageGain)}`, colAvg, cy, { spec: '400 16px', color: THEME.muted, align: 'right' });
        y += ROW_HEIGHT;
        drawRule(ctx, MARGIN, y - 1, WIDTH - MARGIN * 2, THEME.line);
    }

    // ── Clubs: each one's gap to each cutoff ─────────────────────────────────
    if (data.clubs.length) {
        y += 40;
        const cutoffs = data.rows.map((r) => r.cutoff);
        const colClubPoints = 430;
        const colRank = 510;
        const gapLeft = 560;
        const gapWidth = (WIDTH - MARGIN - gapLeft) / cutoffs.length;
        const gapCol = (i: number) => gapLeft + gapWidth * (i + 1);
        const cy0 = y + 22;
        drawLabel(ctx, 'Club', colName, cy0, THEME.muted);
        drawLabel(ctx, 'Points', colClubPoints, cy0, THEME.muted, 12, 'right');
        drawLabel(ctx, 'Rank', colRank, cy0, THEME.muted, 12, 'right');
        cutoffs.forEach((c, i) => drawLabel(ctx, `vs T${c}`, gapCol(i), cy0, THEME.muted, 12, 'right'));
        drawRule(ctx, MARGIN, y + 32, WIDTH - MARGIN * 2, THEME.line);
        y += 44;
        for (const club of data.clubs) {
            const cy = y + ROW_HEIGHT / 2 + 5;
            ctx.fillStyle = THEME.place[1];
            ctx.fillRect(MARGIN, y + 8, 3, ROW_HEIGHT - 16);
            let name = club.name;
            ctx.font = font('700 16px');
            while (name.length > 1 && ctx.measureText(name).width > colClubPoints - colName - 110) name = name.slice(0, -1);
            drawText(ctx, name === club.name ? name : `${name.trimEnd()}…`, colName, cy, { spec: '700 16px', color: THEME.place[1] });
            drawText(ctx, club.points === null ? '—' : formatCompactFans(club.points), colClubPoints, cy, { spec: '700 16px', color: THEME.text, align: 'right' });
            drawText(ctx, club.rank === null ? '—' : `#${club.rank}`, colRank, cy, { spec: '400 16px', color: THEME.muted, align: 'right' });
            cutoffs.forEach((c, i) => {
                const gap = club.gaps[c] ?? null;
                drawText(ctx, gap === null ? '—' : signed(gap), gapCol(i), cy, {
                    spec: '700 15px',
                    color: gap === null ? THEME.faint : gap >= 0 ? THEME.green : THEME.red,
                    align: 'right',
                });
            });
            y += ROW_HEIGHT;
            drawRule(ctx, MARGIN, y - 1, WIDTH - MARGIN * 2, THEME.line);
        }
    }

    // ── Chart ────────────────────────────────────────────────────────────────
    drawLabel(ctx, `Points gained per day · last ${CHART_DAYS} days · each cutoff on its own scale`, MARGIN, y + 40, THEME.gold, 12);
    const chartTop = y + 62;
    // The last week only, and one small chart per cutoff: on one shared scale
    // T30's ~500M a day flattens T3000's ~70M into a line along the bottom.
    const shownDays = data.days.slice(-CHART_DAYS);
    const charted = data.rows.filter((r) => (data.gains[r.cutoff] ?? []).slice(-CHART_DAYS).some((g) => g !== null));
    if (shownDays.length < 2 || charted.length === 0) {
        drawText(ctx, 'Not enough days yet. uma.moe ranks only the present, so this fills in', MARGIN, chartTop + 34, { spec: '400 15px', color: THEME.faint });
        drawText(ctx, 'from the first day the bot kept, one point per finished day.', MARGIN, chartTop + 58, { spec: '400 15px', color: THEME.faint });
    } else {
        const panelWidth = (WIDTH - MARGIN * 2 - PANEL_GAP) / 2;
        charted.forEach((row, i) => {
            const px = MARGIN + (i % 2) * (panelWidth + PANEL_GAP);
            const py = chartTop + Math.floor(i / 2) * (PANEL_HEIGHT + PANEL_GAP);
            const style = CUTOFF_STYLE[row.cutoff] ?? { color: THEME.muted, style: 'solid' as const, marker: 'circle' as const };
            const flagged = new Set(data.flags.filter((f) => f.cutoff === row.cutoff).map((f) => f.day));
            const title = `T${row.cutoff}${row.tier ? ` · ${row.tier}` : ''}`;
            drawText(ctx, title, px, py + 14, { spec: '700 15px', color: style.color });
            const marks = shownDays.filter((d) => flagged.has(d));
            if (marks.length) drawText(ctx, `! day ${marks.join(', ')}`, px + panelWidth, py + 14, { spec: '700 13px', color: THEME.red, align: 'right' });
            // A missing day carries the last known gain rather than a false drop to 0.
            const all = data.gains[row.cutoff] ?? [];
            let last = all.slice(0, -CHART_DAYS).filter((g): g is number => g !== null).at(-1) ?? 0;
            const values = all.slice(-CHART_DAYS).map((g) => {
                if (g !== null) last = g;
                return last;
            });
            drawChart(ctx, {
                x: px,
                y: py + 22,
                width: panelWidth,
                height: PANEL_HEIGHT - 22,
                labels: shownDays.map(String),
                series: [{ label: `T${row.cutoff}`, color: style.color, style: 'solid', marker: style.marker, values }],
                formatValue: formatCompactFans,
                pointLabels: true,
            });
        });
    }

    // ── Flags: days that look unusual ────────────────────────────────────────
    if (shownFlags.length) {
        let fy = chartTop + chartHeight + 50;
        drawLabel(ctx, 'Flagged', MARGIN, fy, THEME.red, 12);
        fy += 28;
        for (const flag of shownFlags) {
            drawText(ctx, flagLine(flag), MARGIN, fy, { spec: '400 15px', color: flag.kind === 'spike' ? THEME.gold : THEME.red });
            fy += 26;
        }
        if (data.flags.length > MAX_FLAGS) {
            drawText(ctx, `and ${data.flags.length - MAX_FLAGS} earlier`, MARGIN, fy, { spec: '400 14px', color: THEME.faint });
        }
    }

    drawText(ctx, 'Data source: uma.moe · points update at each reset · days before the bot kept them come from the circles around each cutoff', MARGIN, height - 22, {
        spec: '400 12px',
        color: THEME.faint,
    });
    return canvas.encode('png');
}

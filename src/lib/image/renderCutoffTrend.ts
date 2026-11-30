import { createCanvas } from '@napi-rs/canvas';
import { THEME, drawLabel, drawRule, drawText } from './theme';
import { drawChart, type ChartSeries, type LineStyle, type Marker } from './chart';
import { formatCompactFans } from '../fans/metrics';
import type { CutoffTrend } from '../fans/trend';

/**
 * `/club trend`: the rank cutoffs' points this month. A table of where each
 * cutoff stands (points now, the last day's gain, the week's average gain
 * and, with a club, how far ahead or behind it is), then a chart of each
 * cutoff's daily gain, so a cutoff speeding up or slowing down stands out
 * the day it happens.
 */

const WIDTH = 1200;
const MARGIN = 40;
const ROW_HEIGHT = 40;
const CHART_HEIGHT = 320;

/** Per-cutoff styling: colour and line style both differ, for legibility. */
const CUTOFF_STYLE: Record<number, { color: string; style: LineStyle; marker: Marker }> = {
    30: { color: THEME.place[0], style: 'solid', marker: 'circle' },
    100: { color: THEME.gold, style: 'solid', marker: 'triangle' },
    500: { color: THEME.green, style: 'dashed', marker: 'diamond' },
    1000: { color: THEME.text, style: 'dashed', marker: 'circle' },
    3000: { color: THEME.muted, style: 'dotted', marker: 'triangle' },
};

/** "+1.2B" / "−300.0M": a signed compact amount. */
function signed(value: number): string {
    return `${value >= 0 ? '+' : '−'}${formatCompactFans(Math.abs(value))}`;
}

/** Renders the trend as a PNG. */
export async function renderCutoffTrend(data: CutoffTrend): Promise<Buffer> {
    const headerHeight = 72;
    const tableHeight = 44 + data.rows.length * ROW_HEIGHT + (data.club ? ROW_HEIGHT : 0);
    const height = headerHeight + tableHeight + CHART_HEIGHT + 150;

    const canvas = createCanvas(WIDTH, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, WIDTH, height);

    drawText(ctx, 'RANK CUTOFFS', MARGIN, 46, { spec: '500 26px', color: THEME.gold, tracking: 4 });
    drawLabel(ctx, `${data.monthLabel} · monthly points`, WIDTH - MARGIN, 44, THEME.muted, 12, 'right');
    drawRule(ctx, MARGIN, headerHeight - 6, WIDTH - MARGIN * 2, THEME.gold, 1.5);

    // ── Table ────────────────────────────────────────────────────────────────
    const colName = MARGIN + 22;
    const colPoints = 520;
    const colLast = 720;
    const colAvg = 920;
    const colGap = WIDTH - MARGIN;
    const hy = headerHeight + 22;
    drawLabel(ctx, 'Cutoff', colName, hy, THEME.muted);
    drawLabel(ctx, 'Points', colPoints, hy, THEME.muted, 12, 'right');
    drawLabel(ctx, data.lastFinishedDay ? `Day ${data.lastFinishedDay}` : 'Last day', colLast, hy, THEME.muted, 12, 'right');
    drawLabel(ctx, 'Avg / day', colAvg, hy, THEME.muted, 12, 'right');
    if (data.club) drawLabel(ctx, `${data.club.name} vs`, colGap, hy, THEME.muted, 12, 'right');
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
        if (row.tier) drawText(ctx, row.tier, colName + 70, cy, { spec: '400 14px', color: THEME.muted });
        drawText(ctx, row.points === null ? '—' : formatCompactFans(row.points), colPoints, cy, { spec: '700 16px', color: THEME.text, align: 'right' });
        drawText(ctx, row.lastGain === null ? '—' : `+${formatCompactFans(row.lastGain)}`, colLast, cy, { spec: '400 16px', color: THEME.muted, align: 'right' });
        drawText(ctx, row.averageGain === null ? '—' : `+${formatCompactFans(row.averageGain)}`, colAvg, cy, { spec: '400 16px', color: THEME.muted, align: 'right' });
        if (data.club) {
            const gap = row.clubGap;
            drawText(ctx, gap === null ? '—' : signed(gap), colGap, cy, {
                spec: '700 16px',
                color: gap === null ? THEME.faint : gap >= 0 ? THEME.green : THEME.red,
                align: 'right',
            });
        }
        y += ROW_HEIGHT;
        drawRule(ctx, MARGIN, y - 1, WIDTH - MARGIN * 2, THEME.line);
    }
    if (data.club) {
        const cy = y + ROW_HEIGHT / 2 + 5;
        ctx.fillStyle = THEME.place[1];
        ctx.fillRect(MARGIN, y + 8, 3, ROW_HEIGHT - 16);
        drawText(ctx, data.club.name, colName, cy, { spec: '700 16px', color: THEME.place[1] });
        drawText(ctx, data.club.points === null ? '—' : formatCompactFans(data.club.points), colPoints, cy, { spec: '700 16px', color: THEME.place[1], align: 'right' });
        drawText(ctx, data.club.rank === null ? 'unranked' : `#${data.club.rank}`, colGap, cy, { spec: '700 16px', color: THEME.place[1], align: 'right' });
        y += ROW_HEIGHT;
    }

    // ── Chart ────────────────────────────────────────────────────────────────
    drawLabel(ctx, 'Points gained at each cutoff per day', MARGIN, y + 40, THEME.gold, 12);
    const chartTop = y + 62;
    const charted = data.rows.filter((r) => (data.gains[r.cutoff] ?? []).some((g) => g !== null));
    if (data.days.length < 2 || charted.length === 0) {
        drawText(ctx, 'Not enough days yet. uma.moe ranks only the present, so this fills in', MARGIN, chartTop + 34, { spec: '400 15px', color: THEME.faint });
        drawText(ctx, 'from the first day the bot kept, one point per finished day.', MARGIN, chartTop + 58, { spec: '400 15px', color: THEME.faint });
    } else {
        const series: ChartSeries[] = charted.map((row) => {
            const style = CUTOFF_STYLE[row.cutoff] ?? { color: THEME.muted, style: 'solid' as const, marker: 'circle' as const };
            // A missing day carries the last gain rather than a false drop to 0.
            let last = 0;
            const values = (data.gains[row.cutoff] ?? []).map((g) => {
                if (g !== null) last = g;
                return last;
            });
            return { label: `T${row.cutoff}`, color: style.color, style: style.style, marker: style.marker, values };
        });
        drawChart(ctx, {
            x: MARGIN,
            y: chartTop,
            width: WIDTH - MARGIN * 2,
            height: CHART_HEIGHT,
            labels: data.days.map(String),
            series,
            formatValue: formatCompactFans,
            legend: true,
            yAxisTitle: 'Points / day',
            xAxisTitle: 'Day',
        });
    }

    drawText(ctx, 'Data source: uma.moe · each day ends on its last reading, about hourly · the day in progress shows in Points only', MARGIN, height - 22, {
        spec: '400 12px',
        color: THEME.faint,
    });
    return canvas.encode('png');
}

/**
 * Integration tests for the Independent Training timer.
 *
 * Runs against a real Postgres because the logic under test is mostly SQL and
 * timezone-sensitive date bucketing; an in-memory fake would not exercise
 * either. Uses a dedicated `test-guild` scope and cleans up after itself.
 *
 *   DATABASE_URL=postgresql://... npm run test:timer
 */
import { prisma } from '../src/db/prisma';
import { getTrainerStats, getLeaderboard, startTimer, claimExpiredTimers, recordRun, stopTimer, getHourlyHeatmap }
    from '../src/lib/timer/service';

const G = 'test-guild';
const DAY = 86_400_000;
let pass = 0, fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  got=${JSON.stringify(actual)} want=${JSON.stringify(expected)}`);
}

/** Seeds a user whose runs happened `daysAgo` days back (one run per entry). */
async function seed(user: string, daysAgo: number[]) {
    const now = Date.now();
    await prisma.trainingRun.deleteMany({ where: { guildId: G, discordUserId: user } });
    for (const d of daysAgo) {
        const at = new Date(now - d * DAY);
        // A full 50-minute run, so time trained comes out at 50 a run.
        await prisma.trainingRun.create({
            data: { guildId: G, discordUserId: user, startedAt: new Date(at.getTime() - 50 * 60_000), completedAt: at },
        });
    }
}

async function main() {
    await prisma.trainingRun.deleteMany({ where: { guildId: G } });
    await prisma.trainingTimer.deleteMany({ where: { guildId: G } });

    await seed('u_none', []);
    let s = await getTrainerStats(G, 'u_none');
    check('no runs -> current streak', s.currentStreakDays, 0);
    check('no runs -> longest streak', s.longestStreakDays, 0);
    check('no runs -> rank is null', s.rank, null);

    await seed('u_today', [0]);
    s = await getTrainerStats(G, 'u_today');
    check('today only -> streak', s.currentStreakDays, 1);
    check('today only -> runsToday', s.runsToday, 1);

    await seed('u_three', [0, 1, 2]);
    s = await getTrainerStats(G, 'u_three');
    check('3 consecutive days -> streak', s.currentStreakDays, 3);
    check('3 consecutive days -> longest', s.longestStreakDays, 3);
    check('3 consecutive days -> minutes', s.totalMinutes, 150);
    // An early riser's 49-minute run counts 49, not 50.
    await prisma.trainingRun.create({ data: { guildId: G, discordUserId: 'u_early49', startedAt: new Date(Date.now() - 49 * 60_000), completedAt: new Date() } });
    check('time trained uses the real run length (49)', (await getTrainerStats(G, 'u_early49')).totalMinutes, 49);
    check('the leaderboard too', (await getLeaderboard(G, 'all')).find((r) => r.discordUserId === 'u_early49')?.minutes, 49);

    // Not yet trained today: yesterday must still anchor an unbroken streak.
    await seed('u_yesterday', [1, 2, 3]);
    s = await getTrainerStats(G, 'u_yesterday');
    check('ends yesterday -> streak survives', s.currentStreakDays, 3);
    check('ends yesterday -> runsToday', s.runsToday, 0);

    // A two-day gap must break the current streak but preserve the best one.
    await seed('u_gap', [0, 4, 5, 6, 7]);
    s = await getTrainerStats(G, 'u_gap');
    check('gap -> current streak resets', s.currentStreakDays, 1);
    check('gap -> longest remembered', s.longestStreakDays, 4);

    // Several runs on one day must not inflate the streak.
    await seed('u_multi', [0, 0, 0, 1]);
    s = await getTrainerStats(G, 'u_multi');
    check('3 runs today + 1 yesterday -> streak', s.currentStreakDays, 2);
    check('3 runs today -> runsToday', s.runsToday, 3);
    check('3 runs today -> total', s.totalRuns, 4);

    // Crossing a month boundary must not break day-successor arithmetic.
    const longRun = Array.from({ length: 40 }, (_, i) => i);
    await seed('u_long', longRun);
    s = await getTrainerStats(G, 'u_long');
    check('40 days across month boundary -> streak', s.currentStreakDays, 40);

    // Ranking: u_long (40) > u_gap (5) > u_multi (4) > u_three (3)
    s = await getTrainerStats(G, 'u_long');
    check('rank of top trainer', s.rank, 1);

    const lb = await getLeaderboard(G, 'all', 3);
    check('leaderboard top 3 by runs', lb.map((r) => [r.discordUserId, r.runs]),
        [['u_long', 40], ['u_gap', 5], ['u_multi', 4]]);

    // Days 0 and 20: one clearly inside the 7-day window, one clearly outside,
    // so the assertion does not sit on the boundary.
    await seed('u_window', [0, 20]);
    const week = await getLeaderboard(G, 'week', 20);
    const month = await getLeaderboard(G, 'month', 20);
    const all = await getLeaderboard(G, 'all', 20);
    check('week window keeps only the recent run',
        week.find((r) => r.discordUserId === 'u_window')?.runs, 1);
    check('month window keeps both', month.find((r) => r.discordUserId === 'u_window')?.runs, 2);
    check('all time keeps both', all.find((r) => r.discordUserId === 'u_window')?.runs, 2);

    // ── Lifecycle: start, reset, atomic expiry claim, downtime recovery ──
    await prisma.trainingRun.deleteMany({ where: { guildId: G, discordUserId: 'u_life' } });
    const a = await startTimer(G, 'chan', 'panel', 'u_life');
    check('first start is not a reset', a.wasReset, false);
    const b = await startTimer(G, 'chan', 'panel', 'u_life');
    check('second start is a reset', b.wasReset, true);
    check('reset keeps one row', await prisma.trainingTimer.count({ where: { guildId: G } }), 1);
    check('stop removes it', await stopTimer(G, 'u_life'), true);
    check('stopping again is a no-op', await stopTimer(G, 'u_life'), false);

    // Simulate a timer that expired while the bot was offline.
    const expiredAt = new Date(Date.now() - 30 * 60_000);
    await prisma.trainingTimer.create({
        data: { guildId: G, channelId: 'c', discordUserId: 'u_life',
                startedAt: new Date(expiredAt.getTime() - 50 * 60_000), expiresAt: expiredAt },
    });
    const claimed = await claimExpiredTimers(new Date());
    check('downtime: expired timer is recovered', claimed.length, 1);
    check('claim is atomic (row gone)', await prisma.trainingTimer.count({ where: { guildId: G } }), 0);
    check('second claim returns nothing', (await claimExpiredTimers(new Date())).length, 0);

    const summary = await recordRun(claimed[0]!, new Date());
    check('recorded run counts as first', summary.totalRuns, 1);
    check('first run hits the 1-run milestone', summary.milestone, 1);
    check('first run of the day', summary.firstOfDay, true);

    const lag = await prisma.trainingRun.findFirst({
        where: { guildId: G, discordUserId: 'u_life' }, select: { deliveryLagS: true },
    });
    check('delivery lag recorded (~1800s)', Math.abs((lag?.deliveryLagS ?? 0) - 1800) < 10, true);

    // ── Heatmap bucketing in JST ──────────────────────────────────────────
    // Monday 15:30 UTC is Tuesday 00:30 JST; Sunday 14:00 UTC is Sunday 23:00 JST.
    await prisma.trainingRun.deleteMany({ where: { guildId: G, discordUserId: 'u_heat' } });
    for (const iso of ['2026-09-14T15:30:00Z', '2026-09-13T14:00:00Z', '2026-09-13T14:20:00Z']) {
        const at = new Date(iso);
        await prisma.trainingRun.create({ data: { guildId: G, discordUserId: 'u_heat', startedAt: at, completedAt: at } });
    }
    const heat = await getHourlyHeatmap(G, 'u_heat', 3650);
    check('heatmap: Mon 15:30 UTC lands on Tue 00h JST', heat.grid[1]?.[0], 1);
    check('heatmap: Sun 14:00 UTC lands on Sun 23h JST', heat.grid[6]?.[23], 2);
    check('heatmap: nothing on the UTC weekday/hour', heat.grid[0]?.[15], 0);
    check('heatmap: max and total', [heat.max, heat.total], [2, 3]);

    await rewardChecks();

    await prisma.trainingRun.deleteMany({ where: { guildId: G } });
    await prisma.trainingTimer.deleteMany({ where: { guildId: G } });
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail === 0 ? 0 : 1);
}
/**
 * Weekly top-runner awards and milestone roles. The week of Mon 2026-10-19 to
 * Sun 2026-10-25 JST runs from 2026-10-18 15:00 UTC to 2026-10-25 15:00 UTC.
 */
async function rewardChecks() {
    const rewards = await import('../src/lib/timer/rewards');
    const G2 = 'test-guild-rewards';
    const clean = async () => {
        await prisma.trainingRun.deleteMany({ where: { guildId: G2 } });
        await prisma.timerSettings.deleteMany({ where: { guildId: G2 } });
        await prisma.timerMilestoneRole.deleteMany({ where: { guildId: G2 } });
        await prisma.timerMilestoneSettings.deleteMany({ where: { guildId: G2 } });
        await prisma.timerWeeklyAward.deleteMany({ where: { guildId: G2 } });
    };
    await clean();

    // ── Weeks ─────────────────────────────────────────────────────────────────
    check('Monday 00:00 JST starts its week', rewards.weekKey(new Date('2026-10-18T15:00:00Z')), '2026-10-19');
    check('Sunday 23:59 JST is still the week before', rewards.weekKey(new Date('2026-10-18T14:59:00Z')), '2026-10-12');
    check('the last minute of the week', rewards.weekKey(new Date('2026-10-25T14:59:00Z')), '2026-10-19');
    check('the week ends Monday 00:00 JST', rewards.nextWeekStart(new Date('2026-10-21T00:00:00Z')).toISOString(), '2026-10-25T15:00:00.000Z');
    check('a week label', rewards.weekLabel('2026-10-19'), 'Oct 19 – Oct 25');

    // ── Standings ─────────────────────────────────────────────────────────────
    const run = (user: string, iso: string) =>
        prisma.trainingRun.create({ data: { guildId: G2, discordUserId: user, startedAt: new Date(iso), completedAt: new Date(iso) } });
    for (const iso of ['2026-10-19T03:00:00Z', '2026-10-20T03:00:00Z', '2026-10-21T03:00:00Z']) await run('alice', iso);
    for (const iso of ['2026-10-19T04:00:00Z', '2026-10-20T04:00:00Z', '2026-10-22T03:00:00Z']) await run('bob', iso);
    for (const iso of ['2026-10-19T05:00:00Z', '2026-10-23T05:00:00Z']) await run('carol', iso);
    await run('dave', '2026-10-24T05:00:00Z');
    // Just outside the week at either end.
    await run('dave', '2026-10-18T14:59:00Z');
    await run('erin', '2026-10-25T15:00:00Z');
    const standings = await rewards.getWeekStandings(G2, '2026-10-19');
    check('a week counts only its own runs; a tie goes to who got there first',
        standings.map((r) => [r.discordUserId, r.runs]), [['alice', 3], ['bob', 3], ['carol', 2], ['dave', 1]]);
    const board = await rewards.getBoard(G2, 'lastweek', 2, new Date('2026-10-26T01:00:00Z'));
    check('last week\'s board shows the top rows with totals over everyone',
        [board.week, board.rows.length, board.totalRuns, board.trainers], ['2026-10-19', 2, 9, 4]);

    // ── Weekly award ──────────────────────────────────────────────────────────
    const log: string[] = [];
    const heldRoles = new Map<string, Set<string>>();
    const guild = {
        id: G2,
        members: {
            fetch: async (id: string) => {
                if (id === 'gone') throw new Error('Unknown Member');
                const held = heldRoles.get(id) ?? new Set<string>();
                heldRoles.set(id, held);
                return {
                    roles: {
                        cache: { has: (r: string) => held.has(r) },
                        add: async (r: string) => void (log.push(`+${id}:${r}`), held.add(r)),
                        remove: async (r: string) => void (log.push(`-${id}:${r}`), held.delete(r)),
                    },
                };
            },
            me: { roles: { highest: { position: 5 } } },
        },
        roles: {
            cache: new Map([
                ['r-low', { id: 'r-low', name: 'Low', position: 2, managed: false }],
                ['r-high', { id: 'r-high', name: 'High', position: 10, managed: false }],
            ]),
            fetch: async () => null,
        },
    } as never;
    const created = await rewards.saveTimerSettings(G2, { topRoleId: 'r-top', secondRoleId: 'r-2nd' }, new Date('2026-10-20T00:00:00Z'));
    check('turning rewards on leaves last week to award', created.lastAwardedWeek, '2026-10-05');
    const guildOf = async () => guild;
    const first = await rewards.runWeeklyAwards(guildOf, new Date('2026-10-20T00:01:00Z'));
    check('so last week is awarded and posted at once', first.map((a) => a.week), ['2026-10-12']);
    check('and only once', (await rewards.runWeeklyAwards(guildOf, new Date('2026-10-20T01:00:00Z'))).length, 0);
    log.length = 0;
    // Stand-in holders for that week, to check the hand-off next Monday:
    // zed loses the top role, alice keeps it; carol held the top role under
    // the old top-3 rule and moves down to the second role.
    await prisma.timerWeeklyAward.deleteMany({ where: { guildId: G2, week: '2026-10-12' } });
    await prisma.timerWeeklyAward.createMany({
        data: [
            { guildId: G2, week: '2026-10-12', place: 1, discordUserId: 'zed', runs: 9 },
            { guildId: G2, week: '2026-10-12', place: 2, discordUserId: 'alice', runs: 8 },
            { guildId: G2, week: '2026-10-12', place: 3, discordUserId: 'carol', runs: 7 },
        ],
    });
    // The stand-ins replace that week's real result, so roles match them too.
    heldRoles.clear();
    for (const id of ['zed', 'alice', 'carol']) heldRoles.set(id, new Set(['r-top']));
    check('not awarded in the first quarter hour of the new week',
        (await rewards.runWeeklyAwards(guildOf, new Date('2026-10-25T15:10:00Z'))).length, 0);
    const [award] = await rewards.runWeeklyAwards(guildOf, new Date('2026-10-25T15:20:00Z'));
    check('the top 5 are awarded (4 ran)', award?.winners.map((w) => w.discordUserId), ['alice', 'bob', 'carol', 'dave']);
    check('a role leaves last week\'s holders not in its places now', award?.removed, ['zed', 'carol']);
    check('places 1-2 get the top role, 3-5 the second role', log, ['-zed:r-top', '-carol:r-top', '+alice:r-top', '+bob:r-top', '+carol:r-2nd', '+dave:r-2nd']);
    check('who holds what afterwards', ['zed', 'alice', 'bob', 'carol', 'dave'].map((id) => [...(heldRoles.get(id) ?? [])].sort().join(',')), ['', 'r-top', 'r-top', 'r-2nd', 'r-2nd']);
    check('the places are kept for next week',
        (await prisma.timerWeeklyAward.findMany({ where: { guildId: G2, week: '2026-10-19' }, orderBy: { place: 'asc' } })).map((a) => a.discordUserId),
        ['alice', 'bob', 'carol', 'dave']);
    check('the tiers line for the boards: role names where set, tier names otherwise', [rewards.weeklyRolesLine('Top Dogs', 'Enjoyers', 'Fans'), rewards.weeklyRolesLine(null, null)], [
        '1–2 Top Dogs · 3–5 Enjoyers · 6–10 Fans',
        '1–2 Abusers · 3–5 Enjoyers · 6–10 Regulars',
    ]);
    check('tier places', [rewards.placesLabel('top'), rewards.placesLabel('second'), rewards.placesLabel('third'), rewards.tierForPlace(5)?.name, rewards.tierForPlace(6)?.name, rewards.tierForPlace(11)], ['places 1–2', 'places 3–5', 'places 6–10', 'Enjoyers', 'Regulars', undefined]);
    check('a week is awarded once', (await rewards.runWeeklyAwards(guildOf, new Date('2026-10-25T16:00:00Z'))).length, 0);
    check('the week is marked done', (await rewards.getTimerSettings(G2))?.lastAwardedWeek, '2026-10-19');

    // ── The week's results post (Monday award and /timer publish) ─────────────
    const { weekResultsPost } = await import('../src/lib/timer/boardImage');
    const post = await weekResultsPost(guild, '2026-10-19', true);
    check('the post names the week and its top 5', [post.content.split('\n')[0], post.content.includes('1. <@alice> · 3 runs'), post.content.includes('4. <@dave> · 1 run')], ['**Top runners for Oct 19 – Oct 25**', true, true]);
    check('and who holds which role', post.content.split('\n').at(-1), "Places 1–2 hold <@&r-top>, places 3–5 hold <@&r-2nd> until next week's results.");
    check('it pings the top 5 when asked', post.allowedMentions.users, ['alice', 'bob', 'carol', 'dave']);
    check('and attaches the final board', post.files.length, 1);
    check('a quiet publish pings nobody', (await weekResultsPost(guild, '2026-10-19', false)).allowedMentions.users, []);

    // ── Live board and panel, kept at the bottom ──────────────────────────────
    const day = await rewards.getDayBoard(G2, 5, new Date('2026-10-21T12:00:00Z'));
    check('today\'s board counts only that day', [day.week, day.totalRuns >= 0, day.rows.every((r) => r.runs > 0)], ['2026-10-21', true, true]);
    const live = await import('../src/lib/timer/livePanel');
    const sent: string[] = [];
    const deleted: string[] = [];
    const edited: string[] = [];
    /** What a notice was posted or edited with: its text and mentions. */
    const noticeLog: { text: string; mentions: unknown }[] = [];
    /** A message payload as the fake channel sees it; only the notice box has `flags` (Components V2). */
    type NoticePayload = { flags?: number; components?: { toJSON(): unknown }[]; allowedMentions?: unknown };
    /** A notice box read back: its text blocks joined, and its mentions. */
    const noticeOf = (payload: NoticePayload) => ({
        text: (payload.components ?? [])
            .flatMap((c) => (c.toJSON() as { components: { content?: string }[] }).components.map((b) => b.content ?? ''))
            .join('\n'),
        mentions: payload.allowedMentions,
    });
    /** Ids the fake channel holds after the sticky's last message (for restoreSticky). */
    let after: string[] = [];
    let next = 0;
    const channel = {
        id: 'c-timer',
        isTextBased: () => true,
        send: async (payload: NoticePayload & { files?: unknown[] }) => {
            const id = `${payload.files ? 'board' : payload.flags ? 'notice' : 'panel'}-${++next}`;
            if (payload.flags) noticeLog.push(noticeOf(payload));
            sent.push(id);
            return { id };
        },
        messages: {
            delete: async (id: string) => void deleted.push(id),
            fetch: async (q: string | { after: string }) =>
                typeof q === 'string'
                    ? {
                          edit: async (payload: NoticePayload) => {
                              edited.push(q);
                              if (payload.flags) noticeLog.push(noticeOf(payload));
                          },
                      }
                    : new Map(after.map((id) => [id, { author: { id: id.startsWith('owner-') ? live.STICKY_EXEMPT[0] : 'someone' } }])),
        },
    };
    const client = {
        channels: { fetch: async () => channel },
        guilds: { cache: new Map([[G2, guild]]), fetch: async () => guild },
    } as never;
    await prisma.timerPanel.deleteMany({ where: { guildId: G2 } });
    check('the pair posts board then panel', [await live.postPanelPair(client, guild, 'c-timer'), sent], [true, ['board-1', 'panel-2']]);
    check('and is remembered', (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.panelMessageId, 'panel-2');
    await live.postPanelPair(client, guild, 'c-timer');
    check('posting again deletes the old pair', deleted, ['board-1', 'panel-2']);
    check('and keeps the new one', [await live.currentPanelMessageId('c-timer'), sent.slice(2)], ['panel-4', ['board-3', 'panel-4']]);
    live.markLiveBoardsDirty(G2);
    await live.flushLiveBoards(client, Date.now());
    check('a board just drawn waits out the throttle', edited, []);
    await live.flushLiveBoards(client, Date.now() + 31_000);
    check('then the finished runs redraw it', edited, ['board-3']);
    await live.flushLiveBoards(client, Date.now() + 62_000);
    check('and nothing redraws until a run finishes again', edited, ['board-3']);

    // ── The notice under the panel, and the sticky ────────────────────────────
    check('notice: none without a panel in the channel', await live.setPanelNotice(client, guild, 'c-elsewhere', 'Hi'), 'no-panel');
    sent.length = 0;
    deleted.length = 0;
    check('notice: the first one re-posts the sticky with it last', [await live.setPanelNotice(client, guild, 'c-timer', '  #OnlineSensations is up!  '), sent], ['saved', ['board-5', 'panel-6', 'notice-7']]);
    check('notice: a box, Notice heading on top, trimmed, and it never pings', noticeLog.at(-1), { text: '### Notice\n#OnlineSensations is up!', mentions: { parse: [] } });
    check('notice: remembered with its message', await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' }, select: { notice: true, noticeMessageId: true } }), { notice: '#OnlineSensations is up!', noticeMessageId: 'notice-7' });
    sent.length = 0;
    check('notice: editing it edits the message in place, nothing re-posted', [await live.setPanelNotice(client, guild, 'c-timer', 'Edited.'), edited.at(-1), sent, noticeLog.at(-1)?.text], ['saved', 'notice-7', [], '### Notice\nEdited.']);
    await live.postPanelPair(client, guild, 'c-timer');
    check('notice: a re-post deletes the old three and posts all three again', [deleted.slice(-3), sent], [['board-5', 'panel-6', 'notice-7'], ['board-8', 'panel-9', 'notice-10']]);
    check('notice: kept text', noticeLog.at(-1)?.text, '### Notice\nEdited.');
    check('notice: left empty, it is removed', [await live.setPanelNotice(client, guild, 'c-timer', '   '), deleted.at(-1), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.noticeMessageId], ['removed', 'notice-10', null]);
    sent.length = 0;
    await live.postPanelPair(client, guild, 'c-timer');
    check('notice: without one, the sticky is just board and panel', sent, ['board-11', 'panel-12']);

    // Sticky decisions: pings stay at the bottom, everything else goes above the sticky.
    check('sticky: nothing under it, nothing to do', live.stickyAction([], new Set()), 'none');
    check('sticky: people posted under it, it moves', live.stickyAction(['m1', 'm2'], new Set()), 'repost');
    check('sticky: a ping is still up under it, it waits', live.stickyAction(['m1', 'ping'], new Set(['ping'])), 'wait');
    check('sticky: waits 30 s after the latest post', live.stickyDelay(1000, 1000), live.STICKY_QUIET_MS);
    check('sticky: but at most 3 minutes after the first', [live.stickyDelay(0, 170_000), live.stickyDelay(0, 400_000)], [10_000, 0]);
    sent.length = 0;
    after = [];
    check('sticky: at the bottom already, no re-post', [await live.restoreSticky(client, 'c-timer'), sent], ['none', []]);
    after = ['m-1', 'ping-1'];
    await prisma.timerNotification.create({ data: { channelId: 'c-timer', messageId: 'ping-1', deleteAt: new Date(Date.now() + 300_000) } });
    check('sticky: a live ping under it, it waits for the ping', [await live.restoreSticky(client, 'c-timer'), sent], ['wait', []]);
    await prisma.timerNotification.deleteMany({ where: { channelId: 'c-timer' } });
    check('sticky: once the ping is gone, it moves under the posts', [await live.restoreSticky(client, 'c-timer'), sent], ['repost', ['board-13', 'panel-14']]);
    check('sticky: no sticky in a channel, nothing happens', await live.restoreSticky(client, 'c-elsewhere'), 'skip');
    // The owner's posts (STICKY_EXEMPT) may sit under the sticky (owner, 2026-11-15).
    after = ['owner-1'];
    sent.length = 0;
    check('sticky: only the owner posted under it, it stays put', [await live.restoreSticky(client, 'c-timer'), sent], ['none', []]);
    after = ['owner-1', 'm-9'];
    check('sticky: someone else posts after the owner, it moves below both', await live.restoreSticky(client, 'c-timer'), 'repost');
    // Startup brings every panel up to date where it is (owner, 2026-12-28): the same messages, edited; the saved notice kept.
    {
        const before = await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } });
        sent.length = 0;
        const n = await live.repostAllPanels(client);
        const afterRepost = await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } });
        check('startup: every panel refreshed in place, nothing posted, same notice', [n >= 1, afterRepost?.panelMessageId === before?.panelMessageId, sent, afterRepost?.notice === before?.notice], [true, true, [], true]);
    }
    // Removing a panel (owner, 2026-11-15): its messages go and the channel is forgotten.
    await live.postPanelPair(client, guild, 'c-gone');
    const gone = await prisma.timerPanel.findUnique({ where: { channelId: 'c-gone' } });
    deleted.length = 0;
    check('remove: deletes the board and panel, forgets the channel', [await live.removePanel(client, 'c-gone'), deleted.sort(), await prisma.timerPanel.findUnique({ where: { channelId: 'c-gone' } })], [true, [gone!.boardMessageId!, gone!.panelMessageId].sort(), null]);
    check('remove: nothing to remove the second time; no sticky check there', [await live.removePanel(client, 'c-gone'), await live.restoreSticky(client, 'c-gone')], [false, 'skip']);
    // The sticky is changed by one thing at a time, and pieces left behind are swept (owner, 2026-12-28).
    {
        const BOT = 'bot-1';
        check(
            'sticky pieces: the board, the panel and the notice, only when the bot posted them; a ping is not one',
            [
                live.isStickyPiece({ author: { id: BOT }, attachments: new Map([['a', { name: 'training-live.png' }]]), components: [] }, BOT),
                live.isStickyPiece({ author: { id: BOT }, components: [{ components: [{ customId: 'timer:start' }] }] }, BOT),
                live.isStickyPiece({ author: { id: BOT }, components: [{ components: [{ content: '### Notice' }, { content: 'Hello.' }] }] }, BOT),
                live.isStickyPiece({ author: { id: BOT }, components: [{ components: [{ data: { content: '### Notice' } }] }] }, BOT),
                live.isStickyPiece({ author: { id: 'someone' }, components: [{ components: [{ content: '### Notice' }] }] }, BOT),
                live.isStickyPiece({ author: { id: BOT }, attachments: new Map([['a', { name: 'afterglow.mp4' }]]), components: [{ components: [{ content: 'A ping.' }] }] }, BOT),
            ],
            [true, true, true, true, false, false],
        );
        // A channel that holds its messages, slow enough for two changes to overlap.
        type Held = { id: string; author: { id: string }; attachments: Map<string, { name: string }>; components: unknown[]; text: string | null };
        const held = new Map<string, Held>();
        let n = 0;
        const pause = () => new Promise((r) => setTimeout(r, 5));
        const shape = (payload: NoticePayload & { files?: unknown[] }): Omit<Held, 'id'> => ({
            author: { id: BOT },
            attachments: new Map(payload.files ? [['a', { name: 'training-live.png' }]] : []),
            components: payload.files ? [] : payload.flags ? [{ components: [{ content: noticeOf(payload).text.split('\n')[0] || '### Notice' }] }] : [{ components: [{ customId: 'timer:start' }] }],
            text: payload.flags ? noticeOf(payload).text : null,
        });
        const raceChannel = {
            id: 'c-race',
            isTextBased: () => true,
            send: async (payload: NoticePayload & { files?: unknown[] }) => {
                await pause();
                const id = `m-${++n}`;
                held.set(id, { id, ...shape(payload) });
                return { id };
            },
            messages: {
                delete: async (id: string) => {
                    await pause();
                    if (!held.delete(id)) throw new Error('Unknown Message');
                },
                fetch: async (q: string | object) => {
                    await pause();
                    if (typeof q !== 'string') return new Map(held);
                    const message = held.get(q);
                    if (!message) throw new Error('Unknown Message');
                    return { edit: async (payload: NoticePayload) => void Object.assign(message, shape(payload)) };
                },
            },
        };
        const raceClient = { user: { id: BOT }, channels: { fetch: async (id: string) => (id === 'c-race' ? raceChannel : null) }, guilds: { cache: new Map([[G2, guild]]), fetch: async () => guild } } as never;
        const notices = () => [...held.values()].filter((m) => m.text !== null).map((m) => m.text);
        const pieces = () => [held.size, notices()];
        await prisma.timerPanel.deleteMany({ where: { channelId: 'c-race' } });
        await live.postPanelPair(raceClient, guild, 'c-race');
        await live.setPanelNotice(raceClient, guild, 'c-race', 'Old notice.');
        check('sticky race: a board, a panel and the notice to begin with', pieces(), [3, ['### Notice\nOld notice.']]);
        // Startup: the repost of every panel and a scheduled notice, together.
        await Promise.all([live.postPanelPair(raceClient, guild, 'c-race'), live.setPanelNotice(raceClient, guild, 'c-race', 'New notice, with the role.')]);
        check('sticky race: a repost and a new notice together leave one sticky, with the new notice', pieces(), [3, ['### Notice\nNew notice, with the role.']]);
        await Promise.all([live.setPanelNotice(raceClient, guild, 'c-race', 'Newer.'), live.postPanelPair(raceClient, guild, 'c-race'), live.postPanelPair(raceClient, guild, 'c-race')]);
        check('sticky race: the other way round, and two reposts at once', pieces(), [3, ['### Notice\nNewer.']]);
        // A stale notice nothing remembers, and a ping: the next repost removes the first only.
        held.set('stale', { id: 'stale', ...shape({ flags: 1, components: [] }), text: 'Stale.' });
        held.set('ping', { id: 'ping', author: { id: BOT }, attachments: new Map(), components: [{ components: [{ content: 'A ping.' }] }], text: null });
        await live.postPanelPair(raceClient, guild, 'c-race');
        check('sticky sweep: a notice left behind goes, a ping stays', [held.has('stale'), held.has('ping'), notices()], [false, true, ['### Notice\nNewer.']]);
        // A restart (owner, 2026-12-28): the sticky stays where it is, above the owner's post, and shows the saved notice.
        held.delete('ping');
        held.set('owner-post', { id: 'owner-post', author: { id: live.STICKY_EXEMPT[0]! }, attachments: new Map(), components: [], text: null });
        await prisma.timerPanel.update({ where: { channelId: 'c-race' }, data: { notice: 'Changed in the database.' } });
        const order = () => [...held.keys()];
        const beforeRestart = order();
        held.set('stale-2', { id: 'stale-2', ...shape({ flags: 1, components: [] }), text: 'Stale.' });
        check('restart: refreshed in place', await live.refreshPanelInPlace(raceClient, guild, 'c-race'), true);
        check('restart: the same messages in the same order, the owner\'s post still last; the notice from the database; a piece left behind swept', [order(), notices()], [beforeRestart, ['### Notice\nChanged in the database.']]);
        // A piece gone (deleted by hand): nothing is changed in place, and startup reposts.
        const rowNow = await prisma.timerPanel.findUnique({ where: { channelId: 'c-race' } });
        held.delete(rowNow!.panelMessageId);
        check('restart: a missing piece cannot be refreshed in place', await live.refreshPanelInPlace(raceClient, guild, 'c-race'), false);
        await live.repostAllPanels(raceClient);
        check('restart: ...so startup reposts it whole', [held.size, notices(), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-race' } }))?.panelMessageId !== rowNow!.panelMessageId], [4, ['### Notice\nChanged in the database.'], true]);
        // Neo Universe's takeover (owner, 2026-12-30): a server's first Set 5.3 finish gives her the notice for 24 hours.
        {
            const TG = `test-takeover-${Date.now()}`;
            const takeGuild = { id: TG, roles: { cache: new Map(), fetch: async (id?: string) => (id ? { id: 'r-late', name: '『Late Night Darling』', colors: { primaryColor: 0x5b6cff, secondaryColor: 0xff9e7a }, edit: async () => undefined } : new Map([['r-late', { id: 'r-late', name: '『Late Night Darling』' }]])) } };
            const takeClient = { user: { id: BOT }, channels: { fetch: async (id: string) => (id === 'c-take' ? raceChannel : null) }, guilds: { cache: new Map([[TG, takeGuild]]), fetch: async () => takeGuild } } as never;
            held.clear();
            await live.postPanelPair(takeClient, takeGuild as never, 'c-take');
            await live.setPanelNotice(takeClient, takeGuild as never, 'c-take', 'The launch notice.');
            const t0 = new Date('2026-12-30T12:00:00Z');
            check('takeover: nothing while nobody has finished Set 5.3', [await live.runTirelessTakeover(takeClient, t0), notices()], [{ started: 0, ended: 0 }, ['### Notice\nThe launch notice.']]);
            await prisma.rareOpenerHit.create({ data: { guildId: TG, discordUserId: 'first-1', specialId: 'after-dark-3.signatures', opener: 'x', at: new Date('2026-12-30T11:00:00Z') } });
            check('takeover: the first finish starts it', await live.runTirelessTakeover(takeClient, t0), { started: 1, ended: 0 });
            const during = notices()[0] ?? '';
            check(
                'takeover: the whole notice is hers: the winner, the role, the Japanese line, and nothing of the old notice',
                [during.startsWith("### Neo Universe's Heartfelt 『Signal』\nThere is pure 『happy』 radiating from fellow runners today."), during.includes('Thank you, <@first-1>.'), during.includes('...ここで、待ってる。'), during.endsWith('『Takeover』 complete. <@&r-late>'), during.includes('The launch notice.'), during.includes('{')],
                [true, true, true, true, false, false],
            );
            const row = await prisma.timerPanel.findUnique({ where: { channelId: 'c-take' } });
            check('takeover: the old notice is kept, for 24 hours', [row?.heldNotice, row?.heldNoticeUntil?.toISOString()], ['The launch notice.', '2026-12-31T12:00:00.000Z']);
            await prisma.rareOpenerHit.create({ data: { guildId: TG, discordUserId: 'second-2', specialId: 'after-dark-3.signatures', opener: 'x', at: new Date('2026-12-30T13:00:00Z') } });
            check('takeover: off for now, until the owner\'s text is in', live.TIRELESS_TAKEOVER_LIVE, false);
            check('takeover: once per server; a second finisher and 23 hours change nothing', [await live.runTirelessTakeover(takeClient, new Date('2026-12-31T11:00:00Z')), notices()[0] === during], [{ started: 0, ended: 0 }, true]);
            check('takeover: after 24 hours the old notice is back', [await live.runTirelessTakeover(takeClient, new Date('2026-12-31T12:00:00Z')), notices()], [{ started: 0, ended: 1 }, ['### Notice\nThe launch notice.']]);
            const after = await prisma.timerPanel.findUnique({ where: { channelId: 'c-take' } });
            check('takeover: ...and it does not start again', [after?.heldNoticeUntil, after?.takeoverText, await live.runTirelessTakeover(takeClient, new Date('2027-01-02T12:00:00Z'))], [null, null, { started: 0, ended: 0 }]);
            // A notice changed by hand during the takeover is left alone; text added under it survives the hand-back.
            await prisma.timerSettings.update({ where: { guildId: TG }, data: { tirelessNoticeAt: null } });
            await live.runTirelessTakeover(takeClient, t0);
            const taken = (await prisma.timerPanel.findUnique({ where: { channelId: 'c-take' } }))!.notice!;
            await live.setPanelNotice(takeClient, takeGuild as never, 'c-take', `${taken}\n\nAdded under it.`);
            check('takeover: text added under hers keeps her heading until she hands back', notices()[0]?.startsWith("### Neo Universe's Heartfelt 『Signal』\n"), true);
            await live.runTirelessTakeover(takeClient, new Date('2026-12-31T12:00:00Z'));
            check('takeover: text added under it stays when she hands back', notices(), ['### Notice\nThe launch notice.\n\nAdded under it.']);
            await prisma.timerSettings.update({ where: { guildId: TG }, data: { tirelessNoticeAt: null } });
            await live.runTirelessTakeover(takeClient, t0);
            await live.setPanelNotice(takeClient, takeGuild as never, 'c-take', 'Written by hand.');
            await live.runTirelessTakeover(takeClient, new Date('2026-12-31T12:00:00Z'));
            check('takeover: a notice rewritten by hand is left as it is', [notices(), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-take' } }))?.heldNoticeUntil], [['### Notice\nWritten by hand.'], null]);
            await prisma.rareOpenerHit.deleteMany({ where: { guildId: TG } });
            await prisma.timerSettings.deleteMany({ where: { guildId: TG } });
            await prisma.timerPanel.deleteMany({ where: { guildId: TG } });
        }
        await prisma.timerPanel.deleteMany({ where: { channelId: 'c-race' } });
    }
    // Mentions in notices (owner, 2026-11-17): a bare @<id> becomes a role or member pill.
    const rolesGuild = { roles: { cache: new Map([['1571417213028667393', {}]]) } };
    check('notice mentions: a role id becomes a role pill, any other id a member pill; existing pills untouched', live.resolveNoticeMentions(rolesGuild, 'Hi @1571417213028667393 and @123456789012345678, not <@&1571417213028667393> or <@123456789012345678> or email@1571417213028667393'), 'Hi <@&1571417213028667393> and <@123456789012345678>, not <@&1571417213028667393> or <@123456789012345678> or email@1571417213028667393');
    // A role's first win sets its notice under every panel of the server.
    // Added under the panel's current notice (owner, 2026-11-25), not in place of it.
    await live.setPanelNotice(client, guild, 'c-timer', "This week's notice.");
    const winSet = await live.postRoleWinNotice(client, guild, 'second-love', { roleId: 'r-love', winnerId: 'w1' });
    const winNotice = (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice;
    check('role-win notice: added under the current notice, with the role filled in', [winSet, winNotice?.startsWith("This week's notice.\n\nTo Ramonu,"), winNotice?.endsWith('on the same beat. <@&r-love>'), winNotice?.includes('#OnlineSensations is now up')], [1, true, true, false]);
    // The win takes the teaser's place (owner, 2026-11-28), keeping the rest.
    await live.setPanelNotice(client, guild, 'c-timer', `Tent text.\n\n${live.RAMONU_TEASER}`);
    await live.postRoleWinNotice(client, guild, 'second-love', { roleId: 'r-love', winnerId: 'w1' });
    const replaced = (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice;
    check('role-win notice: replaces the teaser, keeps the rest', [replaced?.startsWith('Tent text.\n\nTo Ramonu,'), replaced?.includes('Show up and perform'), replaced?.endsWith('<@&r-love>')], [true, false, true]);
    check('role-win notice: an unknown key sets nothing', await live.postRoleWinNotice(client, guild, 'nope', { roleId: null, winnerId: 'w1' }), 0);
    // Scheduled notices (owner, 2026-11-15): set by the bot at their time, once per panel.
    const sched = [{ key: 'test-notice', at: new Date('2030-01-06T15:01:00Z'), text: 'Scheduled hello.' }];
    check('scheduled notice: not before its time', await live.postScheduledNotices(client, new Date('2030-01-06T15:00:00Z'), sched), 0);
    check('scheduled notice: set at its time', [await live.postScheduledNotices(client, new Date('2030-01-06T15:01:30Z'), sched), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice, noticeLog.at(-1)?.text], [1, 'Scheduled hello.', '### Notice\nScheduled hello.']);
    check('scheduled notice: only once', await live.postScheduledNotices(client, new Date('2030-01-06T16:00:00Z'), sched), 0);
    check('scheduled notice: a new key is set again; none after a day', [await live.postScheduledNotices(client, new Date('2030-01-08T00:00:00Z'), [{ ...sched[0]!, key: 'late' }]), await live.postScheduledNotices(client, new Date('2030-01-06T16:00:00Z'), [{ ...sched[0]!, key: 'next' }])], [0, 1]);
    // A notice can end with a reward role (owner, 2026-12-28): the line is added when the role is there.
    const withRole = (key: string) => [{ key, at: new Date('2030-01-06T15:01:00Z'), text: 'Story open.', role: { key: 'tireless' as const, earlier: ['\n\nFinish it to earn {role}.'] } }];
    const noRole = [await live.postScheduledNotices(client, new Date('2030-01-06T16:00:00Z'), withRole('role-none')), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice];
    await prisma.timerSettings.update({ where: { guildId: G2 }, data: { tirelessRoleId: 'r-night' } });
    const hasRole = [await live.postScheduledNotices(client, new Date('2030-01-06T16:00:00Z'), withRole('role-set')), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice];
    await prisma.timerSettings.update({ where: { guildId: G2 }, data: { tirelessRoleId: null } });
    check('scheduled notice: ends with its reward role, right after its last sentence; without one, it is left out', [noRole, hasRole], [[1, 'Story open.'], [1, 'Story open. <@&r-night>']]);
    // A notice already up without its role line gets the line once the role is there (2026-12-28: the line came after launch).
    const late = [await live.postScheduledNotices(client, new Date('2030-01-06T16:00:00Z'), withRole('role-late')), await live.postScheduledNotices(client, new Date('2030-01-06T16:01:00Z'), withRole('role-late'))];
    await prisma.timerSettings.update({ where: { guildId: G2 }, data: { tirelessRoleId: 'r-night' } });
    const lateSet = [await live.postScheduledNotices(client, new Date('2030-01-06T16:02:00Z'), withRole('role-late')), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice, await live.postScheduledNotices(client, new Date('2030-01-06T16:03:00Z'), withRole('role-late'))];
    await live.setPanelNotice(client, guild, 'c-timer', 'Edited by hand.');
    const handEdited = [await live.postScheduledNotices(client, new Date('2030-01-06T16:04:00Z'), withRole('role-late')), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice];
    await prisma.timerSettings.update({ where: { guildId: G2 }, data: { tirelessRoleId: null } });
    check('scheduled notice: one already up gets its role later, once; a notice edited since is left alone', [late, lateSet, handEdited], [[1, 0], [1, 'Story open. <@&r-night>', 0], [0, 'Edited by hand.']]);
    // One that went out with an earlier ending (a sentence of its own, 2026-12-28) is rewritten to the current form.
    await prisma.timerSettings.update({ where: { guildId: G2 }, data: { tirelessRoleId: 'r-night' } });
    await live.setPanelNotice(client, guild, 'c-timer', 'Story open.\n\nFinish it to earn <@&r-night>.');
    await prisma.timerPanel.update({ where: { channelId: 'c-timer' }, data: { noticeKey: 'role-late' } });
    const rewritten = [await live.postScheduledNotices(client, new Date('2030-01-06T16:05:00Z'), withRole('role-late')), (await prisma.timerPanel.findUnique({ where: { channelId: 'c-timer' } }))?.notice, await live.postScheduledNotices(client, new Date('2030-01-06T16:06:00Z'), withRole('role-late'))];
    await prisma.timerSettings.update({ where: { guildId: G2 }, data: { tirelessRoleId: null } });
    check('scheduled notice: an earlier ending is replaced by the role right after the last sentence, once', rewritten, [1, 'Story open. <@&r-night>', 0]);
    check('scheduled notice: this week\'s, Monday 00:01 JST, with an en dash', [live.SCHEDULED_NOTICES[0]?.at.toISOString(), live.SCHEDULED_NOTICES[0]?.text.includes('victory \u2013 that')], ['2026-11-15T15:01:00.000Z', true]);
    await prisma.timerPanel.deleteMany({ where: { guildId: G2 } });

    // ── Milestones ────────────────────────────────────────────────────────────
    const ms = [{ runs: 50, roleId: 'vet' }, { runs: 150, roleId: 'ace' }, { runs: 250, roleId: 'champ' }];
    check('ladder: only the highest reached is kept', rewards.milestoneRolesFor(200, ms, true), { keep: ['ace'], drop: ['vet', 'champ'] });
    check('ladder: below every milestone, none kept', rewards.milestoneRolesFor(10, ms, true), { keep: [], drop: ['vet', 'ace', 'champ'] });
    check('stacked: every milestone reached is kept', rewards.milestoneRolesFor(200, ms, false), { keep: ['vet', 'ace'], drop: [] });
    check('ladder is on by default', await rewards.milestoneLadder(G2), true);

    // Totals here: alice 3, bob 3, carol 2, dave 2, erin 1.
    await prisma.timerMilestoneRole.create({ data: { guildId: G2, runs: 3, roleId: 'r-3' } });
    log.length = 0;
    check('a run landing on a milestone gives its role', await rewards.awardMilestone(guild, 'alice', 3), 'r-3');
    check('any other count gives nothing', await rewards.awardMilestone(guild, 'carol', 2), null);
    log.length = 0;
    check('adding a milestone gives it to everyone already past it who lacks it', await rewards.syncMilestones(guild), { given: 1, removed: 0 });
    check('which is bob (alice has it)', log.sort(), ['+bob:r-3']);

    await prisma.timerMilestoneRole.create({ data: { guildId: G2, runs: 2, roleId: 'r-2' } });
    log.length = 0;
    check('a lower milestone added on a ladder goes only to those for whom it is the highest', await rewards.syncMilestones(guild), { given: 2, removed: 0 });
    check('which is carol and dave, not alice and bob', log.sort(), ['+carol:r-2', '+dave:r-2']);
    log.length = 0;
    check('reaching the next milestone gives it', await rewards.awardMilestone(guild, 'carol', 3), 'r-3');
    check('and takes the lower one off (Veteran to Ace)', log, ['+carol:r-3', '-carol:r-2']);

    await prisma.timerMilestoneSettings.create({ data: { guildId: G2, ladder: false } });
    log.length = 0;
    const stacked = await rewards.syncMilestones(guild);
    check('ladder off: everyone gets back the roles they passed', [stacked, log.sort()], [
        { given: 3, removed: 0 },
        ['+alice:r-2', '+bob:r-2', '+carol:r-2'],
    ]);
    await prisma.timerMilestoneSettings.update({ where: { guildId: G2 }, data: { ladder: true } });
    log.length = 0;
    const laddered = await rewards.syncMilestones(guild);
    check('ladder on again: everything but the highest comes off', [laddered, log.sort()], [
        { given: 0, removed: 3 },
        ['-alice:r-2', '-bob:r-2', '-carol:r-3'],
    ]);
    check('a run landing on a milestone already held changes nothing', await rewards.awardMilestone(guild, 'alice', 3), null);

    // ── Which roles the bot can give ──────────────────────────────────────────
    check('a role below the bot is fine', await rewards.roleProblem(guild, 'r-low'), null);
    check('a role above the bot is refused', (await rewards.roleProblem(guild, 'r-high'))?.includes('above my highest role'), true);
    check('a missing role is refused', await rewards.roleProblem(guild, 'r-none'), 'That role no longer exists.');

    await clean();
}

main();

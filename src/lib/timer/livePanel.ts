import { AttachmentBuilder, type Client, type Guild, type Message } from 'discord.js';
import { prisma } from '../../db/prisma';
import { LIVE_DAY_ROWS, LIVE_WEEK_ROWS, renderLiveBoard } from '../image/renderTimerLeaderboard';
import { displayName } from './boardImage';
import { BUTTON_START, buildPanel } from './panel';
import { noticeBox } from './pingBox';
import { firstTireless } from './rares';
import { ensureRewardRole, getBoard, getDayBoard, getTimerSettings, shiftKey, weekKey, type RewardRole } from './rewards';
import { STREAK_TIMEZONE, getPanelContext, listActiveTimers } from './service';

/**
 * The timer's sticky: the live leaderboard, the panel under it, and the
 * channel's notice (`/timer notice`) under that, kept together at the bottom
 * of their channel.
 *
 * `postPanelPair` deletes a channel's old sticky (from `TimerPanel`) and
 * posts a fresh one, so `/timer panel`, the weekly results post and
 * `/timer publish` all leave it at the bottom. When anyone else posts in the
 * channel, the sticky moves back under them once the channel is quiet (see
 * `restoreSticky`); timer pings are the exception and stay below it. The
 * board is redrawn after runs finish, at most once every `BOARD_REFRESH_MS`
 * per channel, and at the start of each day so "today" resets.
 */

/** Least time between two redraws of one channel's live board. */
const BOARD_REFRESH_MS = 30_000;

/** Guilds whose boards need redrawing; cleared once every board is redrawn. */
const dirtyGuilds = new Set<string>();
/** When each channel's board was last drawn. */
const lastDrawn = new Map<string, number>();

/** "Mon Oct 26" and "12:34 JST" (or the time zone's name) for `now`. */
function labels(now: Date): { dayLabel: string; updatedLabel: string } {
    const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: STREAK_TIMEZONE })
        .format(now)
        .replace(',', '');
    const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: STREAK_TIMEZONE }).format(now);
    return { dayLabel: day, updatedLabel: `${time} ${STREAK_TIMEZONE === 'Asia/Tokyo' ? 'JST' : STREAK_TIMEZONE}` };
}

/** The live board image for a guild as an attachment. */
export async function liveBoardFile(guild: Guild, now = new Date()): Promise<AttachmentBuilder> {
    const [week, today, settings] = await Promise.all([
        getBoard(guild.id, 'thisweek', LIVE_WEEK_ROWS, now),
        getDayBoard(guild.id, LIVE_DAY_ROWS, now),
        getTimerSettings(guild.id),
    ]);
    const names = new Map<string, string>();
    for (const row of [...week.rows, ...today.rows]) {
        if (!names.has(row.discordUserId)) names.set(row.discordUserId, await displayName(guild, row.discordUserId));
    }
    const top = settings?.topRoleId ? guild.roles.cache.get(settings.topRoleId) : undefined;
    const second = settings?.secondRoleId ? guild.roles.cache.get(settings.secondRoleId) : undefined;
    const third = settings?.thirdRoleId ? guild.roles.cache.get(settings.thirdRoleId) : undefined;
    const image = await renderLiveBoard(week, today, names, { topRoleName: top?.name ?? null, secondRoleName: second?.name ?? null, thirdRoleName: third?.name ?? null, ...labels(now) });
    return new AttachmentBuilder(image, { name: LIVE_BOARD_FILE });
}

/** A text channel the bot can post in, or null. */
async function sendable(client: Client, channelId: string) {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    return channel?.isTextBased() && 'send' in channel ? channel : null;
}

/** The live board's file name: how a board message is told apart (`isStickyPiece`). */
const LIVE_BOARD_FILE = 'training-live.png';
/** The notice box's heading during Neo Universe's takeover (owner, 2026-12-30: "Neo Universe's Heartfelt [x]"; the word is a placeholder). */
export const TIRELESS_TAKEOVER_HEADING = "Neo Universe's Heartfelt 『Signal』";
/** The headings a notice box can have (`noticeBox`), as posted. */
const NOTICE_HEADINGS: readonly string[] = ['### Notice', `### ${TIRELESS_TAKEOVER_HEADING}`];

/** A panel's notice as a box: under the takeover's heading while the takeover's text is in it. */
function noticeBoxFor(notice: string, takeoverText: string | null | undefined) {
    return takeoverText && notice.includes(takeoverText) ? noticeBox(notice, TIRELESS_TAKEOVER_HEADING) : noticeBox(notice);
}
/** How far back a repost looks for sticky pieces left behind. */
const STICKY_SWEEP_LIMIT = 50;

/**
 * One channel's sticky is changed by one thing at a time (owner, 2026-12-28:
 * a notice with the role showed once, then a copy without it was left up).
 * At startup the repost of every panel and the scheduled notices ran
 * together: each read the old row, so one posted a notice the other had
 * just replaced, or a second trio whose messages nothing remembered.
 */
const panelLocks = new Map<string, Promise<unknown>>();
function withPanelLock<T>(channelId: string, work: () => Promise<T>): Promise<T> {
    const result = (panelLocks.get(channelId) ?? Promise.resolve()).then(work, work);
    const tail = result.catch(() => undefined);
    panelLocks.set(channelId, tail);
    void tail.then(() => {
        if (panelLocks.get(channelId) === tail) panelLocks.delete(channelId);
    });
    return result;
}

/**
 * Whether `message` is a piece of the sticky posted by the bot (`botId`):
 * the live board (by its file name), the panel (by its Start button) or
 * the notice (by its heading). Timer pings and everything else are not.
 */
export function isStickyPiece(message: unknown, botId: string): boolean {
    const m = message as { author?: { id?: string }; attachments?: { values?: () => Iterable<{ name?: string | null }> }; components?: unknown };
    if (m?.author?.id !== botId) return false;
    if ([...(m.attachments?.values?.() ?? [])].some((a) => a.name === LIVE_BOARD_FILE)) return true;
    const marked = (c: unknown, depth = 0): boolean => {
        if (!c || typeof c !== 'object' || depth > 6) return false;
        const o = c as { customId?: unknown; content?: unknown; components?: unknown; accessory?: unknown; data?: { custom_id?: unknown; content?: unknown } };
        if ((o.customId ?? o.data?.custom_id) === BUTTON_START || NOTICE_HEADINGS.includes(String(o.content ?? o.data?.content))) return true;
        return (Array.isArray(o.components) && o.components.some((x) => marked(x, depth + 1))) || marked(o.accessory, depth + 1);
    };
    return Array.isArray(m.components) && m.components.some((c) => marked(c));
}

/**
 * Deletes sticky pieces nothing remembers (a repost that lost a race,
 * another instance during a deploy) from the channel's last
 * `STICKY_SWEEP_LIMIT` messages: a stale notice must not sit above the real
 * one. `keep` are the ids to leave (the tracked pieces, or ones just deleted).
 */
async function sweepStickyPieces(client: Client, channel: NonNullable<Awaited<ReturnType<typeof sendable>>>, channelId: string, keep: ReadonlySet<string>): Promise<void> {
    const botId = client.user?.id;
    if (!botId) return;
    const recent = await channel.messages.fetch({ limit: STICKY_SWEEP_LIMIT }).catch(() => null);
    for (const [id, message] of recent && typeof recent.entries === 'function' ? recent.entries() : []) {
        if (keep.has(id) || !isStickyPiece(message, botId)) continue;
        await channel.messages.delete(id).catch(() => undefined);
        console.log(`Timer sticky: a piece left behind was removed in ${channelId}: ${id}.`);
    }
}

/**
 * Brings a channel's sticky up to date where it is, without moving it
 * (owner, 2026-12-28: a restart put the sticky under the owner's own post,
 * which `STICKY_EXEMPT` is there to prevent): the board is redrawn, the
 * panel rebuilt and the notice set from the saved text, each by an edit.
 * Returns false, having changed nothing, when a piece is missing or cannot
 * be edited, or a saved notice has no message: the caller then reposts.
 */
export function refreshPanelInPlace(client: Client, guild: Guild, channelId: string): Promise<boolean> {
    return withPanelLock(channelId, async () => {
        const row = await prisma.timerPanel.findUnique({ where: { channelId } });
        const channel = await sendable(client, channelId);
        if (!row || !channel || !row.boardMessageId || (row.notice && !row.noticeMessageId)) return false;
        try {
            const board = await channel.messages.fetch(row.boardMessageId);
            const panel = await channel.messages.fetch(row.panelMessageId);
            const notice = row.notice && row.noticeMessageId ? await channel.messages.fetch(row.noticeMessageId) : null;
            // The notice first: it is the edit that can fail (an old plain-text notice cannot become a box).
            if (notice && row.notice) await notice.edit(noticeBoxFor(row.notice, row.takeoverText));
            const [timers, context] = await Promise.all([listActiveTimers(guild.id), getPanelContext(guild.id)]);
            await panel.edit(buildPanel(timers, context));
            await board.edit({ files: [await liveBoardFile(guild)], attachments: [] });
        } catch {
            return false;
        }
        if (!row.notice && row.noticeMessageId) {
            await channel.messages.delete(row.noticeMessageId).catch(() => undefined);
            await prisma.timerPanel.update({ where: { channelId }, data: { noticeMessageId: null } });
        }
        lastDrawn.set(channelId, Date.now());
        await sweepStickyPieces(client, channel, channelId, new Set([row.boardMessageId, row.panelMessageId, ...(row.notice && row.noticeMessageId ? [row.noticeMessageId] : [])]));
        return true;
    });
}

/**
 * Posts a fresh live board and panel at the bottom of `channelId`, deleting
 * the old pair there if there is one, and any sticky piece left behind in
 * the last `STICKY_SWEEP_LIMIT` messages. Returns false when the channel
 * cannot be posted in. One at a time per channel (`withPanelLock`).
 */
export function postPanelPair(client: Client, guild: Guild, channelId: string): Promise<boolean> {
    return withPanelLock(channelId, () => postPanelPairNow(client, guild, channelId));
}

/** `postPanelPair`, for a caller that already holds the channel's lock. */
async function postPanelPairNow(client: Client, guild: Guild, channelId: string): Promise<boolean> {
    const channel = await sendable(client, channelId);
    if (!channel) return false;

    const old = await prisma.timerPanel.findUnique({ where: { channelId } });
    const gone = new Set<string>();
    if (old) {
        for (const id of [old.boardMessageId, old.panelMessageId, old.noticeMessageId]) {
            if (!id) continue;
            gone.add(id);
            await channel.messages.delete(id).catch(() => undefined);
        }
    }
    await sweepStickyPieces(client, channel, channelId, gone);

    // The board goes first so it sits just above the panel.
    const board = await channel.send({ files: [await liveBoardFile(guild)] }).catch((e) => {
        console.error('Timer live board post failed:', e);
        return null;
    });
    const [timers, context] = await Promise.all([listActiveTimers(guild.id), getPanelContext(guild.id)]);
    const panel = await channel.send(buildPanel(timers, context));
    // The notice goes last, right under the panel. It never pings: it is re-posted often.
    const notice = old?.notice
        ? await channel.send(noticeBoxFor(old.notice, old.takeoverText)).catch((e) => {
              console.error('Timer notice post failed:', e);
              return null;
          })
        : null;
    await prisma.timerPanel.upsert({
        where: { channelId },
        create: { channelId, guildId: guild.id, panelMessageId: panel.id, boardMessageId: board?.id ?? null },
        update: { panelMessageId: panel.id, boardMessageId: board?.id ?? null, noticeMessageId: notice?.id ?? null },
    });
    lastDrawn.set(channelId, Date.now());
    return true;
}

/**
 * Brings every panel (board, panel, notice) up to date at startup, so a
 * notice changed in the database (a migration) is shown without anyone
 * running `/timer panel` (owner, 2026-12-07: "autorun /timer panel"). Where
 * it is (`refreshPanelInPlace`; owner, 2026-12-28: a restart must not move
 * the sticky under the owner's posts), and by a repost only when a piece
 * is missing. Whether it then has to move is `checkAllStickies`' call.
 * Returns how many were done.
 */
export async function repostAllPanels(client: Client): Promise<number> {
    let done = 0;
    for (const panel of await prisma.timerPanel.findMany()) {
        const guild = await client.guilds.fetch(panel.guildId).catch(() => null);
        if (!guild) continue;
        const ok =
            (await refreshPanelInPlace(client, guild, panel.channelId).catch(() => false)) ||
            (await postPanelPair(client, guild, panel.channelId).catch((e) => {
                console.error(`Timer panel repost failed in ${panel.channelId}:`, e instanceof Error ? e.message : e);
                return false;
            }));
        if (ok) done += 1;
    }
    return done;
}

/**
 * Takes the sticky out of `channelId` (`/timer panel remove:true`): deletes
 * its board, panel and notice messages and forgets the channel, so nothing
 * is reposted or set there again. False when there was no panel.
 */
export async function removePanel(client: Client, channelId: string): Promise<boolean> {
    const panel = await prisma.timerPanel.findUnique({ where: { channelId } });
    if (!panel) return false;
    const channel = await sendable(client, channelId);
    if (channel) {
        for (const id of [panel.boardMessageId, panel.panelMessageId, panel.noticeMessageId]) {
            if (id) await channel.messages.delete(id).catch(() => undefined);
        }
    }
    await prisma.timerPanel.delete({ where: { channelId } });
    lastDrawn.delete(channelId);
    return true;
}

/** The panel message currently in a channel, if the bot is keeping one there. */
export async function currentPanelMessageId(channelId: string): Promise<string | null> {
    return (await prisma.timerPanel.findUnique({ where: { channelId } }))?.panelMessageId ?? null;
}

/** Re-posts the pair in `channelId` if one is kept there, so it stays below a post just made. */
export async function keepPanelAtBottom(client: Client, guild: Guild, channelId: string): Promise<void> {
    if (await prisma.timerPanel.findUnique({ where: { channelId } })) await postPanelPair(client, guild, channelId);
}

/** Ramonu's Second Love before anyone has won it: the line a win replaces (owner, 2026-11-28). */
export const RAMONU_TEASER =
    '*"To offer a perfect and complete victory \u2013 that is the proof of my love."* Show up and perform with Ramonu, or be made to try again. After all, it\'s a special day at the Estate, and Ramonu accepts nothing less than perfection.';

/**
 * Notices the bot sets under every panel by itself at a given time (owner,
 * 2026-11-15): each once per panel (`TimerPanel.noticeKey`), at `at` or,
 * if the bot was down then, as soon as it is back within a day. A new week's
 * notice is a new entry. With `role`, the notice ends with that reward
 * role's mention, right after its last sentence (owner, 2026-12-28, like
 * the Second Love notice); the bot finds or makes the role then
 * (`ensureRewardRole`), and leaves the mention out if it cannot. `earlier`
 * lists endings the notice went out with before (`{role}` as the mention):
 * a panel still showing one of those, or no ending, is brought up to date.
 */
export interface ScheduledNotice {
    key: string;
    at: Date;
    text: string;
    role?: { key: RewardRole['key']; earlier?: readonly string[] };
}

export const SCHEDULED_NOTICES: readonly ScheduledNotice[] = [
    {
        // Monday 2026-11-16 00:01 JST, a minute after the week's results.
        key: '2026-11-16-mejiro-estate',
        at: new Date('2026-11-15T15:01:00Z'),
        text: [
            '#OnlineSensations is now up! Join Curren Chan as she ~~kidnaps~~ recruits you as her #FavoriteManager and gets on #SpecialCollabs with other umas!',
            'The Mejiros have formally extended an invitation to their esteemed Estate. Please arrive with haste.',
            '',
            RAMONU_TEASER,
        ].join('\n'),
    },
    {
        // Monday 2026-11-23 00:01 JST: the Fortune Tent opens (owner, 2026-11-22). Posted late if need be (24h window).
        key: '2026-11-23-fortune-tent',
        at: new Date('2026-11-22T15:01:00Z'),
        text: [
            "**Fuku-chan's Fortune Tent is open!** Find both Matikanes in **Set 1.2: Lobby Loungers 2** to unlock it, then draw one omikuji a day from **Boosts**. Blessings raise your special chance for the day; curses lower it. Shiraoki-sama decides!",
            '',
            "Weekly places now come with a boost until next week's results: 1\u20132 Abusers +5%, 3\u20135 Enjoyers +3%, 6\u201310 Regulars +1%.",
        ].join('\n'),
    },
    {
        // Owner, 2026-11-25: Ramonu's Second Love reopened (the first win was disqualified), treated as usual:
        // the tent, then the original Second Love paragraph (from the 2026-11-16 notice).
        key: '2026-11-25-second-love-reopened',
        at: new Date('2026-11-25T16:00:00Z'),
        text: [
            "**Fuku-chan's Fortune Tent is open!** Find both Matikanes in **Set 1.2: Lobby Loungers 2** to unlock it, then draw one omikuji a day from **Boosts**. Blessings raise your special chance for the day; curses lower it. Shiraoki-sama decides!",
            '',
            RAMONU_TEASER,
        ].join('\n'),
    },
    {
        // Owner, 2026-12-07: Tracen After Dark, part 1, with its set (AFTER_DARK_OPENS): 22:00 JST.
        key: '2026-12-07-after-dark-1b',
        at: new Date('2026-12-07T13:00:00Z'),
        text: [
            "**Tracen After Dark: Part 1 is out!** The last bell rings, curfew's set, and the dorms go quiet... mostly. In **Set 5.1: Rule-breakers**, ten groups of Umamusume are sneaking out, staying up, or planning something mischievous. Between 22:00 and 06:00 JST, the groups will show up more.",
            '',
            'When the lights go out, the real school day begins.',
        ].join('\n'),
    },
    {
        // Owner, 2026-12-23: Tracen After Dark, part 2, with its set (AFTER_DARK_2_OPENS): 22:00 JST.
        key: '2026-12-23-after-dark-2',
        at: new Date('2026-12-23T13:00:00Z'),
        text: [
            "With *imbeciles* (I didn't say that!) comes enforcers. In **Set 5.2: Enforcers**, the dorm leaders, the council and the Disciplinary Committee catch the rule-breakers, one at a time. Catch them all, and someone might come looking for you...",
            '',
            "Yes, someone was still impaled on the gate as we speak. What do you mean we're out of JoJo references?!",
        ].join('\n'),
    },
    {
        // Owner, 2026-12-24: Tracen After Dark, part 3, with its set (AFTER_DARK_3_OPENS): Monday, 22:00 JST.
        // Short on purpose (owner: "nobody cares about details"). The last line is Neo Universe's.
        key: '2026-12-28-after-dark-3',
        at: new Date('2026-12-28T13:00:00Z'),
        text: [
            'The rule-breakers are caught. The enforcers have filed their report. And yet, in the night, hearts still flutter and souls still ache.',
            '',
            "**Set 5.3: The Tireless** is open. A continuous story about a wild night, and a trainer who wouldn't sleep until everyone was home.",
            '',
            '『Signal』, received. 『Rendezvous』 point: the night. ...Neo Universe will be waiting.',
        ].join('\n'),
        // Owner, 2026-12-28: the role for finishing the story, right after Neo's last sentence.
        // It first went out with a sentence of its own, for a few hours; the owner had that removed.
        role: { key: 'tireless', earlier: ['\n\nSee the night through to the end to earn {role}.'] },
    },
];

/** How long after its time a scheduled notice may still be set (the bot was down). */
const SCHEDULED_NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Sets every scheduled notice that is due on each panel that does not have it yet. */
export async function postScheduledNotices(client: Client, now = new Date(), notices = SCHEDULED_NOTICES): Promise<number> {
    let set = 0;
    for (const n of notices) {
        if (now.getTime() < n.at.getTime() || now.getTime() > n.at.getTime() + SCHEDULED_NOTICE_WINDOW_MS) continue;
        // Panels that do not have it yet; and, for a notice with a role, panels
        // that have it in an earlier form: without the role (it was added after
        // the notice went out, 2026-12-28, or the role could not be found or
        // made then), or with an earlier ending. A notice edited since is left alone.
        const panels = await prisma.timerPanel.findMany({ where: { OR: [{ noticeKey: null }, { noticeKey: { not: n.key } }, ...(n.role ? [{ noticeKey: n.key }] : [])] } });
        for (const panel of panels) {
            const guild = client.guilds.cache.get(panel.guildId) ?? (await client.guilds.fetch(panel.guildId).catch(() => null));
            if (!guild) continue;
            const roleId = n.role ? await ensureRewardRole(guild, n.role.key, panel.guildId).catch(() => null) : null;
            const mention = roleId ? `<@&${roleId}>` : null;
            const text = mention ? `${n.text} ${mention}` : n.text;
            if (panel.noticeKey === n.key) {
                // Already up: only an earlier form of it is brought up to date.
                const earlier = [n.text, ...(mention ? (n.role?.earlier ?? []).map((e) => `${n.text}${e.replaceAll('{role}', mention)}`) : [])].map((t) => t.trim());
                if (panel.notice === text || !earlier.includes(panel.notice ?? '')) continue;
            }
            const result = await setPanelNotice(client, guild, panel.channelId, text).catch((e) => {
                console.error(`Timer scheduled notice ${n.key} failed in ${panel.channelId}:`, e instanceof Error ? e.message : e);
                return 'failed' as const;
            });
            if (result !== 'saved') continue;
            await prisma.timerPanel.update({ where: { channelId: panel.channelId }, data: { noticeKey: n.key } });
            set += 1;
        }
    }
    return set;
}

/**
 * Whether the takeover runs from the scheduler. Off (owner, 2026-12-30:
 * "i'll handle the writing"): `TIRELESS_TAKEOVER` is Claude's placeholder
 * until the owner's text and image are in.
 */
export const TIRELESS_TAKEOVER_LIVE = false;

/** How long Neo Universe keeps the notice after a server's first Set 5.3 finish. */
export const TIRELESS_TAKEOVER_MS = 24 * 60 * 60 * 1000;

/**
 * Neo Universe's takeover of the notice (owner, 2026-12-30): when a
 * server's first trainer finishes Set 5.3, this is the whole notice for
 * `TIRELESS_TAKEOVER_MS`, then what was there comes back. The opening, the
 * "connected" line and the takeover line are the owner's; the Japanese line
 * is "I'm waiting, right here". `{winner}` and `{role}` are mentions; a
 * notice never pings.
 */
export const TIRELESS_TAKEOVER = [
    "There is pure 『happy』 radiating from fellow runners today. Neo Universe felt it from far away. A small star crossed the whole night and did not go out. A star, truly 『connected』 with everyone's hearts.",
    '',
    'Thank you, {winner}. ...Neo Universe does not have the word for what this is. Only that the sky feels closer than before.',
    '',
    'And for the rest: the night is long. There is no 『hurry』. ...ここで、待ってる。',
    '',
    '『Takeover』 complete. {role}',
].join('\n');

/**
 * Starts and ends Neo Universe's takeover (`TIRELESS_TAKEOVER`), from the
 * scheduler's minute check.
 *
 * Start, once per server (`TimerSettings.tirelessNoticeAt`): the server has
 * a first Set 5.3 finisher (`firstTireless`; one from before this shipped
 * counts). Each panel's notice is kept (`heldNotice`) and replaced.
 * End, at `heldNoticeUntil`: the takeover's text, where it is still in the
 * notice, gives way to the kept notice; a notice changed by hand since is
 * left as it is. Returns how many panels were taken over and given back.
 */
export async function runTirelessTakeover(client: Client, now = new Date()): Promise<{ started: number; ended: number }> {
    let started = 0;
    let ended = 0;
    const guildOf = async (id: string) => client.guilds.cache.get(id) ?? (await client.guilds.fetch(id).catch(() => null));

    for (const panel of await prisma.timerPanel.findMany({ where: { heldNoticeUntil: { lte: now } } })) {
        const guild = await guildOf(panel.guildId);
        if (!guild) continue;
        const current = panel.notice ?? '';
        if (panel.takeoverText && current.includes(panel.takeoverText)) {
            const back = current.replace(panel.takeoverText, panel.heldNotice ?? '').trim();
            const result = await setPanelNotice(client, guild, panel.channelId, back || null).catch(() => 'failed' as const);
            if (result === 'failed') continue;
        }
        await prisma.timerPanel.update({ where: { channelId: panel.channelId }, data: { heldNotice: null, heldNoticeUntil: null, takeoverText: null } });
        ended += 1;
    }

    const guildIds = [...new Set((await prisma.timerPanel.findMany({ select: { guildId: true } })).map((p) => p.guildId))];
    for (const guildId of guildIds) {
        if ((await getTimerSettings(guildId).catch(() => null))?.tirelessNoticeAt) continue;
        const first = await firstTireless(guildId);
        if (!first) continue;
        const guild = await guildOf(guildId);
        if (!guild) continue;
        const roleId = await ensureRewardRole(guild, 'tireless', guildId).catch(() => null);
        const text = TIRELESS_TAKEOVER.replaceAll('{winner}', `<@${first.userId}>`).replaceAll('{role}', roleId ? `<@&${roleId}>` : '').trim();
        for (const panel of await prisma.timerPanel.findMany({ where: { guildId } })) {
            // Marked as a takeover first, so the notice is drawn under her heading; unmarked again if it cannot be set.
            const saved = resolveNoticeMentions(guild, text).slice(0, NOTICE_MAX_LENGTH);
            await prisma.timerPanel.update({
                where: { channelId: panel.channelId },
                data: { heldNotice: panel.notice, heldNoticeUntil: new Date(now.getTime() + TIRELESS_TAKEOVER_MS), takeoverText: saved },
            });
            const result = await setPanelNotice(client, guild, panel.channelId, text).catch((e) => {
                console.error(`Timer takeover failed in ${panel.channelId}:`, e instanceof Error ? e.message : e);
                return 'failed' as const;
            });
            if (result !== 'saved') {
                await prisma.timerPanel.update({ where: { channelId: panel.channelId }, data: { heldNotice: null, heldNoticeUntil: null, takeoverText: null } });
                continue;
            }
            started += 1;
        }
        // Once per server, panels or not. A new settings row counts last week as awarded (as in `ensureRewardRole`).
        await prisma.timerSettings.upsert({
            where: { guildId },
            create: { guildId, tirelessNoticeAt: now, lastAwardedWeek: shiftKey(weekKey(now), -7) },
            update: { tirelessNoticeAt: now },
        });
        console.log(`Timer takeover: ${first.userId} finished Set 5.3 first in ${guildId}; ${started} panel(s).`);
    }
    return { started, ended };
}

/** Longest notice: one Discord message. */
export const NOTICE_MAX_LENGTH = 2000;

/**
 * Sets the notice under the panel in `channelId` (`text`), or removes it
 * (null or empty). An existing notice message is edited in place; otherwise
 * the sticky is re-posted so the notice sits right under the panel.
 * 'no-panel' when the bot keeps no panel there.
 */
export function setPanelNotice(
    client: Client,
    guild: Guild,
    channelId: string,
    text: string | null,
): Promise<'saved' | 'removed' | 'no-panel' | 'failed'> {
    return withPanelLock(channelId, () => setPanelNoticeNow(client, guild, channelId, text));
}

async function setPanelNoticeNow(
    client: Client,
    guild: Guild,
    channelId: string,
    text: string | null,
): Promise<'saved' | 'removed' | 'no-panel' | 'failed'> {
    const panel = await prisma.timerPanel.findUnique({ where: { channelId } });
    if (!panel) return 'no-panel';
    const channel = await sendable(client, channelId);
    if (!channel) return 'failed';
    const notice = text?.trim() ? resolveNoticeMentions(guild, text.trim()).slice(0, NOTICE_MAX_LENGTH) : null;
    if (!notice) {
        if (panel.noticeMessageId) await channel.messages.delete(panel.noticeMessageId).catch(() => undefined);
        await prisma.timerPanel.update({ where: { channelId }, data: { notice: null, noticeMessageId: null } });
        return 'removed';
    }
    await prisma.timerPanel.update({ where: { channelId }, data: { notice } });
    if (panel.noticeMessageId) {
        try {
            const message = await channel.messages.fetch(panel.noticeMessageId);
            await message.edit(noticeBoxFor(notice, panel.takeoverText));
            return 'saved';
        } catch {
            // Deleted by hand, or an older plain-text notice that cannot become
            // a box by an edit: post the sticky again, notice included.
        }
    }
    return (await postPanelPairNow(client, guild, channelId)) ? 'saved' : 'failed';
}

/**
 * Turns a bare "@<id>" in a notice into a mention Discord shows as a pill
 * (owner, 2026-11-17): a role mention if the server has a role with that id,
 * else a member mention. Notices never ping, so this is only for display.
 */
export function resolveNoticeMentions(guild: { roles?: { cache?: { has(id: string): boolean } } }, text: string): string {
    const isRole = (id: string) => guild.roles?.cache?.has(id) ?? false;
    return text.replace(/(^|[^<@&\w])@(\d{17,20})\b/g, (_m, lead: string, id: string) => `${lead}${isRole(id) ? `<@&${id}>` : `<@${id}>`}`);
}

/**
 * Notices set under every panel of a server the first time one of its
 * special roles is won there (owner, 2026-11-17). `{role}` becomes the role
 * mention, `{winner}` the winner's. One entry per special role.
 */
/** For a role-win notice: the paragraph it replaces in the panel's notice, when there (else it is added under). */
export const ROLE_WIN_REPLACES: Record<string, string> = { 'second-love': RAMONU_TEASER };

export const ROLE_WIN_NOTICES: Record<string, string> = {
    // Added under the panel's current notice (owner, 2026-11-25), not in place of it.
    'second-love': "To Ramonu, she's always cared about the track. That's how she ended up recruiting you too. And yet, as her eyes waver for just a moment, trying to meet yours... you feel your heart swaying on the same beat. {role}",
};

/** Sets a role's win notice (`ROLE_WIN_NOTICES[key]`) under every panel of `guild`. Returns how many were set. */
export async function postRoleWinNotice(client: Client, guild: Guild, key: string, fill: { roleId: string | null; winnerId: string }): Promise<number> {
    const template = ROLE_WIN_NOTICES[key];
    if (!template) return 0;
    const text = template.replaceAll('{role}', fill.roleId ? `<@&${fill.roleId}>` : '').replaceAll('{winner}', `<@${fill.winnerId}>`).trim();
    let set = 0;
    for (const panel of await prisma.timerPanel.findMany({ where: { guildId: guild.id } })) {
        // The win takes the teaser's place (owner, 2026-11-28); without one it goes under what the panel says.
        const current = panel.notice?.trim() ?? '';
        const replaces = ROLE_WIN_REPLACES[key];
        const combined = replaces && current.includes(replaces) ? current.replace(replaces, text) : current ? `${current}\n\n${text}` : text;
        const result = await setPanelNotice(client, guild, panel.channelId, combined).catch((e) => {
            console.error(`Timer role-win notice ${key} failed in ${panel.channelId}:`, e instanceof Error ? e.message : e);
            return 'failed' as const;
        });
        if (result === 'saved') set += 1;
    }
    return set;
}

// ─── Sticky ───────────────────────────────────────────────────────────────────

/** The sticky moves down once the channel has been quiet this long... */
export const STICKY_QUIET_MS = 30_000;
/** ...or this long after the first post above it, if the chat never pauses. */
export const STICKY_MAX_WAIT_MS = 180_000;

/** A pending move per channel: its timeout and when the first post came in. */
const stickyTimers = new Map<string, { timer: NodeJS.Timeout; since: number }>();
/** Channels whose sticky is being re-posted right now. */
const restoring = new Set<string>();

/** How long to wait before moving the sticky, the first post above it having come at `since`. */
export function stickyDelay(since: number, now: number): number {
    return Math.max(0, Math.min(STICKY_QUIET_MS, since + STICKY_MAX_WAIT_MS - now));
}

/**
 * What to do with a sticky, given the messages posted after it (`newer`, by
 * id) and the ids of the timer pings still up (`livePings`):
 *
 *   none     nothing is under it; it is at the bottom
 *   wait     a ping is still up under it: pings stay at the bottom, so the
 *            sticky moves once the ping is deleted (that checks again)
 *   repost   only other messages are under it: move it below them
 */
export function stickyAction(newer: readonly string[], livePings: ReadonlySet<string>): 'none' | 'wait' | 'repost' {
    if (newer.length === 0) return 'none';
    return newer.some((id) => livePings.has(id)) ? 'wait' : 'repost';
}

/**
 * Something happened in `channelId` that may have left the sticky above other
 * messages: check it once the channel has been quiet (`stickyDelay`). Each
 * new call pushes the check back, up to `STICKY_MAX_WAIT_MS`.
 */
export function noteChannelActivity(client: Client, channelId: string, now = Date.now()): void {
    const pending = stickyTimers.get(channelId);
    const since = pending?.since ?? now;
    if (pending) clearTimeout(pending.timer);
    const timer = setTimeout(() => {
        stickyTimers.delete(channelId);
        void restoreSticky(client, channelId).catch((e) => console.error(`Timer sticky move failed in ${channelId}:`, e instanceof Error ? e.message : e));
    }, stickyDelay(since, now));
    timer.unref?.();
    stickyTimers.set(channelId, { timer, since });
}

/**
 * People whose posts may sit under the sticky: their posts never move it,
 * so a sneak peek stays at the very bottom. The next post by anyone else
 * moves the sticky below both. Owner, 2026-11-15: just the owner.
 */
export const STICKY_EXEMPT: readonly string[] = ['688006136690900996'];

/** messageCreate: a post by anyone but the bot (or `STICKY_EXEMPT`), in a channel with a sticky, schedules a check. */
export async function onChannelMessage(message: Message): Promise<void> {
    if (!message.inGuild() || message.author.id === message.client.user.id) return;
    if (STICKY_EXEMPT.includes(message.author.id)) return;
    if (!(await prisma.timerPanel.findUnique({ where: { channelId: message.channelId }, select: { channelId: true } }))) return;
    noteChannelActivity(message.client, message.channelId);
}

/**
 * Moves the sticky in `channelId` back to the bottom if other messages are
 * under it (see `stickyAction`). Returns what it decided.
 */
export async function restoreSticky(client: Client, channelId: string): Promise<'none' | 'wait' | 'repost' | 'skip'> {
    if (restoring.has(channelId)) {
        // A move is under way; look again after it.
        noteChannelActivity(client, channelId);
        return 'skip';
    }
    restoring.add(channelId);
    try {
        const panel = await prisma.timerPanel.findUnique({ where: { channelId } });
        if (!panel) return 'skip';
        const channel = await sendable(client, channelId);
        if (!channel) return 'skip';
        const last = panel.noticeMessageId ?? panel.panelMessageId;
        // Posts by STICKY_EXEMPT do not count: the sticky may sit above them.
        const newer = [...(await channel.messages.fetch({ after: last, limit: 50 })).entries()]
            .filter(([, m]) => !STICKY_EXEMPT.includes((m as { author?: { id?: string } }).author?.id ?? ''))
            .map(([id]) => id);
        const pings = await prisma.timerNotification.findMany({ where: { channelId, messageId: { in: newer } }, select: { messageId: true } });
        const action = stickyAction(newer, new Set(pings.map((p) => p.messageId)));
        if (action === 'repost') {
            const guild = client.guilds.cache.get(panel.guildId) ?? (await client.guilds.fetch(panel.guildId).catch(() => null));
            if (guild) await postPanelPair(client, guild, channelId);
        }
        return action;
    } finally {
        restoring.delete(channelId);
    }
}

/** On startup: check every sticky, for posts made while the bot was offline. */
export async function checkAllStickies(client: Client): Promise<void> {
    for (const panel of await prisma.timerPanel.findMany({ select: { channelId: true } })) noteChannelActivity(client, panel.channelId);
}

/** Marks a guild's live boards for redrawing, e.g. after a run finishes. */
export function markLiveBoardsDirty(guildId: string): void {
    dirtyGuilds.add(guildId);
}

/** Marks every live board for redrawing now, throttle aside: a new day has begun. */
export async function markAllLiveBoardsDirty(): Promise<void> {
    for (const panel of await prisma.timerPanel.findMany({ select: { guildId: true, channelId: true } })) {
        dirtyGuilds.add(panel.guildId);
        lastDrawn.delete(panel.channelId);
    }
}

/**
 * Redraws the live boards of dirty guilds whose last redraw is old enough.
 * A guild stays dirty until all its boards are redrawn, so a run finishing
 * inside the throttle still shows on the next pass.
 */
export async function flushLiveBoards(client: Client, now = Date.now()): Promise<void> {
    for (const guildId of [...dirtyGuilds]) {
        const panels = await prisma.timerPanel.findMany({ where: { guildId } });
        const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId).catch(() => null));
        if (!guild) {
            dirtyGuilds.delete(guildId);
            continue;
        }
        let waiting = false;
        for (const panel of panels) {
            if (!panel.boardMessageId) continue;
            if (now - (lastDrawn.get(panel.channelId) ?? 0) < BOARD_REFRESH_MS) {
                waiting = true;
                continue;
            }
            lastDrawn.set(panel.channelId, now);
            try {
                const channel = await sendable(client, panel.channelId);
                const message = await channel?.messages.fetch(panel.boardMessageId);
                await message?.edit({ files: [await liveBoardFile(guild)], attachments: [] });
            } catch (e) {
                // Deleted by hand, or the channel is gone; the next /timer panel posts a new one.
                console.error(`Timer live board refresh failed in ${panel.channelId}:`, e instanceof Error ? e.message : e);
            }
        }
        if (!waiting) dirtyGuilds.delete(guildId);
    }
}

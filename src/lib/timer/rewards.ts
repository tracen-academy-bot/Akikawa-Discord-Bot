import type { Guild } from 'discord.js';
import type { TimerSettings } from '@prisma/client';
import { prisma } from '../../db/prisma';
import { TRAINING_MINUTES, dayKey, getLeaderboard, type LeaderboardRow } from './service';

/**
 * Timer rewards: the weekly roles and milestone roles.
 *
 * Weeks run Monday 00:00 to Sunday 24:00 in the timer's day timezone (JST by
 * default, `TIMER_STREAK_TIMEZONE`), the same day boundaries as streaks. A run
 * belongs to the week its 50 minutes ended in (`completedAt`).
 *
 * After a week ends, its places 1-2 by runs take the guild's top role and
 * places 3-5 its second role, and last week's holders who are no longer in
 * a role's places lose it. Ties go to whoever reached their final count first.
 * The award waits `AWARD_GRACE_MS` into the new week so every run of the old
 * one is recorded, and is claimed in the database so it happens once even
 * across restarts or two overlapping ticks.
 *
 * Milestone roles are given the moment a run brings a trainer's total to the
 * milestone, and to everyone already past it when the milestone is added. By
 * default they form a ladder: a trainer holds only the highest one reached,
 * so reaching the next takes the lower ones off. With the ladder off they
 * stack and are kept for good.
 */

/** Places on the boards' podium (shown in their place colours). */
export const TOP_PLACES = 3;

/**
 * The weekly tiers, by place: places 1 to `TOP_ROLE_PLACES` (Abusers), then
 * up to `SECOND_ROLE_PLACES` (Enjoyers), then up to `AWARD_PLACES`
 * (Regulars). Each tier has an optional role (`topRoleId`, `secondRoleId`,
 * `thirdRoleId`) and a special-chance boost held until the next week's
 * results (owner, 2026-11-18: 5/3/1).
 */
export const TOP_ROLE_PLACES = 2;
export const SECOND_ROLE_PLACES = 5;
export const AWARD_PLACES = 10;

export type WeeklyTierId = 'top' | 'second' | 'third';

/** One weekly tier: its places, default name, and boost. */
export interface WeeklyTier {
    id: WeeklyTierId;
    from: number;
    to: number;
    /** Shown on the boards when the tier has no role set. */
    name: string;
    chance: number;
    /** The boost's line in `/timer boosts`. */
    label: string;
}

export const WEEKLY_TIERS: readonly WeeklyTier[] = [
    { id: 'top', from: 1, to: TOP_ROLE_PLACES, name: 'Abusers', chance: 0.05, label: 'Abusers: The practice track has your name carved into it.' },
    { id: 'second', from: TOP_ROLE_PLACES + 1, to: SECOND_ROLE_PLACES, name: 'Enjoyers', chance: 0.03, label: "Enjoyers: You've worn a groove into the practice track." },
    { id: 'third', from: SECOND_ROLE_PLACES + 1, to: AWARD_PLACES, name: 'Regulars', chance: 0.01, label: 'Regulars: Akikawa nods as you head out for another run.' },
];

/** The tier that place `place` (1-based) falls in, or undefined past the last. */
export function tierForPlace(place: number): WeeklyTier | undefined {
    return WEEKLY_TIERS.find((t) => place >= t.from && place <= t.to);
}

/** "places 1–2", "places 3–5", "places 6–10": a weekly tier's places, for the text. */
export function placesLabel(tier: WeeklyTierId): string {
    const t = WEEKLY_TIERS.find((x) => x.id === tier)!;
    return `places ${t.from}–${t.to}`;
}

/**
 * One line naming the weekly tiers and their places, for the boards
 * (owner, 2026-11-18): "1–2 Abusers · 3–5 Enjoyers · 6–10 Regulars". A
 * tier with a role shows the role's name; one without, the tier's name.
 */
export function weeklyRolesLine(topRoleName: string | null, secondRoleName: string | null, thirdRoleName: string | null = null): string {
    const names = [topRoleName, secondRoleName, thirdRoleName];
    return WEEKLY_TIERS.map((t, i) => `${t.from}–${t.to} ${names[i] ?? t.name}`).join(' · ');
}

/**
 * The weekly tier a trainer holds: their place in the latest awarded week,
 * held until the next week's results. Undefined when they placed below the
 * tiers or the guild has no awards.
 */
export async function weeklyTierOf(guildId: string, discordUserId: string): Promise<WeeklyTier | undefined> {
    const settings = await prisma.timerSettings.findUnique({ where: { guildId } });
    if (!settings?.lastAwardedWeek) return undefined;
    const award = await prisma.timerWeeklyAward.findFirst({ where: { guildId, week: settings.lastAwardedWeek, discordUserId } });
    return award ? tierForPlace(award.place) : undefined;
}

/** How long into a new week the old one is awarded. */
const AWARD_GRACE_MS = 15 * 60_000;

/** A week's standing for one trainer. */
export interface WeekRow extends LeaderboardRow {
    /** When their last run of the week ended: the earlier, the better in a tie. */
    lastAt: Date;
}

/** The `YYYY-MM-DD` key `days` after `key`, on the calendar (no time zone). */
export function shiftKey(key: string, days: number): string {
    const date = new Date(`${key}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** The week containing `date`, as its Monday's day key. */
export function weekKey(date: Date): string {
    const today = dayKey(date);
    // 0 is Sunday; Monday starts the week.
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    return shiftKey(today, -((weekday + 6) % 7));
}

/**
 * When the week containing `now` ends: the first moment that is in the next
 * week, to the minute. Found by search rather than time zone arithmetic, so
 * it is right for whatever `TIMER_STREAK_TIMEZONE` says.
 */
export function nextWeekStart(now = new Date()): Date {
    const current = weekKey(now);
    const step = 60 * 60_000;
    let after = now.getTime();
    while (weekKey(new Date(after)) === current) after += step;
    // The change is within the last hour stepped; narrow it to the minute.
    let before = after - step;
    while (after - before > 60_000) {
        const mid = before + Math.floor((after - before) / 2);
        if (weekKey(new Date(mid)) === current) before = mid;
        else after = mid;
    }
    return new Date(Math.ceil(after / 60_000) * 60_000);
}

/** "Oct 19 – Oct 25" for a week key. */
export function weekLabel(week: string): string {
    const format = (key: string) =>
        new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return `${format(week)} – ${format(shiftKey(week, 6))}`;
}

/**
 * Everyone's runs in a week, most first; ties go to whoever reached their
 * count first.
 */
export function getWeekStandings(guildId: string, week: string): Promise<WeekRow[]> {
    return standingsBetween(guildId, week, shiftKey(week, 6));
}

/**
 * Everyone's runs from day key `first` to `last` inclusive, most first;
 * ties go to whoever reached their count first.
 */
async function standingsBetween(guildId: string, first: string, last: string): Promise<WeekRow[]> {
    // A day either side covers any time zone; the day keys then decide.
    const from = new Date(new Date(`${first}T00:00:00Z`).getTime() - 86_400_000);
    const to = new Date(new Date(`${shiftKey(last, 1)}T00:00:00Z`).getTime() + 86_400_000);
    const runs = await prisma.trainingRun.findMany({
        where: { guildId, completedAt: { gte: from, lt: to } },
        select: { discordUserId: true, completedAt: true },
    });
    const byUser = new Map<string, WeekRow>();
    for (const run of runs) {
        const key = dayKey(run.completedAt);
        if (key < first || key > last) continue;
        const row = byUser.get(run.discordUserId) ?? { discordUserId: run.discordUserId, runs: 0, minutes: 0, lastAt: run.completedAt };
        row.runs += 1;
        row.minutes += TRAINING_MINUTES;
        if (run.completedAt > row.lastAt) row.lastAt = run.completedAt;
        byUser.set(run.discordUserId, row);
    }
    return [...byUser.values()].sort((a, b) => b.runs - a.runs || a.lastAt.getTime() - b.lastAt.getTime());
}

/** Leaderboard windows: this week so far, last week's final standings, and the rolling ones. */
export type BoardPeriod = 'thisweek' | 'lastweek' | 'month' | 'all';

/** A leaderboard and the week it covers, when it is a week. */
export interface Board {
    period: BoardPeriod;
    /** The top `limit` rows. */
    rows: LeaderboardRow[];
    week: string | null;
    /** Runs and trainers over the whole window, not only the rows shown. */
    totalRuns: number;
    trainers: number;
}

/** The leaderboard for a window, top `limit` rows. */
export async function getBoard(guildId: string, period: BoardPeriod, limit = 15, now = new Date()): Promise<Board> {
    if (period === 'thisweek') return boardForWeek(guildId, weekKey(now), period, limit);
    if (period === 'lastweek') return boardForWeek(guildId, shiftKey(weekKey(now), -7), period, limit);
    // Every trainer, so the totals cover the window; a guild has hundreds at most.
    return boardOf(period, null, await getLeaderboard(guildId, period, 100_000), limit);
}

/**
 * Today's leaderboard (the day in the timer's time zone), top `limit` rows,
 * for the live board.
 */
export async function getDayBoard(guildId: string, limit = 5, now = new Date()): Promise<Board> {
    const today = dayKey(now);
    return boardOf('thisweek', today, await standingsBetween(guildId, today, today), limit);
}

/** The leaderboard for one week; `period` says whether it is shown as live or final. */
export async function boardForWeek(guildId: string, week: string, period: 'thisweek' | 'lastweek', limit = 15): Promise<Board> {
    return boardOf(period, week, await getWeekStandings(guildId, week), limit);
}

/** A board from every trainer's row: the top `limit`, and totals over all. */
function boardOf(period: BoardPeriod, week: string | null, all: LeaderboardRow[], limit: number): Board {
    return {
        period,
        week,
        rows: all.slice(0, limit),
        totalRuns: all.reduce((sum, r) => sum + r.runs, 0),
        trainers: all.length,
    };
}

// ─── Settings ─────────────────────────────────────────────────────────────────

/** A guild's reward settings, or null before `/timer rewards` was first used. */
export function getTimerSettings(guildId: string): Promise<TimerSettings | null> {
    return prisma.timerSettings.findUnique({ where: { guildId } });
}

/**
 * Saves reward settings. A new row starts as awarded up to the week before
 * last, so the next tick awards last week straight away and posts its
 * results (Fwoxie, 2026-10-26: "probably post last week's results too").
 * Older weeks are never awarded: the award always covers the latest week
 * that has ended.
 */
export function saveTimerSettings(
    guildId: string,
    change: { topRoleId?: string | null; secondRoleId?: string | null; thirdRoleId?: string | null; announceChannelId?: string | null; secondLoveRoleId?: string | null; tirelessRoleId?: string | null },
    now = new Date(),
): Promise<TimerSettings> {
    return prisma.timerSettings.upsert({
        where: { guildId },
        create: { guildId, ...change, lastAwardedWeek: shiftKey(weekKey(now), -14) },
        update: change,
    });
}

/** Milestone roles, smallest first. */
export function getMilestoneRoles(guildId: string) {
    return prisma.timerMilestoneRole.findMany({ where: { guildId }, orderBy: { runs: 'asc' } });
}

/**
 * Why the bot cannot give `roleId`, or null when it can: the role must exist,
 * not belong to an integration, not be @everyone, and sit below the bot's
 * highest role.
 */
export async function roleProblem(guild: Guild, roleId: string): Promise<string | null> {
    const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
    if (!role) return 'That role no longer exists.';
    if (role.id === guild.id) return 'The @everyone role cannot be given out.';
    if (role.managed) return `\`${role.name}\` belongs to an integration and cannot be given out.`;
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (!me) return 'I could not check my own roles.';
    if (role.position >= me.roles.highest.position) {
        return `\`${role.name}\` is above my highest role, so I cannot give it. Move my role above it in Server Settings → Roles.`;
    }
    return null;
}

/** Adds or removes a role, logging rather than failing when the member left or Discord refuses. */
async function setRole(guild: Guild, userId: string, roleId: string, give: boolean): Promise<boolean> {
    try {
        const member = await guild.members.fetch(userId);
        // Only a real change counts: removing a role they do not hold is not one.
        if (!give && !member.roles.cache.has(roleId)) return false;
        if (give) await member.roles.add(roleId, 'Timer reward');
        else await member.roles.remove(roleId, 'Timer reward: next week awarded');
        return true;
    } catch (e) {
        console.error(`Timer reward: could not ${give ? 'give' : 'remove'} role ${roleId} for ${userId}:`, e instanceof Error ? e.message : e);
        return false;
    }
}

/** A reward role the bot keeps: where its id is saved, and the name it is found or made under. */
export interface RewardRole {
    key: 'top' | 'second' | 'third' | 'secondLove' | 'tireless';
    field: 'topRoleId' | 'secondRoleId' | 'thirdRoleId' | 'secondLoveRoleId' | 'tirelessRoleId';
    /** The role's name in the server: used to find it when no id is saved, and to make it. */
    name: string;
    /** What earns it, for the website. */
    earnedBy: string;
    /** True when a trainer earns it once and keeps it: found or made by the bot the first time it is earned. */
    earned: boolean;
    /**
     * Its colours, forced (owner, 2026-12-28: "just force color change"): a
     * gradient from `primary` to `secondary`; where the server refuses a
     * gradient, `primary` alone. Set whenever the role does not have them, at
     * startup included, so a colour picked in Discord does not last.
     */
    colors?: { primary: number; secondary: number };
}

/** 『Late Night Darling』 (owner, 2026-12-28; picked from ten sets, "clean for now"): a night blue into a sunrise peach, dawn after the all-nighter. */
export const LATE_NIGHT_COLORS = { primary: 0x5b6cff, secondary: 0xff9e7a } as const;

/** What to pass as a role's `colors`: the gradient, or the first colour alone. */
export function rewardRoleColors(colors: { primary: number; secondary: number }, gradients: boolean): { primaryColor: number; secondaryColor?: number } {
    return gradients ? { primaryColor: colors.primary, secondaryColor: colors.secondary } : { primaryColor: colors.primary };
}

/**
 * Forces a reward role's colours: nothing when it already has the gradient;
 * else the gradient, and if Discord refuses that (no gradient roles), the
 * first colour alone unless it is already that. Returns what was set.
 */
export async function forceRoleColors(
    role: { color?: number; colors?: { primaryColor: number; secondaryColor?: number | null }; edit: (o: { colors: object; reason?: string }) => Promise<unknown> },
    colors: { primary: number; secondary: number },
    reason: string,
): Promise<'kept' | 'gradient' | 'solid' | 'failed'> {
    const primary = role.colors?.primaryColor ?? role.color ?? 0;
    const secondary = role.colors?.secondaryColor ?? null;
    if (primary === colors.primary && secondary === colors.secondary) return 'kept';
    try {
        await role.edit({ colors: rewardRoleColors(colors, true), reason });
        return 'gradient';
    } catch {
        if (primary === colors.primary && secondary === null) return 'kept';
        try {
            await role.edit({ colors: rewardRoleColors(colors, false), reason });
            return 'solid';
        } catch {
            return 'failed';
        }
    }
}

/** At startup: every saved reward role with colours gets them (`forceRoleColors`). Returns how many were looked at. */
export async function refreshRewardRoleColors(guildOf: (guildId: string) => Promise<Guild | null>): Promise<number> {
    let seen = 0;
    for (const def of REWARD_ROLES.filter((r) => r.colors)) {
        for (const row of await prisma.timerSettings.findMany({ where: { [def.field]: { not: null } }, select: { guildId: true } })) {
            const guild = await guildOf(row.guildId).catch(() => null);
            if (!guild) continue;
            await ensureRewardRole(guild, def.key, row.guildId);
            seen += 1;
        }
    }
    return seen;
}

/**
 * Every reward role (owner, 2026-12-28: the bot controls them). A saved id
 * wins; with none, a role of this name is taken over as it is (nobody loses
 * it, nothing about it changes); with none of that name, the bot makes one.
 * After that the id is what counts, so the role can be renamed in Discord.
 * The weekly ones are only found or made when asked on the website: unset
 * means "no weekly role" (`/timer rewards off`).
 */
export const REWARD_ROLES: readonly RewardRole[] = [
    { key: 'top', field: 'topRoleId', name: 'Autorun Abusers', earnedBy: `Weekly, places 1–${TOP_ROLE_PLACES}`, earned: false },
    { key: 'second', field: 'secondRoleId', name: 'Autorun Enjoyers', earnedBy: `Weekly, places ${TOP_ROLE_PLACES + 1}–${SECOND_ROLE_PLACES}`, earned: false },
    { key: 'third', field: 'thirdRoleId', name: 'Autorun Regulars', earnedBy: `Weekly, places ${SECOND_ROLE_PLACES + 1}–${AWARD_PLACES}`, earned: false },
    { key: 'secondLove', field: 'secondLoveRoleId', name: "Ramonu's Second Love", earnedBy: "A forced success at Ramonu's Remedial Rehearsal", earned: true },
    { key: 'tireless', field: 'tirelessRoleId', name: '『Late Night Darling』', earnedBy: 'Finishing Set 5.3, Tracen After Dark: The Tireless', earned: true, colors: LATE_NIGHT_COLORS },
];

/** The reward role with this key. */
export function rewardRole(key: RewardRole['key']): RewardRole {
    return REWARD_ROLES.find((r) => r.key === key)!;
}

/**
 * Which existing role to use for a reward role, or null to make one: the
 * saved one if the server still has it, else one with the same name (case
 * and outer spaces aside) that is not @everyone or an integration's.
 */
export function adoptableRole(roles: readonly { id: string; name: string; managed?: boolean }[], savedId: string | null, name: string, guildId: string): string | null {
    if (savedId && roles.some((r) => r.id === savedId)) return savedId;
    const wanted = name.trim().toLowerCase();
    return roles.find((r) => r.id !== guildId && !r.managed && r.name.trim().toLowerCase() === wanted)?.id ?? null;
}

/**
 * The id of the guild's role for `key`, found or made (see `REWARD_ROLES`),
 * and saved. Null when it could not be made (no Manage Roles). When the
 * server's roles cannot be read at all, the saved id is trusted.
 */
export async function ensureRewardRole(guild: Guild, key: RewardRole['key'], guildId: string = guild.id, now = new Date()): Promise<string | null> {
    const def = rewardRole(key);
    const saved = (await getTimerSettings(guildId).catch(() => null))?.[def.field] ?? null;
    try {
        const all = [...(await guild.roles.fetch()).values()];
        let roleId = adoptableRole(all, saved, def.name, guildId);
        if (!roleId) {
            roleId = (await guild.roles.create({ name: def.name, permissions: [], mentionable: false, reason: `Timer reward role: ${def.earnedBy}` })).id;
            console.log(`Timer reward role "${def.name}" made in ${guildId}: ${roleId}.`);
        }
        // Its colours, forced. A failure here (a role above mine) is not fatal.
        if (def.colors) {
            const role = (await guild.roles.fetch(roleId).catch(() => null)) as Parameters<typeof forceRoleColors>[0] | null;
            if (role && typeof role.edit === 'function') {
                const result = await forceRoleColors(role, def.colors, `Timer reward role: ${def.earnedBy}`);
                if (result !== 'kept') console.log(`Timer reward role "${def.name}" colours in ${guildId}: ${result}.`);
            }
        }
        if (roleId !== saved) {
            // A new settings row counts last week as awarded: making a role must not set off a weekly award.
            await prisma.timerSettings.upsert({
                where: { guildId },
                create: { guildId, [def.field]: roleId, lastAwardedWeek: shiftKey(weekKey(now), -7) },
                update: { [def.field]: roleId },
            });
        }
        return roleId;
    } catch (e) {
        console.warn(`Timer reward role "${def.name}": could not find or make it in ${guildId}:`, e instanceof Error ? e.message : e);
        return saved;
    }
}

/**
 * Gives a trainer the guild's role for finishing Set 5.3, The Tireless
 * (`TimerSettings.tirelessRoleId`; owner, 2026-12-28). Returns the role and
 * whether they already had it, or null when it could not be found, made or
 * given. Nothing is recorded here: the find of Signatures is the record,
 * so a role set later still reaches them (`giveTirelessToFinishers`).
 */
export async function grantTireless(guild: Guild | null, guildId: string, userId: string): Promise<{ roleId: string; had: boolean } | null> {
    if (!guild) {
        console.warn(`The Tireless: guild ${guildId} unavailable; could not give the role to ${userId}.`);
        return null;
    }
    const roleId = await ensureRewardRole(guild, 'tireless', guildId);
    if (!roleId) {
        console.warn(`The Tireless: no role could be found or made in ${guildId}; ${userId} finished Set 5.3.`);
        return null;
    }
    try {
        const member = await guild.members.fetch(userId);
        if (member.roles.cache.has(roleId)) return { roleId, had: true };
        await member.roles.add(roleId, 'The Tireless: finished Set 5.3');
        return { roleId, had: false };
    } catch (e) {
        console.warn(`The Tireless: could not give ${roleId} to ${userId}:`, e instanceof Error ? e.message : e);
        return null;
    }
}

/** What Signatures' ping adds for the role just given: nothing when none was, or they already had it. */
export function tirelessRoleLine(role: { roleId: string; had: boolean } | null): string {
    return role && !role.had ? `\n-# You obtained <@&${role.roleId}>.` : '';
}

/**
 * Gives the guild's Tireless role to every trainer who has already finished
 * Set 5.3 (found `specialId`), for when the role is set after someone
 * finished. Returns how many received it now.
 */
export async function giveTirelessToFinishers(guild: Guild, specialId: string): Promise<number> {
    const finishers = await prisma.rareOpenerHit.findMany({ where: { guildId: guild.id, specialId }, select: { discordUserId: true }, distinct: ['discordUserId'] });
    let given = 0;
    for (const f of finishers) if ((await grantTireless(guild, guild.id, f.discordUserId))?.had === false) given += 1;
    return given;
}

/**
 * Gives a trainer the guild's "Ramonu's Second Love" role
 * (`TimerSettings.secondLoveRoleId`) for a forced success at Ramonu's
 * Remedial Rehearsal. Returns the role and whether they already had it, or
 * null (with a warning logged) when no role is set, the guild is unknown, or
 * Discord refuses (permissions, the member left): the ping then shows its
 * text without the role footer.
 */
export async function grantSecondLove(guild: Guild | null, guildId: string, userId: string): Promise<{ roleId: string; had: boolean } | null> {
    // Theirs for good: the Rehearsal is done for auto-off (`doneSpecialIds`), role set or not.
    await prisma.timerUserSettings
        .upsert({ where: { guildId_discordUserId: { guildId, discordUserId: userId } }, create: { guildId, discordUserId: userId, secondLove: true }, update: { secondLove: true } })
        .catch((e) => console.warn(`Ramonu's Second Love: could not record it for ${userId} in ${guildId}:`, e instanceof Error ? e.message : e));
    // The server's first forced success ends Ramonu's own buff (`SeasonalBuff.endsOnSecondLove`).
    await prisma.timerSecondLove
        .upsert({ where: { guildId }, create: { guildId, firstUserId: userId }, update: {} })
        .catch((e) => console.warn(`Ramonu's Second Love: could not record the first for ${guildId}:`, e instanceof Error ? e.message : e));
    // Found or made by the bot when there is none (`REWARD_ROLES`).
    const roleId = guild ? await ensureRewardRole(guild, 'secondLove', guildId) : ((await getTimerSettings(guildId).catch(() => null))?.secondLoveRoleId ?? null);
    if (!roleId) {
        console.warn(`Ramonu's Second Love: no role set for guild ${guildId} (/timer rewards second_love_role); ${userId} earned it.`);
        return null;
    }
    if (!guild) {
        console.warn(`Ramonu's Second Love: guild ${guildId} unavailable; could not give ${roleId} to ${userId}.`);
        return null;
    }
    try {
        const member = await guild.members.fetch(userId);
        if (member.roles.cache.has(roleId)) return { roleId, had: true };
        await member.roles.add(roleId, "Ramonu's Second Love: a forced success at her Remedial Rehearsal");
        return { roleId, had: false };
    } catch (e) {
        console.warn(`Ramonu's Second Love: could not give ${roleId} to ${userId}:`, e instanceof Error ? e.message : e);
        return null;
    }
}

// ─── Milestones ───────────────────────────────────────────────────────────────

/** Whether a guild's milestone roles form a ladder (the default) or stack. */
export async function milestoneLadder(guildId: string): Promise<boolean> {
    return (await prisma.timerMilestoneSettings.findUnique({ where: { guildId } }))?.ladder ?? true;
}

/** A milestone as the role rule reads it. */
export interface MilestoneRole {
    runs: number;
    roleId: string;
}

/**
 * The milestone roles a trainer with `total` runs should hold (`keep`) and
 * should not (`drop`). On a ladder that is the highest milestone reached,
 * and every other milestone role is dropped; stacked, every milestone
 * reached is kept and nothing is dropped.
 */
export function milestoneRolesFor(total: number, milestones: MilestoneRole[], ladder: boolean): { keep: string[]; drop: string[] } {
    const reached = milestones.filter((m) => m.runs <= total).sort((a, b) => a.runs - b.runs);
    if (!ladder) return { keep: [...new Set(reached.map((m) => m.roleId))], drop: [] };
    const top = reached.at(-1);
    const keep = top ? [top.roleId] : [];
    const drop = [...new Set(milestones.map((m) => m.roleId))].filter((r) => !keep.includes(r));
    return { keep, drop };
}

/** What applying the rule to one trainer did. */
interface RoleChange {
    added: string[];
    removed: string[];
}

/**
 * Brings one trainer's milestone roles in line with `plan`: adds what they
 * lack, removes what they hold and should not. Never throws; a member who
 * left changes nothing.
 */
async function applyMilestoneRoles(guild: Guild, userId: string, plan: { keep: string[]; drop: string[] }): Promise<RoleChange> {
    const change: RoleChange = { added: [], removed: [] };
    try {
        const member = await guild.members.fetch(userId);
        const has = (roleId: string) => member.roles.cache?.has(roleId);
        for (const roleId of plan.keep) {
            if (has(roleId)) continue;
            await member.roles.add(roleId, 'Timer milestone reached');
            change.added.push(roleId);
        }
        for (const roleId of plan.drop) {
            if (has(roleId) === false) continue;
            await member.roles.remove(roleId, 'Timer milestone: a higher one replaces it');
            change.removed.push(roleId);
        }
    } catch (e) {
        console.error(`Timer milestone: could not update roles for ${userId}:`, e instanceof Error ? e.message : e);
    }
    return change;
}

/**
 * Gives the milestone role for exactly `totalRuns`, if there is one, and on
 * a ladder takes the lower milestone roles off. Called after each recorded
 * run, which raises the total by one, so every milestone is met exactly
 * once. Returns the role given, or null.
 */
export async function awardMilestone(guild: Guild, userId: string, totalRuns: number): Promise<string | null> {
    const milestones = await getMilestoneRoles(guild.id);
    const milestone = milestones.find((m) => m.runs === totalRuns);
    if (!milestone) return null;
    const plan = milestoneRolesFor(totalRuns, milestones, await milestoneLadder(guild.id));
    const change = await applyMilestoneRoles(guild, userId, plan);
    return change.added.includes(milestone.roleId) ? milestone.roleId : null;
}

/** What syncing a guild's milestone roles did. */
export interface MilestoneSync {
    /** Trainers who gained a milestone role. */
    given: number;
    /** Milestone roles taken off (on a ladder, the lower ones). */
    removed: number;
}

/**
 * Brings every trainer's milestone roles in line with their run total: used
 * when a milestone is added and when the ladder is turned on or off.
 */
export async function syncMilestones(guild: Guild): Promise<MilestoneSync> {
    const milestones = await getMilestoneRoles(guild.id);
    const ladder = await milestoneLadder(guild.id);
    const totals = await prisma.trainingRun.groupBy({ by: ['discordUserId'], where: { guildId: guild.id }, _count: { _all: true } });
    const sync: MilestoneSync = { given: 0, removed: 0 };
    for (const t of totals) {
        const plan = milestoneRolesFor(t._count._all, milestones, ladder);
        // A trainer below every milestone holds none; only touch those who might.
        if (plan.keep.length === 0 && !ladder) continue;
        const change = await applyMilestoneRoles(guild, t.discordUserId, plan);
        if (change.added.length > 0) sync.given += 1;
        sync.removed += change.removed.length;
    }
    return sync;
}

// ─── Weekly award ─────────────────────────────────────────────────────────────

/** What one week's award did, for the announcement and the logs. */
export interface WeeklyAward {
    guildId: string;
    week: string;
    /** The week's top `AWARD_PLACES`, in order. */
    winners: WeekRow[];
    /** Last week's holders who lost a weekly role. */
    removed: string[];
}

/**
 * Awards every guild whose last week has not been awarded yet, once the new
 * week is `AWARD_GRACE_MS` old. `guildOf` finds a guild the bot is in.
 */
export async function runWeeklyAwards(guildOf: (guildId: string) => Promise<Guild | null>, now = new Date()): Promise<WeeklyAward[]> {
    // Until the grace has passed, "a quarter of an hour ago" is still last week.
    const current = weekKey(new Date(now.getTime() - AWARD_GRACE_MS));
    const due = shiftKey(current, -7);
    const pending = await prisma.timerSettings.findMany({
        where: { OR: [{ lastAwardedWeek: null }, { lastAwardedWeek: { lt: due } }] },
    });
    const done: WeeklyAward[] = [];
    for (const settings of pending) {
        // Claim the week so a second tick or process does not award it twice.
        const claimed = await prisma.timerSettings.updateMany({
            where: { guildId: settings.guildId, lastAwardedWeek: settings.lastAwardedWeek },
            data: { lastAwardedWeek: due },
        });
        if (claimed.count === 0) continue;

        const winners = (await getWeekStandings(settings.guildId, due)).slice(0, AWARD_PLACES);
        if (winners.length > 0) {
            await prisma.timerWeeklyAward.createMany({
                data: winners.map((w, i) => ({ guildId: settings.guildId, week: due, place: i + 1, discordUserId: w.discordUserId, runs: w.runs })),
                skipDuplicates: true,
            });
        }

        const removed: string[] = [];
        // Each role goes to its places; it comes off everyone from last week
        // who is not in those places now (whatever place they had, so a
        // holder from before the tiers, or one who moved tier, is covered).
        const tiers = [
            { roleId: settings.topRoleId, holders: winners.slice(0, TOP_ROLE_PLACES) },
            { roleId: settings.secondRoleId, holders: winners.slice(TOP_ROLE_PLACES, SECOND_ROLE_PLACES) },
            { roleId: settings.thirdRoleId, holders: winners.slice(SECOND_ROLE_PLACES, AWARD_PLACES) },
        ].filter((t): t is { roleId: string; holders: WeekRow[] } => t.roleId !== null);
        const guild = tiers.length > 0 ? await guildOf(settings.guildId) : null;
        if (guild) {
            const previous = settings.lastAwardedWeek
                ? await prisma.timerWeeklyAward.findMany({ where: { guildId: settings.guildId, week: settings.lastAwardedWeek } })
                : [];
            for (const tier of tiers) {
                const keep = new Set(tier.holders.map((w) => w.discordUserId));
                for (const holder of previous) {
                    if (keep.has(holder.discordUserId)) continue;
                    if ((await setRole(guild, holder.discordUserId, tier.roleId, false)) && !removed.includes(holder.discordUserId)) removed.push(holder.discordUserId);
                }
            }
            for (const tier of tiers) for (const w of tier.holders) await setRole(guild, w.discordUserId, tier.roleId, true);
        }
        done.push({ guildId: settings.guildId, week: due, winners, removed });
    }
    return done;
}

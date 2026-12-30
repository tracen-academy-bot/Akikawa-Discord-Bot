import type { Client, Guild } from 'discord.js';
import {
    claimExpiredNotifications,
    claimExpiredTimers,
    getPanelContext,
    listActiveTimers,
    dayKey,
    recordRun,
    scheduleNotificationDeletion,
    type CompletionSummary,
} from './service';
import { prisma } from '../../db/prisma';
import { refreshPanel } from './panel';
import { awardMilestone, getTimerSettings, grantSecondLove, refreshRewardRoleColors, grantTireless, tirelessRoleLine, runWeeklyAwards, type WeeklyAward } from './rewards';
import { displayName, weekResultsPost } from './boardImage';
import { applyOutcome, chooseOpener, groundedLeft, groundedSettings, wakeForNewLines, completionNotice, endBoostsHitBy, tickGuarantee, grantBoost, trainerPool, isRareOpener, lockedSetsFor, outcomeState, recentCommons, recordRareOpener, rememberCommon, storyHeadsUp, STORY_HEADS_UP, spendBoosts } from './rares';
import { extraChances, fortuneBaseAdjust } from './boosts';
import { tentUnlockNotice } from './fortune';
import { nextForcedPing } from './forced';
import { TIRELESS_BUFF, commonsFor, fillOpener, nightWeighted, outcomeLines, pickOpener, rarePoolFor, rollOutcome, setsUnlockedBy, specialByText, specialCredit, specialMediaPath, type RolledOutcome } from './openers';
import { pingBox, rainbowAccent } from './pingBox';
import { getUserSettings, pingMinutes } from './userSettings';
import { checkAllStickies, repostAllPanels, currentPanelMessageId, postRoleWinNotice, postScheduledNotices, runTirelessTakeover, TIRELESS_TAKEOVER_LIVE, flushLiveBoards, keepPanelAtBottom, markAllLiveBoardsDirty, markLiveBoardsDirty, noteChannelActivity } from './livePanel';

/**
 * Drives timer expiry and notification cleanup.
 *
 * Deliberately a polling loop over the database rather than a set of in-process
 * `setTimeout` handles. Timers therefore have no in-memory state to lose: a
 * restart resumes exactly where it left off, and the first tick after startup
 * fires everything that came due while the bot was down. That is the behaviour
 * the reference bot lacks, where a run ending during downtime is discarded.
 *
 * The queries are indexed on `expiresAt` / `deleteAt` and return nothing
 * almost every tick, so the polling cost is negligible.
 */

/** How often to check for due timers. */
const TICK_INTERVAL_MS = 10_000;

/**
 * A ping delayed by more than this is reported to the trainer as late, so a
 * surprising timestamp is explained rather than looking like a bug.
 */
const LATE_DELIVERY_THRESHOLD_S = 120;

/** How often to check whether a week needs awarding. */
const AWARD_CHECK_MS = 60_000;

export { PING_OPENERS, RARE_PING_OPENERS, RARE_OPENER_CHANCE, pickOpener } from './openers';
export { extraChances } from './boosts';

/**
 * The bold-led lines under an expiry ping's opener, one for each thing worth
 * celebrating: a special set it unlocked, a late delivery, the run's number,
 * a streak, a new milestone role. `milestoneRoleId` is a role the run just
 * earned; it is mentioned but, with only the user allowed to be pinged, does
 * not notify the role. `unlockedSets` are the names of sets this ping's
 * special just unlocked.
 */
export function pingExtraLines(
    summary: CompletionSummary,
    lagSeconds: number,
    milestoneRoleId: string | null = null,
    unlockedSets: readonly string[] = [],
    notices: readonly string[] = [],
): string[] {
    const lines: string[] = [];
    for (const name of unlockedSets) lines.push(`**Congrats!** ${name} unlocked!`);
    // A set completed by this ping (auto-off; see `completionNotice`).
    lines.push(...notices);

    if (lagSeconds > LATE_DELIVERY_THRESHOLD_S) {
        const minutes = Math.round(lagSeconds / 60);
        lines.push(`*Apologies! This run ended about ${minutes} minute${minutes === 1 ? '' : 's'} ago while I was offline. It still counts!*`);
    }

    if (summary.milestone !== null) {
        lines.push(
            summary.milestone === 1
                ? '**Debut!** Your very first run is on the record! Welcome to the track!'
                : `**Milestone!** That makes run #**${summary.milestone}**!`,
        );
    }
    if (summary.newLongestStreak) {
        lines.push(`**Record!** A new personal best: **${summary.currentStreakDays} days** in a row!`);
    } else if (summary.firstOfDay && summary.currentStreakDays > 1) {
        lines.push(`**Persistence!** **${summary.currentStreakDays} days** straight! Keep it going!`);
    }
    if (milestoneRoleId) lines.push(`**Promotion!** **${summary.totalRuns} runs** reached, and <@&${milestoneRoleId}> is yours!`);
    return lines;
}

/**
 * The whole expiry ping as text: the opener (a rare one 6% of the time),
 * then `pingExtraLines`. The ping itself posts as a box (`pingBox`); this
 * text form is what the tests read. `random` is injectable for tests.
 */
export function buildPingContent(
    discordUserId: string,
    summary: CompletionSummary,
    lagSeconds: number,
    milestoneRoleId: string | null = null,
    random: () => number = Math.random,
    opener?: string,
    unlockedSets: readonly string[] = [],
): string {
    const filled = fillOpener(opener ?? pickOpener(random()), discordUserId);
    return [filled, ...pingExtraLines(summary, lagSeconds, milestoneRoleId, unlockedSets)].join('\n');
}

/**
 * A ping's main text: the filled opener, then what its outcome adds (its
 * footer, or a forced success's paragraph and role footer). The channel ping
 * and its DM copy both use this one text, so they show the same outcome.
 */
export function pingText(opener: string, discordUserId: string, rolled: RolledOutcome | null = null, role: { roleId: string; had: boolean } | null = null): string {
    const added = rolled ? outcomeLines(rolled, discordUserId, role) : '';
    return [fillOpener(opener, discordUserId), ...(added ? [added] : [])].join('\n');
}

/** A guild the bot is in, from the cache or Discord; null when it is not. */
async function guildOf(client: Client, guildId: string): Promise<Guild | null> {
    return client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId).catch(() => null));
}

/** Posts a week's final board where the guild asked for it, pinging the winners. */
async function announceAward(client: Client, award: WeeklyAward): Promise<void> {
    const settings = await getTimerSettings(award.guildId);
    if (!settings?.announceChannelId) return;
    const guild = await guildOf(client, award.guildId);
    const channel = await client.channels.fetch(settings.announceChannelId).catch(() => null);
    if (!guild || !channel?.isTextBased() || !('send' in channel)) return;
    await channel.send(await weekResultsPost(guild, award.week, true));
    // Keep the timer panel below the results when they share a channel.
    await keepPanelAtBottom(client, guild, settings.announceChannelId);
}

/** Awards any week that has ended and announces it. */
async function processWeeklyAwards(client: Client): Promise<void> {
    const awards = await runWeeklyAwards((guildId) => guildOf(client, guildId));
    for (const award of awards) {
        try {
            await announceAward(client, award);
        } catch (e) {
            console.error(`Timer weekly award post failed for guild ${award.guildId}:`, e);
        }
    }
}

/** Delivers every timer that has reached zero. */
async function processExpiredTimers(client: Client): Promise<void> {
    const now = new Date();
    const expired = await claimExpiredTimers(now);
    if (expired.length === 0) return;

    // Panels are refreshed once per panel after all pings are sent, rather than
    // once per timer, so a batch recovered after downtime does not trigger a
    // burst of near-identical edits against Discord's rate limit.
    const panels = new Map<string, { channelId: string; messageId: string; guildId: string }>();

    for (const timer of expired) {
        try {
            const lagSeconds = Math.max(0, Math.round((now.getTime() - timer.expiresAt.getTime()) / 1000));
            const summary = await recordRun(timer, now);
            // A milestone that cannot be given must not cost the trainer their ping.
            let milestoneRoleId: string | null = null;
            try {
                const guild = await guildOf(client, timer.guildId);
                if (guild) milestoneRoleId = await awardMilestone(guild, timer.discordUserId, summary.totalRuns);
            } catch (e) {
                console.error(`Timer milestone check failed for user ${timer.discordUserId}:`, e);
            }

            const channel = await client.channels.fetch(timer.channelId);
            if (channel?.isTextBased() && 'send' in channel) {
                // The opener is picked once, from the sets the trainer has on,
                // so the line posted is the one recorded.
                // A set auto-off turned off wakes (resting) when it gains a line they have not found.
                await wakeForNewLines(timer.guildId, timer.discordUserId).catch((e) => console.warn('Timer: waking sets failed:', e));
                // Grounded ("...Get Off the Gate!"): both After Dark sets count as off for these runs.
                const grounded = await groundedLeft(timer.guildId, timer.discordUserId);
                const settings = groundedSettings(await getUserSettings(timer.guildId, timer.discordUserId), grounded);
                const lockedSets = await lockedSetsFor(timer.guildId, timer.discordUserId);
                // Specials that wait on others (Special.after) stay out of the pool and the boosts until then.
                // The night shift (22:00-06:00 JST): After Dark lines count three times in the usual pool (`NIGHT_SHIFT_WEIGHT`).
                const pool = nightWeighted(await trainerPool(timer.guildId, timer.discordUserId, rarePoolFor(settings.disabledSets, lockedSets)), now);
                const extras = await Promise.all(
                    (await extraChances(timer.guildId, timer.discordUserId, settings, lockedSets, timer.earlyStart, pool)).map(async (e) => ({
                        ...e,
                        pool: await trainerPool(timer.guildId, timer.discordUserId, e.pool),
                    })),
                );
                // Reminder lines don't repeat within 4 pings in a row (see COMMON_NO_REPEAT).
                const commons = commonsFor(await recentCommons(timer.guildId, timer.discordUserId));
                // Forced pings (forced.ts): a guaranteed special (a lesson, a guest, a rig),
                // then a story's next chapter (Set 5.3), then the tent's intro. The highest
                // priority due fires; the rest wait.
                const state = await outcomeState(timer.guildId, timer.discordUserId);
                // Rainbow borders left (a failed 3 AM Experiment), read before this ping changes it.
                const rainbowLeft = (await prisma.timerUserSettings.findUnique({ where: { guildId_discordUserId: { guildId: timer.guildId, discordUserId: timer.discordUserId } }, select: { rainbowRuns: true } }))?.rainbowRuns ?? 0;
                const forced = await nextForcedPing({ guildId: timer.guildId, discordUserId: timer.discordUserId, state, lockedSets, disabledSets: settings.disabledSets, now });
                const guaranteed = forced?.opener;
                // A forced scene (no special): the tent's intro.
                const intro = forced !== null && forced.opener === undefined;
                // A Fortune Tent curse lowers the base for the day, Boosts on or off.
                const baseAdjust = await fortuneBaseAdjust(timer.guildId, timer.discordUserId, now);
                const opener = intro ? '' : await chooseOpener(timer.guildId, timer.discordUserId, Math.random(), pool, extras, commons, guaranteed, baseAdjust);
                // A special with outcomes rolls one, once; a forced success gives its role first, so the footer can say so.
                const special = intro ? undefined : specialByText(opener);
                const rolled = special ? rollOutcome(special, Math.random(), state.losingStreak) : null;
                // The server's first Second Love also sets its win notice under every panel (ROLE_WIN_NOTICES).
                const firstLove = rolled?.forced ? !(await prisma.timerSecondLove.findUnique({ where: { guildId: timer.guildId } })) : false;
                const loveGuild = rolled?.forced ? await guildOf(client, timer.guildId) : null;
                const role = rolled?.forced ? await grantSecondLove(loveGuild, timer.guildId, timer.discordUserId) : null;
                if (firstLove && loveGuild) {
                    const loveRoleId = (await getTimerSettings(timer.guildId).catch(() => null))?.secondLoveRoleId ?? null;
                    await postRoleWinNotice(client, loveGuild, 'second-love', { roleId: loveRoleId, winnerId: timer.discordUserId }).catch((e) =>
                        console.warn(`Ramonu's Second Love: the win notice failed for ${timer.guildId}:`, e instanceof Error ? e.message : e),
                    );
                }
                // Finishing Set 5.3 (Signatures) gives the guild's Tireless role, when one is set; the ping says so.
                const tireless = special?.id === TIRELESS_BUFF.special ? await grantTireless(await guildOf(client, timer.guildId), timer.guildId, timer.discordUserId) : null;
                const text = intro ? forced!.text! : `${pingText(opener, timer.discordUserId, rolled, role)}${tirelessRoleLine(tireless)}`;
                // The first time a trainer gets a set's prerequisite, the ping says the set opened.
                const unlocked = setsUnlockedBy(opener, lockedSets).map((s) => s.name);
                // Completing a set rests it (or turns it off), said on this ping; saved after the find.
                const completion = isRareOpener(opener) ? await completionNotice(timer.guildId, timer.discordUserId, opener) : null;
                // Both Matikanes found (from the tent's opening): the ping says the tent opened.
                const tent = await tentUnlockNotice(timer.guildId, timer.discordUserId, opener, now);
                // Every ping posts as one Components V2 box: line, subtext, the
                // media and its credit when the line has them, then the extras.
                const payload = () =>
                    pingBox({
                        text,
                        mediaPath: specialMediaPath(opener),
                        credit: specialCredit(opener),
                        extraLines: pingExtraLines(summary, lagSeconds, milestoneRoleId, unlocked, [...(tent ? [tent.line] : []), ...(completion ? [completion.line] : [])]),
                        ...(rainbowLeft > 0 ? { accent: rainbowAccent(rainbowLeft) } : {}),
                    });
                const message = await channel.send({ ...payload(), allowedMentions: { users: [timer.discordUserId] } });
                // A grounded run is used up (before this ping's outcome can start it over).
                if (grounded > 0) await prisma.timerUserSettings.updateMany({ where: { guildId: timer.guildId, discordUserId: timer.discordUserId, groundedRuns: { gt: 0 } }, data: { groundedRuns: { decrement: 1 } } });
                // A rainbow ping (a failed 3 AM Experiment) uses one of its runs.
                if (rainbowLeft > 0) await prisma.timerUserSettings.updateMany({ where: { guildId: timer.guildId, discordUserId: timer.discordUserId, rainbowRuns: { gt: 0 } }, data: { rainbowRuns: { decrement: 1 } } });
                await scheduleNotificationDeletion(timer.channelId, message.id, pingMinutes(settings));
                // Boosts tick down only while on (off pauses them). A boost
                // this ping grants starts after it, with its full count. The
                // tent's intro ping rolls nothing, so it spends nothing either; nor
                // does a ping that spares them (`ForcedPing.sparesBoosts`: a story chapter).
                if (settings.boosts && !intro && !forced?.sparesBoosts) await spendBoosts(timer.guildId, timer.discordUserId);
                // A scheduled guarantee (Ramonu's lesson) counts down one run on every other ping.
                await tickGuarantee(timer.guildId, timer.discordUserId, opener);
                await tent?.record();
                await forced?.shown?.();
                if (intro) {
                    // A scene: no find, no common line to remember.
                } else if (!isRareOpener(opener)) await rememberCommon(timer.guildId, timer.discordUserId, opener);
                if (isRareOpener(opener)) {
                    await recordRareOpener(timer.guildId, timer.discordUserId, opener);
                    // The owner's heads-up: a trainer is closing in on the end of Set 5.3.
                    const headsUp = special ? await storyHeadsUp(timer.guildId, timer.discordUserId, special.id).catch(() => null) : null;
                    if (headsUp) {
                        const name = await guildOf(client, timer.guildId).then((g) => (g ? displayName(g, timer.discordUserId) : null)).catch(() => null);
                        await client.users
                            .fetch(STORY_HEADS_UP.owner)
                            .then((user) => user.send({ content: name ? `${headsUp}\n-# ${name}` : headsUp, allowedMentions: { parse: [] } }))
                            .catch((e) => console.warn('Timer heads-up DM failed (DMs closed?):', e instanceof Error ? e.message : e));
                    }
                    await completion?.record();
                    await grantBoost(timer.guildId, timer.discordUserId, opener);
                    // One-time boosts on this special end; then its outcome applies (boost, streak, guarantee).
                    await endBoostsHitBy(timer.guildId, timer.discordUserId, opener);
                    await applyOutcome(timer.guildId, timer.discordUserId, opener, rolled);
                }
                if (settings.dmPing) {
                    // A copy in their DMs; it pings nobody else and is not deleted.
                    await client.users
                        .fetch(timer.discordUserId)
                        .then((user) => user.send({ ...payload(), allowedMentions: { parse: [] } }))
                        .catch((e) => console.warn(`Timer DM to ${timer.discordUserId} failed (DMs closed?):`, e instanceof Error ? e.message : e));
                }
            }

            // The channel's current panel, which may have been reposted since
            // this run started; else the panel the run was started from.
            const panelId = (await currentPanelMessageId(timer.channelId)) ?? timer.panelMessageId;
            if (panelId) {
                panels.set(`${timer.channelId}:${panelId}`, { channelId: timer.channelId, messageId: panelId, guildId: timer.guildId });
            }
            markLiveBoardsDirty(timer.guildId);
        } catch (e) {
            // One undeliverable ping must not stall the rest of the batch. The
            // run is already recorded, so the trainer keeps credit for it.
            console.error(`Timer expiry failed for user ${timer.discordUserId}:`, e);
        }
    }

    for (const panel of panels.values()) {
        const [timers, context] = await Promise.all([
            listActiveTimers(panel.guildId),
            getPanelContext(panel.guildId),
        ]);
        await refreshPanel(client, panel.channelId, panel.messageId, timers, context);
    }
}

/** Removes expiry pings that have outlived their display time. */
async function processExpiredNotifications(client: Client): Promise<void> {
    const due = await claimExpiredNotifications(new Date());
    if (due.length === 0) return;
    const stickies = new Set((await prisma.timerPanel.findMany({ select: { channelId: true } })).map((p) => p.channelId));

    for (const notification of due) {
        try {
            const channel = await client.channels.fetch(notification.channelId);
            if (!channel?.isTextBased()) continue;
            await channel.messages.delete(notification.messageId);
        } catch {
            // Already deleted by a moderator, or the channel is gone. The row is
            // claimed either way, so this never retries forever.
        }
        // A sticky that waited for this ping (stickyAction 'wait') may move now.
        if (stickies.has(notification.channelId)) noteChannelActivity(client, notification.channelId);
    }
}

/**
 * Starts the scheduler.
 *
 * Ticks immediately on start so anything that expired during downtime is
 * delivered at once instead of waiting out a full interval.
 *
 * @returns A function that stops the loop.
 */
export function startScheduler(client: Client): () => void {
    let running = false;
    let lastAwardCheck = 0;
    // The day the live boards were last reset for; empty, so startup redraws them.
    let liveDay = '';

    const tick = async () => {
        // Skip if the previous tick is still working. Without this a slow batch
        // could overlap itself; the atomic DELETE...RETURNING claims would stay
        // correct, but the overlap would serve no purpose.
        if (running) return;
        running = true;
        try {
            await processExpiredTimers(client);
            await processExpiredNotifications(client);
            if (Date.now() - lastAwardCheck >= AWARD_CHECK_MS) {
                lastAwardCheck = Date.now();
                await processWeeklyAwards(client);
                // Notices scheduled for after the week's results (e.g. Monday 00:01 JST).
                await postScheduledNotices(client).catch((e) => console.error('Timer scheduled notices failed:', e));
                // Neo Universe's 24 hours with the notice, on a server's first Set 5.3 finish (owner, 2026-12-30).
                if (TIRELESS_TAKEOVER_LIVE) await runTirelessTakeover(client).catch((e) => console.error('Timer takeover failed:', e));
            }
            // A new day: every live board's "today" starts over.
            const today = dayKey(new Date());
            if (today !== liveDay) {
                liveDay = today;
                await markAllLiveBoardsDirty();
            }
            await flushLiveBoards(client);
        } catch (e) {
            console.error('Timer scheduler tick failed:', e);
        } finally {
            running = false;
        }
    };

    void tick();
    // Every panel is brought up to date at startup (owner, 2026-12-07), where
    // it is (owner, 2026-12-28), so database-side notice changes show; then
    // posts made while the bot was offline are checked against the sticky.
    // Reward roles with colours get them (owner, 2026-12-28: forced), so a deploy is enough to recolour one.
    void refreshRewardRoleColors((id) => guildOf(client, id))
        .then((n) => console.log(`Timer reward role colours checked at startup: ${n}.`))
        .catch((e) => console.error('Timer reward role colours failed:', e));
    void repostAllPanels(client)
        .then((n) => console.log(`Timer panels refreshed at startup: ${n}.`))
        .catch((e) => console.error('Timer panel repost failed:', e))
        .then(() => checkAllStickies(client))
        .catch((e) => console.error('Timer sticky check failed:', e));
    const handle = setInterval(() => void tick(), TICK_INTERVAL_MS);
    return () => clearInterval(handle);
}

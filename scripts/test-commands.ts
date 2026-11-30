/**
 * `/fans all|club|me`, `/uma-id` and `/fans circle config club:`, driven through
 * the real command handler with a fake Discord interaction and a real
 * Postgres.
 *
 * Seeds two circles in the current game month (the checks read the current
 * month): one with a trainer on pace, one behind, and one who left, its
 * report going to a thread; another with no channels. Then checks who may run
 * what, where, and what each command replies and posts.
 *
 *   DATABASE_URL=postgresql://... npm run test:commands
 */
import { Collection } from 'discord.js';

const OFFICER_ROLE = 'officer-role';
process.env.OFFICER_ROLE_IDS = OFFICER_ROLE;
// A plain channel standing in for #staff-commands.
process.env.STAFF_COMMANDS_CHANNEL_IDS = 'c-staff';
// No key: /fans all and club must still report from stored data, and say so.
delete process.env.EXTERNAL_API_KEY;

const GUILD = 'test-guild-commands';

/**
 * The server's roles, as the bot's cache holds them. Empty to start; the
 * name-matching checks add "Checkrose Trainer" and friends.
 */
const FAKE_GUILD = {
    id: GUILD,
    roles: { cache: new Collection<string, { id: string; name: string; members?: Collection<string, unknown> }>() },
    /** Whether the member list loads (the Server Members intent). */
    membersLoad: true,
    members: {
        fetch: async () => {
            if (!FAKE_GUILD.membersLoad) throw new Error('Used disallowed intents');
        },
    },
    /** Channels the bot can fetch, by ID; the club directory's live here. */
    channelsById: new Map<string, unknown>(),
    channels: { fetch: async (id: string) => FAKE_GUILD.channelsById.get(id) ?? null },
};

/** A member's role cache: the officer role if asked, plus any others. */
function roleCache(officer: boolean | undefined, roles: string[] = []) {
    return new Map([...(officer ? [OFFICER_ROLE] : []), ...roles].map((id) => [id, {}]));
}
let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got=${JSON.stringify(actual)} want=${JSON.stringify(expected)}`}`);
}

/** Everything a handler sent, in order. */
interface SentEmbed {
    title?: string;
    description?: string;
    fields?: { name: string; value: string }[];
}
interface Sent {
    kind: 'reply' | 'defer' | 'edit' | 'followUp' | 'channel';
    channelId?: string | undefined;
    ephemeral?: boolean | undefined;
    content?: string | undefined;
    embeds?: SentEmbed[] | undefined;
    files?: number | undefined;
    users?: string[] | undefined;
    roles?: string[] | undefined;
}

/** A channel that records what is sent to it. */
function fakeChannel(id: string, log: Sent[]) {
    return {
        isTextBased: () => true,
        send: async (message: { content?: string; files?: unknown[]; allowedMentions?: { users?: string[]; roles?: string[] } }) => {
            log.push({
                kind: 'channel', channelId: id, content: message.content, files: message.files?.length ?? 0,
                users: message.allowedMentions?.users, roles: message.allowedMentions?.roles,
            });
        },
    };
}

/** The slice of ChatInputCommandInteraction the fans handlers use. */
interface FakeOptions {
    sub: string;
    group?: string;
    userId: string;
    officer?: boolean;
    circle?: string;
    /** Any other string options, by name (e.g. `/club create name:`). */
    strings?: Record<string, string>;
    /** `/uma-id id:` and `remove:` */
    id?: string;
    remove?: boolean;
    /** Other boolean options by name. */
    booleans?: Record<string, boolean>;
    /** Channel the command runs in; a thread unless `inThread` is false. */
    channel?: string;
    inThread?: boolean;
    /** For a thread, the channel it is in. */
    parent?: string;
    /** Discord roles the caller holds, besides the officer role. */
    roles?: string[];
}

function fakeInteraction(opts: FakeOptions, log: Sent[]) {
    const embedsOf = (payload: { embeds?: { toJSON(): Record<string, unknown> }[] }) =>
        payload.embeds?.map((e) => e.toJSON() as SentEmbed);
    const interaction = {
        guildId: GUILD,
        guild: FAKE_GUILD,
        user: { id: opts.userId },
        member: { id: opts.userId, roles: { cache: roleCache(opts.officer, opts.roles) }, guild: FAKE_GUILD },
        channelId: opts.channel ?? 'c-plain',
        channel: { isThread: () => opts.inThread ?? opts.channel !== undefined, parentId: opts.parent ?? null },
        deferred: false,
        replied: false,
        inGuild: () => true,
        options: {
            getSubcommandGroup: () => opts.group ?? null,
            getSubcommand: () => opts.sub,
            getString: (name: string) =>
                opts.strings?.[name] ?? (name === 'circle' ? opts.circle ?? null : name === 'id' ? opts.id ?? null : null),
            getBoolean: (name: string) => (name === 'remove' ? opts.remove ?? null : opts.booleans?.[name] ?? null),
            getChannel: (name: string) => (opts.strings?.[name] ? { id: opts.strings[name] } : null),
            getUser: () => null,
        },
        client: {
            channels: { fetch: async (id: string) => FAKE_GUILD.channelsById.get(id) ?? fakeChannel(id, log) },
            guilds: { cache: new Map([[GUILD, FAKE_GUILD]]) },
        },
        async reply(payload: { embeds?: { toJSON(): Record<string, unknown> }[]; flags?: unknown }) {
            interaction.replied = true;
            log.push({ kind: 'reply', ephemeral: payload.flags !== undefined, embeds: embedsOf(payload) });
        },
        async deferReply(payload: { flags?: unknown } = {}) {
            interaction.deferred = true;
            log.push({ kind: 'defer', ephemeral: payload.flags !== undefined });
        },
        async editReply(payload: { content?: string; files?: unknown[]; embeds?: { toJSON(): Record<string, unknown> }[]; allowedMentions?: { users?: string[] } }) {
            log.push({ kind: 'edit', content: payload.content, files: payload.files?.length ?? 0, embeds: embedsOf(payload), users: payload.allowedMentions?.users });
        },
        async followUp(payload: { content?: string; files?: unknown[]; flags?: unknown; allowedMentions?: { users?: string[] } }) {
            log.push({ kind: 'followUp', ephemeral: payload.flags !== undefined, content: payload.content, files: payload.files?.length ?? 0, users: payload.allowedMentions?.users });
        },
    };
    return interaction;
}

async function main() {
    const { prisma } = await import('../src/db/prisma');
    const { currentGameMonth } = await import('../src/lib/fans/ingest');
    const { execute } = await import('../src/commands/fans');

    const run = async (opts: Parameters<typeof fakeInteraction>[0]) => {
        const log: Sent[] = [];
        await execute(fakeInteraction(opts, log) as never);
        return log;
    };

    // ── Seed: the current game month, three game days of data ────────────────
    const { year, month } = currentGameMonth();
    await prisma.trackedCircle.deleteMany({ where: { guildId: GUILD } });
    await prisma.trainerLink.deleteMany({ where: { guildId: GUILD } });
    // 31M a month over at most 31 days is at least 1M a day; 3 days owe ~3M.
    const circle = await prisma.trackedCircle.create({
        data: {
            guildId: GUILD, circleId: BigInt(999777), name: 'Checkrose', quota: BigInt(31_000_000),
            reportChannelId: 't-check', alertChannelId: 'c-alert',
        },
    });
    // Clubs and circles are one row now: its staff, a Trainer and an Assistant.
    await prisma.clubMember.createMany({
        data: [
            { clubId: circle.id, discordUserId: 'u-trainer', role: 'TRAINER' },
            { clubId: circle.id, discordUserId: 'u-assistant', role: 'ASSISTANT' },
        ],
    });
    const club = circle;

    // A second circle with no channels, so `check all` has to post it here.
    const other = await prisma.trackedCircle.create({
        data: { guildId: GUILD, circleId: BigInt(999778), name: 'Otherrose', quota: BigInt(31_000_000) },
    });

    const BASE = 1_000_000_000;
    const seed = async (viewerId: number, name: string, perDay: number, lastStored: number, into = circle) => {
        for (let stored = 1; stored <= lastStored; stored += 1) {
            await prisma.fanSnapshot.create({
                data: {
                    trackedCircleId: into.id, viewerId: BigInt(viewerId), trainerName: name,
                    year, month, day: stored, cumulativeFans: BigInt(BASE + viewerId + perDay * (stored - 1)),
                },
            });
        }
    };
    await seed(1, 'Ahead', 5_000_000, 4); // 15M over 3 days: on pace
    await seed(2, 'Behind', 100_000, 4); // 300K over 3 days: behind
    await seed(3, 'Gone', 9_000_000, 2); // left after day 1
    await seed(4, 'Elsewhere', 2_000_000, 4, other);

    await prisma.trainerLink.createMany({
        data: [
            { guildId: GUILD, discordUserId: 'u-behind', viewerId: BigInt(2) },
            { guildId: GUILD, discordUserId: 'u-gone', viewerId: BigInt(3) },
        ],
    });

    const desc = (log: Sent[]) => log[0]?.embeds?.[0]?.description;

    // ── /club fancount amounts (stored in millions) ───────────────────────────
    const { parseClubFanAmount } = await import('../src/commands/club');
    check('club fan amount: bare number is millions', parseClubFanAmount('50'), 50);
    check('club fan amount: 50M', parseClubFanAmount('50M'), 50);
    check('club fan amount: lowercase with a space', parseClubFanAmount(' 50 m '), 50);
    check('club fan amount: fraction', parseClubFanAmount('0.25M'), 0.25);
    check('club fan amount: thousands', parseClubFanAmount('500K'), 0.5);
    check('club fan amount: billions', parseClubFanAmount('1.2B'), 1200);
    check('club fan amount: separators', parseClubFanAmount('1,500M'), 1500);
    check('club fan amount: words rejected', parseClubFanAmount('lots'), null);
    check('club fan amount: zero rejected', parseClubFanAmount('0'), null);

    // ── /fans me ──────────────────────────────────────────────────────────────
    const me = await run({ sub: 'me', userId: 'u-behind', channel: 't-check' });
    const embed = me[0]?.embeds?.[0];
    const field = (name: string) => embed?.fields?.find((f) => f.name === name)?.value;
    check('me replies privately', me[0]?.ephemeral, true);
    check("me uses the thread's circle", embed?.title, 'Behind · Checkrose');
    check('me shows fans earned', field('Fans this month'), '300,000');
    check('me ranks among current members only', field('Rank'), '2 of 2');
    check('me says how far behind', field('Status')?.startsWith('Behind by **'), true);

    const nowhere = "Run this in one of your club's channels, or in <#c-staff>.";
    check('me in a channel no circle uses is refused', desc(await run({ sub: 'me', userId: 'u-behind' }))?.startsWith(nowhere), true);
    check('me in a thread no circle uses is refused',
        desc(await run({ sub: 'me', userId: 'u-behind', channel: 't-random' }))?.startsWith(nowhere), true);
    const meStaff = await run({ sub: 'me', userId: 'u-behind', channel: 'c-staff', inThread: false });
    check('me works in the staff channel too', meStaff[0]?.embeds?.map((e) => e.title), ['Behind · Checkrose']);

    // A plain channel (not a thread) that a circle reports to works the same.
    await prisma.trackedCircle.update({ where: { id: other.id }, data: { reportChannelId: 'c-bot', alertChannelId: 'c-bot' } });
    await prisma.trainerLink.create({ data: { guildId: GUILD, discordUserId: 'u-else', viewerId: BigInt(4) } });
    const mePlain = await run({ sub: 'me', userId: 'u-else', channel: 'c-bot', inThread: false });
    check("me works in a circle's plain report channel", mePlain[0]?.embeds?.map((e) => e.title), ['Elsewhere · Otherrose']);
    check('me in another circle\'s channel says not a member there',
        desc(await run({ sub: 'me', userId: 'u-behind', channel: 'c-bot', inThread: false }))?.includes('**Otherrose**'), true);
    const clubPlain = await run({ sub: 'club', userId: 'u-officer', officer: true, channel: 'c-bot', inThread: false });
    check("club works in a circle's plain report channel", clubPlain.find((s) => s.kind === 'edit')?.content?.includes('Otherrose'), true);
    await prisma.trackedCircle.update({ where: { id: other.id }, data: { reportChannelId: null, alertChannelId: null } });
    check('me without a link explains how to link',
        desc(await run({ sub: 'me', userId: 'u-nobody', channel: 't-check' }))?.includes('/uma-id'), true);
    check('me for a leaver says not a current member',
        desc(await run({ sub: 'me', userId: 'u-gone', channel: 't-check' }))?.includes('not a current member'), true);

    // ── /uma-id ───────────────────────────────────────────────────────────────
    const umaId = await import('../src/commands/umaId');
    const runUma = async (opts: FakeOptions) => {
        const log: Sent[] = [];
        await umaId.execute(fakeInteraction(opts, log) as never);
        return log;
    };
    check('uma-id with no ID says you are not linked',
        desc(await runUma({ sub: '', userId: 'u-new' }))?.startsWith('You are not linked yet.'), true);
    const linked = await runUma({ sub: '', userId: 'u-new', id: ' 555 ' });
    check('uma-id links you', linked[0]?.embeds?.[0]?.description, '<@u-new> is now linked to trainer `555`.');
    check('uma-id stores the link', String((await prisma.trainerLink.findUnique({ where: { guildId_discordUserId: { guildId: GUILD, discordUserId: 'u-new' } } }))?.viewerId), '555');
    check('uma-id with no ID shows your link', desc(await runUma({ sub: '', userId: 'u-new' }))?.includes('`555`'), true);
    check('uma-id refuses an ID someone else has',
        desc(await runUma({ sub: '', userId: 'u-other', id: '555' })), 'That trainer ID is already linked to <@u-new>.');
    check('uma-id refuses a non-number', desc(await runUma({ sub: '', userId: 'u-other', id: 'abc' }))?.startsWith('A viewer ID is a number'), true);
    check('uma-id refuses an ID and remove together',
        desc(await runUma({ sub: '', userId: 'u-new', id: '556', remove: true })), 'Give an ID to link, or `remove:true` to unlink, not both.');
    const removed = await runUma({ sub: '', userId: 'u-new', remove: true });
    check('uma-id remove:true unlinks you', removed[0]?.embeds?.[0]?.description, '<@u-new> is no longer linked.');
    check('uma-id remove:true deletes the link', await prisma.trainerLink.count({ where: { guildId: GUILD, discordUserId: 'u-new' } }), 0);
    check('uma-id remove:true when not linked says so',
        desc(await runUma({ sub: '', userId: 'u-new', remove: true })), '<@u-new> was not linked to a trainer.');

    // ── /fans club ────────────────────────────────────────────────────────────
    check("club lets the club's Assistant post too",
        (await run({ sub: 'club', userId: 'u-assistant', channel: 't-check' })).some((s) => s.kind === 'edit' && s.files === 1), true);
    check('club refuses someone who is not club staff',
        desc(await run({ sub: 'club', userId: 'u-behind', channel: 't-check' })), "Only **Checkrose**'s Trainers, Assistants and Club Managers can run this.");
    check("club refuses outside a circle's channel or the staff channel",
        desc(await run({ sub: 'club', userId: 'u-trainer' }))?.startsWith(nowhere), true);

    // #staff-commands: not a thread, so the circle is the caller's club's.
    const staff = await run({ sub: 'club', userId: 'u-trainer', channel: 'c-staff', inThread: false });
    check("club in the staff channel uses the caller's club", staff.find((s) => s.kind === 'edit')?.content?.includes('Checkrose'), true);
    check('club in the staff channel posts there, publicly', [staff[0]?.ephemeral, staff.find((s) => s.kind === 'edit')?.files], [false, 1]);
    check('club in the staff channel needs a circle when the caller has no club',
        desc(await run({ sub: 'club', userId: 'u-officer', officer: true, channel: 'c-staff', inThread: false }))?.includes('Name one with `circle:`'), true);
    const named = await run({ sub: 'club', userId: 'u-officer', officer: true, channel: 'c-staff', inThread: false, circle: other.id });
    check('club in the staff channel takes a named circle', named.find((s) => s.kind === 'edit')?.content?.includes('Otherrose'), true);
    // A name typed and sent without picking from the list, in any case.
    const typed = await run({ sub: 'club', userId: 'u-officer', officer: true, channel: 'c-staff', inThread: false, circle: 'otherrose' });
    check('club takes a typed name, ignoring case', typed.find((s) => s.kind === 'edit')?.content?.includes('Otherrose'), true);
    const partial = await run({ sub: 'club', userId: 'u-officer', officer: true, channel: 'c-staff', inThread: false, circle: 'OTHER' });
    check('club takes part of a name when only one circle matches', partial.find((s) => s.kind === 'edit')?.content?.includes('Otherrose'), true);
    check('club in the staff channel still checks permission',
        desc(await run({ sub: 'club', userId: 'u-behind', channel: 'c-staff', inThread: false, circle: circle.id }))?.startsWith('Only **Checkrose**'), true);

    const clubCheck = await run({ sub: 'club', userId: 'u-trainer', channel: 't-check' });
    const posted = clubCheck.find((s) => s.kind === 'edit');
    check("club lets the club's Trainer post", clubCheck[0]?.ephemeral, false);
    check('club attaches the report image', posted?.files, 1);
    check('club names who is behind', posted?.content?.includes('1 trainer behind quota'), true);
    check('club pings nobody: its own staff ran it', posted?.users, undefined);
    check('club names the trainer behind instead', posted?.content?.includes('Behind — behind by'), true);
    check('club says it used stored data without a key', posted?.content?.includes('No uma.moe API key'), true);
    check('club does not list the leaver', posted?.content?.includes('Gone'), false);
    check('club posts in the thread, not to the channels', clubCheck.some((s) => s.kind === 'channel'), false);

    // A scheduled report alerts mid-period too. Cosmos, 2026-10-24: a biweekly
    // report on day 24 showed someone behind and posted no alert, because the
    // alert waited for the day-31 check.
    {
        const { buildCircleReport } = await import('../src/lib/fans/scheduler');
        // 14M every two weeks owes 1M a day, so 'Behind' (100K a day) is
        // behind, and no checkpoint has closed by day 3. A 21:00 JST report
        // time keeps the test off the reset, which reports the old month on
        // the 1st.
        await prisma.trackedCircle.update({
            where: { id: circle.id },
            data: { quota: BigInt(14_000_000), quotaPeriod: 'BIWEEKLY', reportMinute: 21 * 60, reportTimeZone: 'Asia/Tokyo' },
        });
        const mid = await buildCircleReport((await prisma.trackedCircle.findUniqueOrThrow({ where: { id: circle.id } })), { scheduled: true });
        check('a scheduled biweekly report alerts before the check closes', mid?.alert !== null && mid?.alert !== undefined, true);
        check('the alert says the daily target is aimed at the check', mid?.alert?.content?.includes('a day until the day 14 check'), true);
        await prisma.trackedCircle.update({
            where: { id: circle.id },
            data: { quota: BigInt(31_000_000), quotaPeriod: 'MONTH', reportMinute: null, reportTimeZone: null },
        });
    }

    // ── /fans all ─────────────────────────────────────────────────────────────
    check('all is for Club Managers', desc(await run({ sub: 'all', userId: 'u-trainer' })), 'Only Club Managers can check every circle.');

    // Checkrose has channels; Otherrose has none, so its report comes here as
    // a public follow-up. Its staff roles are found by name.
    FAKE_GUILD.roles.cache.set('r-ck-trainer', { id: 'r-ck-trainer', name: 'Checkrose Trainer' });
    FAKE_GUILD.roles.cache.set('r-ck-assistant', { id: 'r-ck-assistant', name: 'Checkrose Assistant' });
    const all = await run({ sub: 'all', userId: 'u-officer', officer: true });
    const edits = all.filter((s) => s.kind === 'edit');
    const followUps = all.filter((s) => s.kind === 'followUp');
    const summary = edits[edits.length - 1]?.embeds?.[0];
    check('all keeps the summary private', all[0]?.ephemeral, true);
    check('all fills the reply before any follow-up', all.findIndex((s) => s.kind === 'edit') < all.findIndex((s) => s.kind === 'followUp'), true);
    check('all posts Checkrose to its report thread', all.find((s) => s.kind === 'channel' && s.channelId === 't-check')?.files, 1);
    const allAlert = all.find((s) => s.kind === 'channel' && s.channelId === 'c-alert');
    check('all posts the alert to the alert channel', allAlert?.files, 0);
    check('the alert pings the staff roles, matched by name', [allAlert?.roles, allAlert?.content?.startsWith('<@&r-ck-trainer> <@&r-ck-assistant>\n')], [['r-ck-trainer', 'r-ck-assistant'], true]);
    check('the alert does not tag the trainer', allAlert?.users, undefined);
    check('the ping is recorded', (await prisma.trackedCircle.findUniqueOrThrow({ where: { id: circle.id } })).lastAlertAt !== null, true);

    // Scheduled alerts follow the club's cadence.
    {
        const { postReport, isAlertDue } = await import('../src/lib/fans/scheduler');
        const day = 24 * 60 * 60_000;
        const now = new Date('2026-10-24T15:00:00Z');
        check('daily skips a report within 12 hours of a ping', isAlertDue('DAILY', new Date(now.getTime() - 60_000), now), false);
        check('weekly is due with no ping yet', isAlertDue('WEEKLY', null, now), true);
        check('weekly waits after a ping', isAlertDue('WEEKLY', new Date(now.getTime() - 6 * day), now), false);
        check('weekly is due a week later, despite minutes of drift', isAlertDue('WEEKLY', new Date(now.getTime() - 7 * day + 5 * 60_000), now), true);
        check('never is never due', isAlertDue('NONE', null, now), false);
        check('daily is due the next day, a few minutes early', isAlertDue('DAILY', new Date(now.getTime() - day + 5 * 60_000), now), true);
        check('every 3 days waits after a ping', isAlertDue('EVERY_3_DAYS', new Date(now.getTime() - 2 * day), now), false);
        check('every 3 days is due 3 days later, despite drift', isAlertDue('EVERY_3_DAYS', new Date(now.getTime() - 3 * day + 5 * 60_000), now), true);

        const scheduledAlerts = async (data: { alertFrequency: 'DAILY' | 'EVERY_3_DAYS' | 'WEEKLY' | 'NONE'; lastAlertAt: Date | null }) => {
            await prisma.trackedCircle.update({ where: { id: circle.id }, data: { ...data, reportMinute: 21 * 60, reportTimeZone: 'Asia/Tokyo' } });
            const log: Sent[] = [];
            const client = { channels: { fetch: async (id: string) => fakeChannel(id, log) }, guilds: { cache: new Map([[GUILD, FAKE_GUILD]]) } };
            const result = await postReport(client as never, circle.id, { scheduled: true });
            return { alerted: result?.alerted, posts: log.filter((s) => s.channelId === 'c-alert').length };
        };
        check('weekly: pinged yesterday, no alert today', await scheduledAlerts({ alertFrequency: 'WEEKLY', lastAlertAt: new Date(Date.now() - day) }), { alerted: false, posts: 0 });
        check('weekly: pinged 8 days ago, alerts', await scheduledAlerts({ alertFrequency: 'WEEKLY', lastAlertAt: new Date(Date.now() - 8 * day) }), { alerted: true, posts: 1 });
        check('every 3 days: pinged 2 days ago, no alert', await scheduledAlerts({ alertFrequency: 'EVERY_3_DAYS', lastAlertAt: new Date(Date.now() - 2 * day) }), { alerted: false, posts: 0 });
        check('every 3 days: pinged 3 days ago, alerts', await scheduledAlerts({ alertFrequency: 'EVERY_3_DAYS', lastAlertAt: new Date(Date.now() - 3 * day) }), { alerted: true, posts: 1 });
        check('never: no alert', await scheduledAlerts({ alertFrequency: 'NONE', lastAlertAt: null }), { alerted: false, posts: 0 });
        check('daily: alerts a day after a ping', await scheduledAlerts({ alertFrequency: 'DAILY', lastAlertAt: new Date(Date.now() - day) }), { alerted: true, posts: 1 });
        await prisma.trackedCircle.update({
            where: { id: circle.id },
            data: { alertFrequency: 'DAILY', lastAlertAt: null, reportMinute: null, reportTimeZone: null },
        });
    }
    check('all posts Otherrose here, publicly', followUps.map((f) => [f.files, f.ephemeral]), [[1, false]]);
    check('all summarises both circles', summary?.title, 'Quota check · 2 circles');
    check('all names each circle', ['Checkrose', 'Otherrose'].every((n) => summary?.description?.includes(n)), true);

    await prisma.trackedCircle.update({ where: { id: other.id }, data: { active: false } });
    const activeOnly = await run({ sub: 'all', userId: 'u-officer', officer: true });
    check('all skips paused circles', activeOnly.some((s) => s.kind === 'followUp'), false);

    // ── /club reports and /club admin forms ───────────────────────────────────
    const clubCmd = await import('../src/commands/club');
    const { paletteOf } = await import('../src/lib/image/theme');
    const runClubCmd = async (opts: FakeOptions) => {
        const log: Sent[] = [];
        await clubCmd.execute(fakeInteraction(opts, log) as never);
        return log;
    };
    // Checkrose's real quota is 31M a month; the form must show that, not a separate fan count.
    const editable = await prisma.trackedCircle.update({ where: { id: club.id }, data: { rank: 'S', headcount: 99, fanCountAmount: 50, fanCountPeriod: 'MONTH' } });
    type ModalJson = { custom_id: string; components: { label: string; component: { custom_id: string; value?: string; options?: { value: string; default?: boolean }[] } }[] };
    const reportsForm = clubCmd.buildReportsModal(editable).toJSON() as unknown as ModalJson;
    const adminForm = clubCmd.buildAdminModal(editable).toJSON() as unknown as ModalJson;
    const fancountForm = clubCmd.buildFancountModal(editable).toJSON() as unknown as ModalJson;
    const pre = (f: ModalJson, label: string) => f.components.find((c) => c.label === label)?.component;

    // ── /club trend ──────────────────────────────────────────────────────────
    {
        const { pointsDay, recordCutoffPoints } = await import('../src/lib/fans/cutoff');
        // uma.moe's points are through the day before the one in progress.
        const g = pointsDay();
        await prisma.cutoffReading.deleteMany({ where: { year: g.year, month: g.month } });
        await recordCutoffPoints(500, 1_234_000_000);
        const reading = await prisma.cutoffReading.findFirst({ where: { year: g.year, month: g.month, cutoff: 500 } });
        check('a cutoff refresh keeps the points under the day they are through', [reading?.day, String(reading?.points)], [g.day, '1234000000']);
        await recordCutoffPoints(500, 1_250_000_000);
        check('a later refresh that day replaces it',
            (await prisma.cutoffReading.findMany({ where: { year: g.year, month: g.month, cutoff: 500 } })).map((r) => String(r.points)), ['1250000000']);
        const trend = await runClubCmd({ sub: 'trend', userId: 'u-behind', strings: { club: 'checkrose' } });
        check('/club trend posts one picture, for anyone, with a typed club name', trend.some((x) => x.kind === 'edit' && x.files === 1), true);
        check('/club trend without a club still posts', (await runClubCmd({ sub: 'trend', userId: 'u-behind' })).some((x) => x.kind === 'edit' && x.files === 1), true);
        check('/club trend for every club posts', (await runClubCmd({ sub: 'trend', userId: 'u-behind', strings: { club: '*all' } })).some((x) => x.kind === 'edit' && x.files === 1), true);
        check('"all" typed without picking means every club too', (await runClubCmd({ sub: 'trend', userId: 'u-behind', strings: { club: 'All' } })).some((x) => x.kind === 'edit' && x.files === 1), true);
        check('/club trend with an unknown club says so',
            desc(await runClubCmd({ sub: 'trend', userId: 'u-behind', strings: { club: 'nope' } })), 'That club could not be found.');
        await prisma.cutoffReading.deleteMany({ where: { year: g.year, month: g.month } });
    }
    check('reports form: report time, zone, theme, layout, alert', reportsForm.components.map((c) => c.label),
        ['Report time', 'Time zone', 'Report theme', 'Layout', 'Behind-quota alert']);
    type LayoutJson = { min_values?: number; max_values?: number; required?: boolean; options?: { value: string; default?: boolean }[] };
    const lookPart = (label: string) => reportsForm.components.find((c) => c.label === label)?.component as LayoutJson | undefined;
    check('admin form for a tracked club: rank, home channels, staff roles, report channel', adminForm.components.map((c) => c.label),
        ['Expected rank', 'Home channels', 'Staff roles', 'Report channel']);
    check('the alert tick is ticked for a club with alerts on', lookPart('Behind-quota alert')?.options?.map((o) => o.default ?? false), [true]);
    check('and may be left unticked', [lookPart('Behind-quota alert')?.required, lookPart('Behind-quota alert')?.min_values], [false, 0]);
    check('the admin form pre-selects the expected rank', pre(adminForm, 'Expected rank')?.options?.find((o) => o.default)?.value, 'S');
    check('the reports form pre-selects the default theme', lookPart('Report theme')?.options?.find((o) => o.default)?.value, 'default');
    check('the reports form offers tall and wide, tall ticked by default',
        lookPart('Layout')?.options?.map((o) => [o.value, o.default ?? false]), [['tall', true], ['wide', false]]);
    check('at least one layout must be ticked, both may be',
        [lookPart('Layout')?.required, lookPart('Layout')?.min_values, lookPart('Layout')?.max_values], [true, 1, 2]);
    check('the Oguri theme is offered', lookPart('Report theme')?.options?.some((o) => o.value === 'oguri'), true);
    check('Mambo and Nice Nature are offered; Almond Eye and Bouquet wait for their pictures',
        ['mambo', 'nature', 'almond', 'bouquet'].map((t) => lookPart('Report theme')?.options?.some((o) => o.value === t)), [true, true, false, false]);
    check('headcount is not a field', [...reportsForm.components, ...adminForm.components].some((c) => c.label.toLowerCase().includes('headcount')), false);
    check('with no time set, the time is empty and Japan time is picked',
        [pre(reportsForm, 'Report time')?.value, pre(reportsForm, 'Time zone')?.options?.find((o) => o.default)?.value], [undefined, 'Asia/Tokyo']);
    check('Japan time is offered first', pre(reportsForm, 'Time zone')?.options?.[0]?.value, 'Asia/Tokyo');

    // Each rank's cutoff figures sit under it: A is T1000, S+ is T30; none under Casual.
    const cutoff = await import('../src/lib/fans/cutoff');
    check('with no cutoff figures yet, no option has a line', pre(adminForm, 'Expected rank')?.options?.some((o) => 'description' in o), false);
    const days = [27, 28, 29, 30].map((day) => ({ year: 2026, month: 9, day, perMember: 1_200_000, members: 30 }));
    cutoff.setCutoffsForTest([
        { rank: 1000, from: 950, to: 1050, circles: 11, computedAt: new Date(), days },
        { rank: 30, from: 27, to: 33, circles: 7, computedAt: new Date(), days: days.map((d) => ({ ...d, perMember: 4_000_000 })) },
    ]);
    type RankOption = { value: string; description?: string };
    const ranked = (clubCmd.buildAdminModal(editable).toJSON() as unknown as ModalJson).components
        .find((c) => c.label === 'Expected rank')?.component.options as RankOption[] | undefined;
    check('A shows the T1000 line', ranked?.find((o) => o.value === 'A')?.description, 'T1000 (950–1050) per member/day, last 4 days: 1.20M 1.20M 1.20M 1.20M');
    check('S+ shows T30', ranked?.find((o) => o.value === 'S_PLUS')?.description, 'T30 (27–33) per member/day, last 4 days: 4.00M 4.00M 4.00M 4.00M');
    check('ranks whose cutoff has no figures yet show none', ranked?.filter((o) => o.description).map((o) => o.value), ['A', 'S_PLUS']);
    check('B is gone', ranked?.map((o) => o.value), ['CASUAL', 'B_PLUS', 'A', 'A_PLUS', 'S', 'S_PLUS']);
    check('Casual does not', ranked?.find((o) => o.value === 'CASUAL')?.description, undefined);
    const loose = await prisma.trackedCircle.create({ data: { guildId: GUILD, name: 'Loose Club', rank: 'B_PLUS', fanCountAmount: 0.25 } });
    const looseAdmin = clubCmd.buildAdminModal(loose).toJSON() as unknown as ModalJson;
    check('an untracked club has no reports form, and is pointed at /club fancount',
        desc(await runClubCmd({ sub: 'reports', userId: 'u-officer', officer: true, strings: { club: loose.id } }))?.includes('Set its quota with `/club fancount`'), true);
    check('an untracked club admin form: the name, rank and staff roles', looseAdmin.components.map((c) => c.label), ['Name', 'Expected rank', 'Staff roles']);
    check('an untracked club form pre-fills the name', pre(looseAdmin, 'Name')?.value, 'Loose Club');
    check('all three forms are routed by their prefix',
        [reportsForm.custom_id, adminForm.custom_id, fancountForm.custom_id].map((id) => clubCmd.isClubModal(id)), [true, true, true]);
    check('quota form: quota, period and when it starts', fancountForm.components.map((c) => c.label), ['Quota per member', 'Quota period', 'Starts']);
    check('quota form: a change starts today unless told otherwise', pre(fancountForm, 'Starts')?.options?.find((o) => o.default)?.value, 'today');
    check('the quota form shows the real quota, exactly', pre(fancountForm, 'Quota per member')?.value, '31M');
    check('the quota form pre-selects the period', pre(fancountForm, 'Quota period')?.options?.find((o) => o.default)?.value, 'MONTH');
    check('with no quota yet, an old club fan count pre-fills it',
        pre(clubCmd.buildFancountModal(loose).toJSON() as unknown as ModalJson, 'Quota per member')?.value, '0.25M');

    /** Submits a club form; `channels` gives each channel field's picks. */
    const submitClub = async (
        customId: string, userId: string, officer: boolean, values: Record<string, string>,
        channels: Record<string, string[]> = {}, roles: string[] = [], held: string[] = [],
    ) => {
        const out: { description?: string | undefined; ephemeral: boolean; files?: number }[] = [];
        await clubCmd.handleClubModal({
            customId,
            user: { id: userId },
            member: { id: userId, roles: { cache: roleCache(officer, held) }, guild: FAKE_GUILD },
            fields: {
                getTextInputValue: (id: string) => values[id] ?? '',
                getStringSelectValues: (id: string) => (values[id] ? [values[id]] : []),
                // A checkbox group's ticks, comma-separated.
                getCheckboxGroup: (id: string) => (values[id] ? values[id].split(',') : []),
                getSelectedChannels: (id: string) => new Collection((channels[id] ?? []).map((c) => [c, { id: c }])),
                getSelectedRoles: () => new Collection(roles.map((id) => [id, { id }])),
            },
            guildId: GUILD,
            guild: FAKE_GUILD,
            // Channels and threads the bot can see; 'c-elsewhere' is in another server.
            client: {
                channels: {
                    fetch: async (id: string) =>
                        ['t-check', 'c-alert', 'c-alerts-2', 'c-elsewhere'].includes(id)
                            ? { id, guildId: id === 'c-elsewhere' ? 'other-guild' : GUILD, isTextBased: () => true }
                            : null,
                },
            },
            reply: async (p: { embeds?: { toJSON(): { description?: string } }[]; flags?: unknown }) =>
                void out.push({ description: p.embeds?.[0]?.toJSON().description, ephemeral: p.flags !== undefined }),
            deferReply: async () => undefined,
            editReply: async (p: { embeds?: { toJSON(): { description?: string } }[]; files?: unknown[] }) =>
                void out.push({ description: p.embeds?.[0]?.toJSON().description, ephemeral: false, files: p.files?.length ?? 0 }),
        } as never);
        return out[0];
    };
    const reload = () => prisma.trackedCircle.findUniqueOrThrow({ where: { id: club.id } });
    /** Checkrose's report channel, kept as it is by admin submits. Its alert channel, c-alert, is set separately. */
    const keepChannels = { 'club:report-channel': 't-check' };

    const saved = await submitClub(fancountForm.custom_id, 'u-officer', true, { 'club:quota': '14M', 'club:period': 'WEEK' });
    const afterQuota = await reload();
    check('/club fancount saves the quota, and not the rank', [afterQuota.rank, String(afterQuota.quota), afterQuota.quotaPeriod], ['S', '14000000', 'WEEK']);
    check('the old club fan count is cleared, not left as a second number', [afterQuota.fanCountAmount, afterQuota.fanCountPeriod], [null, null]);
    check('/club fancount confirms publicly with the quota', [saved?.ephemeral, saved?.description?.includes('14.0M/week')], [false, true]);
    await submitClub(fancountForm.custom_id, 'u-officer', true, { 'club:quota': '15M' });
    check('not picking a period keeps the current one', [String((await reload()).quota), (await reload()).quotaPeriod], ['15000000', 'WEEK']);
    // Each change is kept from the day in progress; the first also keeps the quota it replaced.
    const game = currentGameMonth();
    const changes = () => prisma.quotaChange.findMany({ where: { trackedCircleId: club.id }, orderBy: [{ year: 'asc' }, { month: 'asc' }, { day: 'asc' }] });
    const recorded = await changes();
    const newest = recorded.at(-1);
    check('a quota change is kept from today', [newest?.year, newest?.month, newest?.day, String(newest?.quota)], [game.year, game.month, game.day, '15000000']);
    check('the first change kept the quota before it', recorded[0]?.year, 0);
    await submitClub(fancountForm.custom_id, 'u-officer', true, { 'club:quota': '15M', 'club:quota-from': 'month' });
    const whole = (await changes()).filter((c) => c.year === game.year && c.month === game.month);
    check('"from the start of the month" replaces this month with one change from day 1', whole.map((c) => `${c.day}:${c.quota}`), ['1:15000000']);
    const plain = await submitClub(reportsForm.custom_id, 'u-officer', true, { 'club:layouts': 'tall', 'club:alerts': 'on' });
    check('the reports form confirms publicly with the report time',
        [plain?.ephemeral, plain?.description?.includes('Fan report: daily at **00:00 Japan time (JST)** (the default: the daily reset)')], [false, true]);
    check('an unchanged look gets no preview', plain?.files, undefined);

    const adminSaved = await submitClub(adminForm.custom_id, 'u-officer', true, { ...keepChannels, 'club:rank': 'A_PLUS' }, { 'club:home': ['c-room', 'c-room-bot'] });
    const afterAdmin = await reload();
    check('admin form saves home channels', afterAdmin.homeChannelIds, ['c-room', 'c-room-bot']);
    check('admin form saves the expected rank', afterAdmin.rank, 'A_PLUS');
    check('admin form keeps the report channel and a separate alert channel', [afterAdmin.reportChannelId, afterAdmin.alertChannelId], ['t-check', 'c-alert']);
    check('admin form leaves the alert alone', afterAdmin.alertFrequency, 'DAILY');
    const pictureOnly = await submitClub(reportsForm.custom_id, 'u-officer', true, { 'club:layouts': 'tall' });
    check('unticking the alert: the picture only', (await reload()).alertFrequency, 'NONE');
    check('the reports form confirms it', pictureOnly?.description?.includes('Behind-quota alert: **off**, so each report is the picture only.'), true);
    const withAlert = await submitClub(reportsForm.custom_id, 'u-officer', true, { 'club:layouts': 'tall', 'club:alerts': 'on' });
    check('ticking it: with each report', (await reload()).alertFrequency, 'DAILY');
    check('and says so', withAlert?.description?.includes('Behind-quota alert: **with each report**'), true);
    check('admin form confirms the channels', adminSaved?.description?.includes('Report channel: <#t-check>\nAlerts: <#c-alert> (set separately)'), true);
    check('admin form leaves the quota alone', String(afterAdmin.quota), '15000000');
    check('admin form leaves the rank alone when not picked',
        [(await submitClub(adminForm.custom_id, 'u-officer', true, keepChannels, { 'club:home': ['c-room', 'c-room-bot'] })) !== undefined, (await reload()).rank], [true, 'A_PLUS']);
    check('the channel field is text, pre-filled with the ID',
        pre(clubCmd.buildAdminModal(afterAdmin).toJSON() as unknown as ModalJson, 'Report channel')?.value, 't-check');
    check('an ID is read from a link, a thread link or a mention',
        [clubCmd.parseChannelRef('https://discord.com/channels/111111111111111111/1543636447133958375'),
            clubCmd.parseChannelRef('https://discord.com/channels/111111111111111111/1543636447133958375/222222222222222222'),
            clubCmd.parseChannelRef('<#1543636447133958375>'), clubCmd.parseChannelRef(' 1543636447133958375 '), clubCmd.parseChannelRef('not a channel')],
        ['1543636447133958375', '1543636447133958375', '1543636447133958375', '1543636447133958375', null]);
    const viaLink = await submitClub(adminForm.custom_id, 'u-officer', true,
        { 'club:report-channel': 'https://discord.com/channels/g/t-check' }, { 'club:home': ['c-room', 'c-room-bot'] });
    check('a link is accepted', [(await reload()).reportChannelId, viaLink?.ephemeral], ['t-check', false]);
    // An alert channel that is the report channel follows it when the report channel moves.
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { alertChannelId: 't-check' } });
    await submitClub(adminForm.custom_id, 'u-officer', true, { 'club:report-channel': '<#c-alerts-2>' }, { 'club:home': ['c-room', 'c-room-bot'] });
    const moved = await reload();
    const { alertChannelOf } = await import('../src/lib/fans/scheduler');
    check('a mention is accepted, and alerts follow the report channel',
        [moved.reportChannelId, moved.alertChannelId, alertChannelOf(moved)], ['c-alerts-2', null, 'c-alerts-2']);
    check('a channel the bot cannot see is refused',
        (await submitClub(adminForm.custom_id, 'u-officer', true, { 'club:report-channel': '999999999999999999' }, { 'club:home': ['c-room', 'c-room-bot'] }))?.description,
        'Report channel: no channel or thread with ID 999999999999999999 in this server that I can see. Check the ID, and that I can view it.');
    check("another server's channel is refused",
        (await submitClub(adminForm.custom_id, 'u-officer', true, { 'club:report-channel': 'c-elsewhere' }, { 'club:home': ['c-room', 'c-room-bot'] }))?.description?.startsWith('Report channel: no channel or thread'), true);
    check('refusals keep the channels', (await reload()).reportChannelId, 'c-alerts-2');
    await submitClub(adminForm.custom_id, 'u-officer', true, keepChannels, { 'club:home': ['c-room', 'c-room-bot'] });
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { alertChannelId: 'c-alert' } });

    // Home channels: the room itself, and any thread inside it, now resolve to the club.
    const inRoom = await run({ sub: 'me', userId: 'u-behind', channel: 'c-room', inThread: false });
    check('me works in a home channel', inRoom[0]?.embeds?.map((e) => e.title), ['Behind · Checkrose']);
    const inThreadOfRoom = await run({ sub: 'me', userId: 'u-behind', channel: 't-private', parent: 'c-room' });
    check('me works in a thread inside a home channel', inThreadOfRoom[0]?.embeds?.map((e) => e.title), ['Behind · Checkrose']);
    check('a thread elsewhere still does not',
        desc(await run({ sub: 'me', userId: 'u-behind', channel: 't-private', parent: 'c-other' }))?.startsWith(nowhere), true);

    await submitClub(looseAdmin.custom_id, 'u-officer', true, { 'club:name': 'Looser Club' });
    check('an untracked club can be renamed', (await prisma.trackedCircle.findUniqueOrThrow({ where: { id: loose.id } })).name, 'Looser Club');
    check('renaming to a taken name is refused, ignoring case',
        (await submitClub(looseAdmin.custom_id, 'u-officer', true, { 'club:name': 'checkrose' }))?.description,
        'A club named **checkrose** already exists.');

    await submitClub(fancountForm.custom_id, 'u-assistant', false, { 'club:quota': '31M', 'club:period': 'MONTH' });
    check('club staff can change the quota', [String((await reload()).quota), (await reload()).quotaPeriod], ['31000000', 'MONTH']);
    check('club staff cannot change the expected rank', (await reload()).rank, 'A_PLUS');
    const competitive = await submitClub(adminForm.custom_id, 'u-officer', true, { ...keepChannels, 'club:rank': 'A' }, { 'club:home': ['c-room', 'c-room-bot'] });
    check('saving a competitive rank shows the dated T1000 figures', competitive?.description?.includes('T1000 (11 circles ranked 950–1050), fans per member per day: 9/27: **1.20M**'), true);
    const casualSaved = await submitClub(adminForm.custom_id, 'u-officer', true, { ...keepChannels, 'club:rank': 'CASUAL' }, { 'club:home': ['c-room', 'c-room-bot'] });
    check('saving Casual does not', casualSaved?.description?.includes('T1000'), false);
    // Back to A, which the directory checks below expect.
    await submitClub(adminForm.custom_id, 'u-officer', true, { ...keepChannels, 'club:rank': 'A' }, { 'club:home': ['c-room', 'c-room-bot'] });
    cutoff.setCutoffsForTest([]);
    check('staff cannot open or submit the admin form',
        [desc(await runClubCmd({ sub: 'admin', userId: 'u-assistant', strings: { club: club.id } })),
            (await submitClub(adminForm.custom_id, 'u-assistant', false, {}, { 'club:home': ['c-x'] }))?.description],
        ["Only Club Managers can change a club's expected rank, name, channels or staff roles.", "Only Club Managers can change a club's expected rank, name, channels or staff roles."]);
    check('staff did not change the home channels', (await reload()).homeChannelIds, ['c-room', 'c-room-bot']);
    check('outsiders cannot submit the reports form',
        (await submitClub(reportsForm.custom_id, 'u-behind', false, { 'club:report-time': '1am' }))?.description?.startsWith('You must be a trainer or assistant'), true);
    check('outsiders cannot set the quota',
        (await submitClub(fancountForm.custom_id, 'u-behind', false, { 'club:quota': '1M' }))?.description?.startsWith('You must be a trainer or assistant'), true);
    check('a bad quota is refused',
        (await submitClub(fancountForm.custom_id, 'u-trainer', false, { 'club:quota': 'lots' }))?.description?.startsWith('Quota must be'), true);
    check('refusals leave the club unchanged', [String((await reload()).quota), (await reload()).reportMinute], ['31000000', null]);

    // Report time, on the same form.
    const timed = await submitClub(reportsForm.custom_id, 'u-assistant', false,
        { 'club:report-time': '9pm', 'club:report-zone': 'America/New_York' });
    const afterTime = await reload();
    check('staff set the report time and zone', [afterTime.reportMinute, afterTime.reportTimeZone], [21 * 60, 'America/New_York']);
    check('the reply names the time and zone', timed?.description?.includes('daily at **21:00 US Eastern (New York), UTC-'), true);
    check("the reply gives the next report in the reader's own time", /Next: <t:\d+:F>/.test(timed?.description ?? ''), true);
    const timedForm = clubCmd.buildReportsModal(afterTime).toJSON() as unknown as ModalJson;
    check('the form shows the saved time and zone',
        [pre(timedForm, 'Report time')?.value, pre(timedForm, 'Time zone')?.options?.find((o) => o.default)?.value], ['21:00', 'America/New_York']);
    check('a bad time is refused',
        (await submitClub(reportsForm.custom_id, 'u-assistant', false, { 'club:report-time': 'soon' }))?.description,
        '**soon** is not a time. Try 21:00, 9pm or 9:30 pm.');
    check('a refused time leaves it alone', (await reload()).reportMinute, 21 * 60);
    await submitClub(reportsForm.custom_id, 'u-assistant', false, {});
    check('an empty time goes back to the default', [(await reload()).reportMinute, (await reload()).reportTimeZone], [null, null]);

    // A bare number in the quota form is millions, as /club fancount always read it.
    await submitClub(fancountForm.custom_id, 'u-trainer', false, { 'club:quota': '35', 'club:period': 'MONTH' });
    check('/club fancount sets the quota', String((await reload()).quota), '35000000');
    await submitClub(fancountForm.custom_id, 'u-trainer', false, { 'club:quota': '' });
    check('an empty quota clears it', String((await reload()).quota), '0');
    await submitClub(fancountForm.custom_id, 'u-trainer', false, { 'club:quota': '35M' });

    // The report theme and layouts, in the same form. A new look gets a preview.
    const themed = await submitClub(reportsForm.custom_id, 'u-trainer', false, { 'club:theme': 'neon', 'club:layouts': 'tall' });
    check('staff set the report theme', (await reload()).reportTheme, 'neon');
    check('the look is confirmed with a preview', [themed?.description?.includes('Report theme: **Neon**'), themed?.files], [true, 1]);
    const lookOf = async () => clubCmd.buildReportsModal(await reload()).toJSON() as unknown as ModalJson;
    check('the form pre-selects the saved theme', pre(await lookOf(), 'Report theme')?.options?.find((o) => o.default)?.value, 'neon');
    const again = await submitClub(reportsForm.custom_id, 'u-trainer', false, { 'club:theme': 'neon', 'club:layouts': 'tall' });
    check('the same look again: no preview', again?.files, undefined);
    const both = await submitClub(reportsForm.custom_id, 'u-trainer', false, { 'club:layouts': 'tall,wide' });
    check('not picking leaves the theme', (await reload()).reportTheme, 'neon');
    check('both layouts are saved, tall first', (await reload()).reportLayouts, ['tall', 'wide']);
    check('both layouts: the preview has two images, and the summary says so',
        [both?.files, both?.description?.includes('layout: **Tall and Wide**')], [2, true]);
    check('the form ticks both saved layouts',
        pre(await lookOf(), 'Layout')?.options?.filter((o) => o.default).map((o) => o.value), ['tall', 'wide']);
    await submitClub(reportsForm.custom_id, 'u-trainer', false, { 'club:layouts': 'wide' });
    check('wide alone', (await reload()).reportLayouts, ['wide']);
    const posted2 = await (await import('../src/lib/fans/scheduler')).buildCircleReport(await reload());
    check('a wide-only report renders one wide image', posted2?.images.map((a) => a.name), [`fan-report-${club.circleId}-wide.png`]);
    await submitClub(reportsForm.custom_id, 'u-trainer', false, { 'club:layouts': 'sideways' });
    check('an unknown layout keeps the saved ones', (await reload()).reportLayouts, ['wide']);
    const reset = await submitClub(reportsForm.custom_id, 'u-trainer', false, { 'club:theme': 'default', 'club:layouts': 'tall' });
    check('default clears the theme', [(await reload()).reportTheme, reset?.description?.includes('Report theme: **Rose** (the default)')], [null, true]);
    const outsider = await submitClub(reportsForm.custom_id, 'u-nobody', false, { 'club:theme': 'neon', 'club:layouts': 'tall' });
    check('someone outside the club cannot change the look', [outsider?.ephemeral, (await reload()).reportTheme], [true, null]);
    const { layoutsOf } = await import('../src/lib/image/renderFanReport');
    check('stored layouts: empty or unknown is tall; order is fixed', [layoutsOf([]), layoutsOf(['x']), layoutsOf(['wide', 'tall'])], [['tall'], ['tall'], ['tall', 'wide']]);
    check('an unknown stored theme draws in the default', paletteOf('gone').id, 'rose');

    // ── Staff roles matched by name ───────────────────────────────────────────
    const links = await import('../src/lib/clubLinks');
    const clubsNamed = (...names: string[]) => names.map((name, i) => ({ id: `x${i}`, name, staffRoleIds: [] }));
    const owners = (clubs: { name: string }[], target: string) => links.clubsForName(clubs, target).map((c) => c.name);
    const cosmos = clubsNamed('Cosmos', 'Cosmos II', 'Primrose', 'Alt Lair', 'First Room', 'Café');
    check('"Cosmos Trainer" is Cosmos\'s', owners(cosmos, 'Cosmos Trainer'), ['Cosmos']);
    check('the longest club name wins: "Cosmos II Trainer"', owners(cosmos, 'Cosmos II Trainer'), ['Cosmos II']);
    check('emoji and punctuation are ignored', owners(cosmos, '🌌 Cosmos | Assistant'), ['Cosmos']);
    check('a near miss does not match', owners(cosmos, 'Cosmo Trainer'), []);
    check('a name run into another word does not match', owners(cosmos, 'CosmosX Trainer'), []);
    check('a two-word club matches its name run together', owners(cosmos, 'AltLair Assistant'), ['Alt Lair']);
    check('underscores split words', owners(cosmos, 'first_room trainer'), ['First Room']);
    check('accents are ignored', owners(cosmos, 'Cafe Trainer'), ['Café']);
    check('a role naming two clubs goes to both', owners(cosmos, 'Cosmos Primrose Trainer'), ['Cosmos', 'Primrose']);
    check('"Club" in a club name is optional', owners(clubsNamed('Cosmos Club'), 'Cosmos Trainer'), ['Cosmos Club']);
    check('a staff role needs Trainer or Assistant in its name',
        [links.isStaffRoleName('Cosmos Trainer'), links.isStaffRoleName('Cosmos Assistants'), links.isStaffRoleName('Cosmos')], [true, true, false]);
    check('a list equal to the matches is stored empty', links.listToStore(['b', 'a'], ['a', 'b']), []);
    check('a different list is stored', links.listToStore(['a'], ['a', 'b']), ['a']);

    // The server, as the bot reads it: Checkrose's roles by name.
    FAKE_GUILD.roles.cache.set('r-ck-trainer', { id: 'r-ck-trainer', name: 'Checkrose Trainer' });
    FAKE_GUILD.roles.cache.set('r-ck-assistant', { id: 'r-ck-assistant', name: 'Checkrose Assistant' });
    FAKE_GUILD.roles.cache.set('r-ck-member', { id: 'r-ck-member', name: 'Checkrose' });
    FAKE_GUILD.roles.cache.set('r-other-trainer', { id: 'r-other-trainer', name: 'Otherrose Trainer' });
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { homeChannelIds: [], staffRoleIds: [] } });
    await prisma.trackedCircle.update({ where: { id: other.id }, data: { active: true } });

    const byRole = await run({ sub: 'club', userId: 'u-role-asst', roles: ['r-ck-assistant'], channel: 't-check' });
    check('a "Checkrose Assistant" role holder can run /fans club', byRole.some((s) => s.kind === 'edit' && s.files === 1), true);
    check('a plain "Checkrose" member role is not staff',
        desc(await run({ sub: 'club', userId: 'u-role-member', roles: ['r-ck-member'], channel: 't-check' }))?.startsWith('Only **Checkrose**'), true);
    check("another club's Trainer role is not staff",
        desc(await run({ sub: 'club', userId: 'u-role-other', roles: ['r-other-trainer'], channel: 't-check' }))?.startsWith('Only **Checkrose**'), true);
    const roleStaff = await run({ sub: 'club', userId: 'u-role-trainer', roles: ['r-ck-trainer'], channel: 'c-staff', inThread: false });
    check("in the staff channel, a role holder's club is picked", roleStaff.find((s) => s.kind === 'edit')?.content?.includes('Checkrose'), true);

    check('channels are not matched by name',
        desc(await run({ sub: 'me', userId: 'u-behind', channel: 'checkrose-chat', inThread: false }))?.startsWith(nowhere), true);

    // The form shows what the bot uses: the matched roles, when none are stored.
    const matchedClub = await reload();
    const matchedForm = clubCmd.buildAdminModal(matchedClub, { home: ['c-ck-chat'], roles: ['r-ck-trainer', 'r-ck-assistant'] }).toJSON() as unknown as {
        custom_id: string; components: { label: string; component: { default_values?: { id: string }[] } }[];
    };
    const defaults = (label: string) => matchedForm.components.find((c) => c.label === label)?.component.default_values?.map((v) => v.id);
    check('the form pre-fills the matched roles', defaults('Staff roles'), ['r-ck-trainer', 'r-ck-assistant']);
    const keep = await submitClub(matchedForm.custom_id, 'u-officer', true, keepChannels, { 'club:home': ['c-ck-chat'] }, ['r-ck-assistant', 'r-ck-trainer']);
    check('saving the matched roles unchanged keeps following the name', (await reload()).staffRoleIds, []);
    check('home channels are stored as picked', (await reload()).homeChannelIds, ['c-ck-chat']);
    check('the confirmation says the roles were matched by name',
        [keep?.description?.includes('Staff roles: <@&r-ck-trainer> <@&r-ck-assistant> (matched by name)'), keep?.description?.includes('Home channels: <#c-ck-chat>\n')], [true, true]);

    await submitClub(matchedForm.custom_id, 'u-officer', true, keepChannels, { 'club:home': ['c-ck-chat'] }, ['r-ck-trainer']);
    check('a changed list is stored', (await reload()).staffRoleIds, ['r-ck-trainer']);
    check('a stored list replaces the name matches',
        desc(await run({ sub: 'club', userId: 'u-role-asst', roles: ['r-ck-assistant'], channel: 't-check' }))?.startsWith('Only **Checkrose**'), true);
    check('a role holder on the stored list may use the reports form',
        (await submitClub(reportsForm.custom_id, 'u-role-trainer', false, { 'club:report-time': '8pm' }, {}, [], ['r-ck-trainer']))?.ephemeral, false);
    check('and it saved', (await reload()).reportMinute, 20 * 60);
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { reportMinute: null, reportTimeZone: null } });

    const linkList = await runClubCmd({ sub: 'links', userId: 'u-officer', officer: true });
    const linkText = linkList[0]?.embeds?.map((e) => e.description).join('\n') ?? '';
    check('/club links is private', linkList[0]?.ephemeral, true);
    check('/club links shows a stored role list as set', linkText.includes('**Checkrose**\nStaff roles: <@&r-ck-trainer>'), true);
    check('/club links does not list channels', linkText.includes('Home channels'), false);
    check('/club links shows matched roles for another club', linkText.includes('**Otherrose**\nStaff roles: <@&r-other-trainer> (matched by name)'), true);
    check('/club links says when no role matched', linkText.includes('Staff roles: none found by name'), true);
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { staffRoleIds: [] } });
    await prisma.trackedCircle.update({ where: { id: other.id }, data: { active: false } });
    FAKE_GUILD.roles.cache.clear();

    // ── Club profiles ─────────────────────────────────────────────────────────
    const profile = await import('../src/commands/clubProfile');
    const directory = await import('../src/lib/clubDirectory');
    const { clubQuotaText } = await import('../src/lib/clubFormat');
    await prisma.clubDirectory.deleteMany({ where: { guildId: GUILD } });
    FAKE_GUILD.roles.cache.set('r-ck-asst', { id: 'r-ck-asst', name: 'Checkrose Assistant', members: new Collection([['u-role-asst', {}]]) });

    type ProfileJson = { custom_id: string; components: { label: string; component: { options?: { value: string; default?: boolean }[] } }[] };
    const profileForm = (c: Awaited<ReturnType<typeof reload>>, full: boolean, hasBanner: boolean) =>
        profile.buildProfileModal(c, full, hasBanner).toJSON() as unknown as ProfileJson;
    const ck = await reload();
    const staffProfile = profileForm(ck, false, false).custom_id;
    const fullProfile = profileForm(ck, true, false).custom_id;
    check('the staff profile form: bio, rules, symbol, files', profileForm(ck, false, false).components.map((c) => c.label), ['Bio', 'Rules', 'Symbol', 'Banner and rules file']);
    check('the Club Manager form has no tier any more', profileForm(ck, true, false).components.map((c) => c.label), ['Bio', 'Rules', 'Symbol', 'Banner and rules file']);
    check('a Remove list only when there is something to remove',
        [profileForm(ck, false, false).components.some((c) => c.label === 'Remove'), profileForm(ck, false, true).components.map((c) => c.label).at(-1)], [false, 'Remove']);
    check('with a banner, the list offers it', profileForm(ck, false, true).components.at(-1)?.component.options?.map((o) => o.value), ['banner']);
    check('with a banner and a rules file: five fields, the Discord limit',
        profileForm({ ...ck, rulesFile: '# Rules', rulesFileName: 'rules.md' }, true, true).components.map((c) => c.label),
        ['Bio', 'Rules', 'Symbol', 'Banner and rules file', 'Remove']);

    type Upload = { url: string; name: string; contentType: string; size: number };
    /** Submits the profile form; returns what the bot replied, in order. */
    const submitProfile = async (
        customId: string, userId: string, officer: boolean, values: Record<string, string>,
        opts: { upload?: Upload; uploads?: Upload[]; remove?: string[]; held?: string[] } = {},
    ) => {
        const out: { kind: string; content?: string | undefined; description?: string | undefined; embeds?: number | undefined; files?: number | undefined }[] = [];
        const present = new Map<string, unknown>(Object.keys(values).map((k) => [k, {}]));
        if (opts.remove !== undefined) present.set('club:profile:remove', {});
        type Reply = { content?: string; embeds?: { toJSON(): { description?: string } }[]; files?: unknown[] };
        const interaction = {
            customId, guildId: GUILD, guild: FAKE_GUILD, user: { id: userId }, deferred: false,
            member: { id: userId, roles: { cache: roleCache(officer, opts.held) }, guild: FAKE_GUILD },
            fields: {
                fields: present,
                getTextInputValue: (id: string) => values[id] ?? '',
                getStringSelectValues: (id: string) => (id === 'club:profile:remove' ? (opts.remove ?? []) : values[id] ? [values[id]] : []),
                getUploadedFiles: () => {
                    const all = opts.uploads ?? (opts.upload ? [opts.upload] : []);
                    return all.length > 0 ? new Collection(all.map((u, i) => [`a${i}`, u])) : null;
                },
            },
            reply: async (p: Reply) => void out.push({ kind: 'reply', description: p.embeds?.[0]?.toJSON().description }),
            deferReply: async () => {
                interaction.deferred = true;
                out.push({ kind: 'defer' });
            },
            editReply: async (p: Reply) =>
                void out.push({ kind: 'edit', content: p.content, description: p.embeds?.at(-1)?.toJSON().description, embeds: p.embeds?.length, files: p.files?.length }),
            followUp: async (p: Reply) => void out.push({ kind: 'followUp', content: p.content, files: p.files?.length }),
        };
        await profile.handleProfileModal(interaction as never);
        return out;
    };
    const BIO = 'Text Chat Heavy\nWordle Boomers';
    const RULES = 'https://discord.com/channels/g/c/rules';
    const kept = { 'club:profile:bio': BIO, 'club:profile:rules': RULES };

    const staffSave = await submitProfile(staffProfile, 'u-assistant', false, kept);
    check('club staff can save the bio and rules', [(await reload()).bio, (await reload()).rules], [BIO, RULES]);
    await submitProfile(staffProfile, 'u-assistant', false, { ...kept, 'club:profile:symbol': ' \u{1F90D} ' });
    check('staff set the symbol; empty clears it', [(await reload()).symbol, (await submitProfile(staffProfile, 'u-assistant', false, kept), (await reload()).symbol)], ['\u{1F90D}', null]);
    check('the reply is private, says where it is listed, then shows the post', [staffSave[0]?.kind, staffSave.find((o) => o.kind === 'edit')?.content, staffSave.at(-1)?.content?.split('\n')[0]],
        ['defer', 'Saved. **Checkrose** is listed under **A**. Its directory post:', '**\u2605 \u2500\u2500\u2500 Checkrose \u2500\u2500\u2500 \u2605**']);
    check('staff cannot submit the Club Manager form',
        (await submitProfile(fullProfile, 'u-assistant', false, kept))[0]?.description, 'Only Club Managers can use that form.');
    check('outsiders cannot edit the profile',
        (await submitProfile(staffProfile, 'u-behind', false, kept))[0]?.description?.startsWith('You must be a trainer or assistant'), true);
    check('a staff role holder can', (await submitProfile(staffProfile, 'u-role-asst', false, kept, { held: ['r-ck-asst'] })).some((o) => o.kind === 'edit'), true);
    check('a Club Manager can save the profile too', (await submitProfile(fullProfile, 'u-officer', true, kept)).find((o) => o.kind === 'edit')?.content, 'Saved. **Checkrose** is listed under **A**. Its directory post:');

    // The banner: downloaded from Discord's CDN (stubbed) and stored.
    const bannerPng = Buffer.from('89504e470d0a1a0a', 'hex');
    const realFetch = globalThis.fetch;
    const bannerUpload: Upload = { url: 'https://cdn.test/b.png', name: 'Spica banner.png', contentType: 'image/png', size: bannerPng.length };
    globalThis.fetch = (async () => new Response(bannerPng)) as typeof fetch;
    const withBanner = await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: bannerUpload });
    const storedBanner = await prisma.clubBanner.findUnique({ where: { clubId: club.id } });
    check('the banner is stored', [storedBanner ? Buffer.from(storedBanner.data).equals(bannerPng) : false, storedBanner?.fileName], [true, 'Spica banner.png']);
    check('the post carries it, with no embed', withBanner.find((o) => o.kind === 'followUp')?.files, 1);
    check('a file that is neither an image nor Markdown is refused',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: { ...bannerUpload, name: 'rules.pdf', contentType: 'application/pdf' } }))[0]?.description,
        'Upload a banner image (PNG, JPEG, GIF or WebP) and/or a rules file (.md or .txt). Other files are not accepted.');
    check('a .docx rules file is refused',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: { ...bannerUpload, name: 'rules.docx', contentType: 'application/octet-stream' } }))[0]?.description?.startsWith('Upload a banner image'), true);
    check('two banners are refused',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { uploads: [bannerUpload, bannerUpload] }))[0]?.description, 'Upload one banner image at most.');
    check('so is an oversized one',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: { ...bannerUpload, size: 9 * 1024 * 1024 } }))[0]?.description,
        'The banner must be 8 MB or smaller.');
    globalThis.fetch = (async () => new Response('gone', { status: 404 })) as typeof fetch;
    check('a failed download says so',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: bannerUpload })).at(-1)?.description?.startsWith('Could not read the banner: Discord returned 404'), true);
    globalThis.fetch = realFetch;
    check('and keeps the old banner', await prisma.clubBanner.count({ where: { clubId: club.id } }), 1);

    // A rules file: Markdown text, uploaded in the same field as the banner.
    const SHORT_RULES = '# Goals\n- **50M** a month\n- Be kind';
    const mdUpload = (text: string, name = 'Checkrose rules.md'): Upload => ({ url: `https://cdn.test/${encodeURIComponent(name)}`, name, contentType: 'text/markdown', size: Buffer.byteLength(text) });
    const serve = (byUrl: Record<string, Buffer<ArrayBuffer> | string>) => {
        globalThis.fetch = (async (url: string) => new Response(byUrl[url] ?? 'missing', { status: byUrl[url] === undefined ? 404 : 200 })) as typeof fetch;
    };
    serve({ [mdUpload(SHORT_RULES).url]: `\uFEFF${SHORT_RULES}\n`, [bannerUpload.url]: bannerPng });
    const withRules = await submitProfile(staffProfile, 'u-trainer', false, kept, { uploads: [mdUpload(SHORT_RULES), bannerUpload] });
    const afterRules = await reload();
    check('the rules file is stored as text, without the byte-order mark', [afterRules.rulesFile, afterRules.rulesFileName], [SHORT_RULES, 'Checkrose rules.md']);
    const rulesPost = withRules.find((o) => o.kind === 'followUp');
    check('the post points to the rules below it', rulesPost?.content?.includes('**Rules and goals**: in the messages below.'), true);
    check('the rules follow as their own message, as Markdown',
        withRules.filter((o) => o.kind === 'followUp').slice(1).map((o) => o.content), [SHORT_RULES]);
    check('a banner can come in the same upload', rulesPost?.files, 1);
    const LONG_RULES = `# Rules\n${'- Earn your quota every week, and say so in chat if you cannot.\n'.repeat(80)}`;
    serve({ [mdUpload(LONG_RULES).url]: LONG_RULES });
    const withLong = await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: mdUpload(LONG_RULES) });
    const longEdit = withLong.find((o) => o.kind === 'edit');
    const longMore = withLong.filter((o) => o.kind === 'followUp').slice(1).map((o) => o.content ?? '');
    check('long rules take several messages', longMore.length > 1, true);
    check('each fits a Discord message', longMore.every((m) => m.length <= 2000), true);
    check('the reply says how many follow', longEdit?.content?.includes(`It continues in ${longMore.length} messages after the post.`), true);
    check('only the post carries a file', withLong.filter((o) => o.kind === 'followUp').map((o) => o.files ?? 0).filter((n) => n > 0), [1]);
    check('every line shows once, in order, none broken', longMore.join('\n'), LONG_RULES.trim());
    check('the long file is kept whole', (await reload()).rulesFile, LONG_RULES.trim());
    const TXT = 'Be active\n**Bold** still renders';
    serve({ [mdUpload(TXT, 'rules.txt').url]: TXT });
    const withTxt = await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: mdUpload(TXT, 'rules.txt') });
    check('a .txt file is accepted and shown as Markdown',
        [withTxt.filter((o) => o.kind === 'followUp').slice(1).map((o) => o.content), (await reload()).rulesFileName], [[TXT], 'rules.txt']);
    serve({ [mdUpload(LONG_RULES).url]: LONG_RULES });
    await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: mdUpload(LONG_RULES) });
    serve({ [mdUpload('x').url]: Buffer.from([0xff, 0xfe, 0x00, 0x41]) });
    check('a file that is not UTF-8 text is refused',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: mdUpload('x') })).at(-1)?.description,
        'The rules file is not text. Save it as a UTF-8 .md or .txt file and try again.');
    check('an oversized rules file is refused',
        (await submitProfile(staffProfile, 'u-trainer', false, kept, { upload: { ...mdUpload('x'), size: 65 * 1024 } }))[0]?.description, 'The rules file must be 64 KB or smaller.');
    check('refusals keep the rules file', (await reload()).rulesFile, LONG_RULES.trim());
    globalThis.fetch = realFetch;
    check('the Remove list offers both', profileForm(await reload(), false, true).components.at(-1)?.component.options?.map((o) => o.value), ['banner', 'rules-file']);
    await submitProfile(staffProfile, 'u-trainer', false, kept, { remove: ['rules-file'] });
    // Splitting at line breaks.
    check('text that fits is one chunk', directory.splitByLines('a\nb', 10), ['a\nb']);
    check('chunks break between lines', directory.splitByLines('aaa\nbbb\nccc', 7, 7), ['aaa\nbbb', 'ccc']);
    check('the first chunk can be smaller', directory.splitByLines('aaa\nbbb\nccc', 3, 7), ['aaa', 'bbb\nccc']);
    check('a long file splits into messages of at most 2000', directory.splitByLines('x'.repeat(1500) + '\n' + 'y'.repeat(1500), 2000).map((c) => c.length), [1500, 1500]);
    check('only a line longer than a chunk is broken', directory.splitByLines('abcdefghij', 4, 4), ['abcd', 'efgh', 'ij']);

    check('the rules file can be removed, keeping the banner',
        [(await reload()).rulesFile, await prisma.clubBanner.count({ where: { clubId: club.id } })], [null, 1]);

    // ── The card ──────────────────────────────────────────────────────────────
    const { guildClubs } = await import('../src/lib/clubLinks');
    const ckFull = await prisma.trackedCircle.findUniqueOrThrow({ where: { id: club.id }, include: { banner: true } });
    const ckStaff = await directory.clubStaff(ckFull, await guildClubs(GUILD), FAKE_GUILD, true);
    check('staff: /club member entries and role holders', ckStaff, { trainers: ['<@u-trainer>'], assistants: ['<@u-assistant>', '<@u-role-asst>'] });
    check('without the member list, the role is mentioned',
        (await directory.clubStaff(ckFull, await guildClubs(GUILD), FAKE_GUILD, false)).assistants, ['<@u-assistant>', '<@&r-ck-asst>']);
    const ckCard = directory.clubCard(ckFull, ckStaff, ckFull.banner);
    check('a post is plain text with the banner attached, no embed', [ckCard.embeds.length, ckCard.files.map((f) => f.name)], [0, [`banner-${club.id}.png`]]);
    check('it opens with the name, staff on one line, then requirements', ckCard.content?.split('\n').slice(0, 3),
        ['**\u2605 \u2500\u2500\u2500 Checkrose \u2500\u2500\u2500 \u2605**', '**Trainer**: <@u-trainer> - **Assistants**: <@u-assistant>, <@u-role-asst>', `**Requirements**: ${clubQuotaText(ckFull)}`]);
    check('rules as a link, then the bio as a quote', ckCard.content?.endsWith(`[Link to Checkrose Goals/Rules](${RULES})\n\n> Text Chat Heavy\n> Wordle Boomers`), true);
    check('rules as text get a heading', directory.clubCard({ ...ckFull, rules: 'Be active.' }, ckStaff, null).content?.includes('**Rules**\nBe active.'), true);
    check('no banner, no file', directory.clubCard(ckFull, ckStaff, null).files.length, 0);
    check("a club's own symbol frames its name", directory.clubCard({ ...ckFull, symbol: '\u{1F90D}' }, ckStaff, null).content?.split('\n')[0],
        '**\u{1F90D} \u2500\u2500\u2500 Checkrose \u2500\u2500\u2500 \u{1F90D}**');
    const longCard = directory.clubCard({ ...ckFull, bio: 'b'.repeat(1400), rules: 'r'.repeat(900) }, ckStaff, null);
    check('a post past 2000 characters continues in a message after it',
        [longCard.content!.length <= 2000, longCard.followUps.length, longCard.followUps.every((m) => m.length <= 2000)], [true, 1, true]);

    // ── Avatars: fixed files in assets/clubs, matched by a word of the name ──
    const { clubAvatarPath } = await import('../src/lib/clubAvatar');
    const avatarOf = (name: string) => clubAvatarPath(name)?.split(/[\\/]/).pop() ?? null;
    check('an avatar matches the club name', avatarOf('Cosmos'), 'cosmos.png');
    check('any word of the name, any case', avatarOf('Team COSMOS!'), 'cosmos.png');
    check('part of a word is not a match', avatarOf('Checkrose'), null);
    check('a name matching two avatars gets neither', avatarOf('Rose Lily'), null);

    // ── The directory ─────────────────────────────────────────────────────────
    type DirSent = { content?: string; embeds: { toJSON(): { title?: string; description?: string } }[]; files: unknown[]; allowedMentions?: { parse?: unknown[] } };
    /**
     * A channel that keeps what is posted in it and in its threads (`place`
     * is the channel or thread ID), and what is edited or deleted. Deleting a
     * thread deletes its messages, as on Discord.
     */
    const dirChannel = (id: string) => {
        const rec = {
            sent: [] as { id: string; place: string; payload: DirSent }[],
            edits: [] as string[],
            deleted: [] as string[],
            live: new Map<string, DirSent>(),
            placeOf: new Map<string, string>(),
            threads: new Map<string, { name: string; locked: boolean; archived: boolean }>(),
        };
        let n = 0;
        let t = 0;
        const target = (place: string) => ({
            id: place,
            send: async (payload: DirSent) => {
                n += 1;
                const mid = `${id}-m${n}`;
                rec.live.set(mid, payload);
                rec.placeOf.set(mid, place);
                rec.sent.push({ id: mid, place, payload });
                return { id: mid };
            },
            messages: {
                fetch: async (mid: string) => {
                    if (!rec.live.has(mid) || rec.placeOf.get(mid) !== place) throw new Error('Unknown Message');
                    return {
                        id: mid,
                        edit: async (p: DirSent) => {
                            rec.live.set(mid, p);
                            rec.edits.push(mid);
                        },
                        delete: async () => {
                            rec.live.delete(mid);
                            rec.deleted.push(mid);
                        },
                    };
                },
            },
        });
        const thread = (tid: string) => ({
            ...target(tid),
            get archived() {
                return rec.threads.get(tid)?.archived ?? false;
            },
            get locked() {
                return rec.threads.get(tid)?.locked ?? false;
            },
            setArchived: async (archived: boolean) => void (rec.threads.get(tid)!.archived = archived),
            setLocked: async (locked: boolean) => void (rec.threads.get(tid)!.locked = locked),
            delete: async () => {
                rec.threads.delete(tid);
                for (const [mid, place] of rec.placeOf) if (place === tid) rec.live.delete(mid);
                rec.deleted.push(tid);
            },
        });
        const channel = {
            ...target(id),
            threads: {
                create: async ({ name }: { name: string }) => {
                    t += 1;
                    const tid = `${id}-t${t}`;
                    rec.threads.set(tid, { name, locked: false, archived: false });
                    return thread(tid);
                },
                fetch: async (tid: string) => (rec.threads.has(tid) ? thread(tid) : null),
            },
        };
        FAKE_GUILD.channelsById.set(id, channel);
        /** What a thread holds now, in order. */
        const inThread = (name: string) => {
            const tid = [...rec.threads.entries()].find(([, v]) => v.name === name)?.[0];
            return [...rec.live.entries()].filter(([mid]) => rec.placeOf.get(mid) === tid).map(([, p]) => p);
        };
        return { channel, rec, inThread };
    };
    const shape = (p: DirSent) => `${p.content ?? ''}|${p.embeds.length}|${p.files.length}`;
    const lastDesc = (log: Sent[]) => log.at(-1)?.embeds?.[0]?.description ?? '';

    // Groups come from the expected rank, with S+ and S together.
    check('rank groups: S+ and S together, the rest as they are',
        (['S_PLUS', 'S', 'A_PLUS', 'A', 'B_PLUS', 'CASUAL'] as const).map((rank) => directory.rankGroup(rank)), ['S', 'S', 'A_PLUS', 'A', 'B_PLUS', 'CASUAL']);
    check('no expected rank: not listed', directory.rankGroup(null), null);
    // The directory tests below list Checkrose only: Looser Club's rank would list it under B+.
    await prisma.trackedCircle.update({ where: { id: loose.id }, data: { rank: null } });

    check('/club directory is for Club Managers', desc(await runClubCmd({ sub: 'directory', userId: 'u-trainer' })), 'Only Club Managers can post the club directory.');
    check('/club directory needs a channel the first time', desc(await runClubCmd({ sub: 'directory', userId: 'u-officer', officer: true })), 'Pick a channel to post the directory in.');

    const dirA = dirChannel('c-directory');
    const dirPostedText = lastDesc(await runClubCmd({ sub: 'directory', userId: 'u-officer', officer: true, strings: { channel: 'c-directory' } }));
    check('/club directory posts it', dirPostedText.startsWith('Posted the directory in <#c-directory> with 1 club.'), true);
    check('and names the clubs with no tier', dirPostedText.includes('Not listed, with no expected rank:') && dirPostedText.includes('**Otherrose**'), true);
    const firstLine = (m: { place: string; payload: DirSent }) => `${m.place}: ${m.payload.content?.split('\n')[0] ?? ''}|${m.payload.embeds.length}|${m.payload.files.length}`;
    check('a thread per rank group, named after it, locked', [...dirA.rec.threads.values()].map((t) => [t.name, t.locked]), [['A', true]]);
    check('in the thread: heading, post, Directory; then in the channel: group boxes, how to apply, poster', dirA.rec.sent.map(firstLine), [
        'c-directory-t1: ## __Current A Clubs__|0|0',
        'c-directory-t1: **\u2605 \u2500\u2500\u2500 Checkrose \u2500\u2500\u2500 \u2605**|0|1',
        `c-directory-t1: ${'-'.repeat(88)}|0|0`,
        'c-directory: |5|0',
        'c-directory: ## How to apply|0|0',
        'c-directory: |0|1',
    ]);
    check("the thread's Directory links to each post in it", dirA.rec.sent[2]?.payload.content,
        `${'-'.repeat(88)}\n__**Directory**__\n[Checkrose](https://discord.com/channels/${GUILD}/c-directory-t1/c-directory-m2)`);
    check('posted with its links: nothing needs editing after', dirA.rec.edits, []);
    check('a box per rank group', dirA.rec.sent[3]?.payload.embeds.map((e) => e.toJSON().title), ['S [Competitive]', 'A+ [Semi Competitive+]', 'A [Semi-Competitive]', 'B+ [Semi-Casual]', 'Casual']);
    check("a box's title links to its group's thread; a group with no clubs has no link", dirA.rec.sent[3]?.payload.embeds.map((e) => (e.toJSON() as { url?: string }).url ?? null),
        [null, null, `https://discord.com/channels/${GUILD}/c-directory-t1`, null, null]);
    const posterFile = dirA.rec.sent[5]?.payload.files[0] as { name?: string; attachment?: Buffer } | undefined;
    check('the poster is last, a JPEG', [posterFile?.name, posterFile?.attachment?.subarray(0, 3).toString('hex')], ['clubs.jpg', 'ffd8ff']);
    check('nothing in it pings', dirA.rec.sent.every((m) => JSON.stringify(m.payload.allowedMentions?.parse) === '[]'), true);

    // Same clubs: edited in place, and only what changed.
    const dirAgain = await directory.publishDirectory(FAKE_GUILD, dirA.channel);
    check('a refresh with nothing changed edits nothing', [dirAgain.mode, dirA.rec.edits.length, dirA.rec.sent.length], ['edited', 0, 6]);
    check('a forced refresh edits every message', [(await directory.publishDirectory(FAKE_GUILD, dirA.channel, undefined, { force: true })).mode, dirA.rec.edits.length], ['edited', 6]);
    // A profile change refreshes it on its own: just that post.
    await submitProfile(staffProfile, 'u-trainer', false, { ...kept, 'club:profile:bio': 'Now T30 pushing' });
    await directory.refreshDirectory(FAKE_GUILD);
    check('saving a profile updates the post', dirA.rec.live.get('c-directory-m2')?.content?.endsWith('> Now T30 pushing'), true);
    check('and only the post', dirA.rec.edits.slice(6), ['c-directory-m2']);
    // A sync moves the club's uma.moe rank, which only the poster shows.
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { monthlyRank: 4321 } });
    await directory.refreshDirectory(FAKE_GUILD);
    check('a new uma.moe rank updates only the poster', dirA.rec.edits.slice(7), ['c-directory-m6']);
    // A quiet thread archives itself after a week; an edit opens it again first.
    dirA.rec.threads.get('c-directory-t1')!.archived = true;
    await submitProfile(staffProfile, 'u-trainer', false, { ...kept, 'club:profile:bio': 'Still T30 pushing' });
    await directory.refreshDirectory(FAKE_GUILD);
    check('an archived thread is reopened to edit in it', [dirA.rec.threads.get('c-directory-t1')?.archived, dirA.rec.edits.at(-1)], [false, 'c-directory-m2']);

    // A club gets an expected rank: the run no longer fits, so it is posted afresh.
    await prisma.trackedCircle.update({ where: { id: other.id }, data: { rank: 'S' } });
    const dirRegrouped = await directory.publishDirectory(FAKE_GUILD, dirA.channel);
    check('a new club reposts the directory: old thread and channel messages go', [dirRegrouped.mode, dirRegrouped.listed, dirA.rec.deleted, dirA.rec.live.size],
        ['posted', 2, ['c-directory-t1', 'c-directory-m4', 'c-directory-m5', 'c-directory-m6'], 10]);
    check('Otherrose (no rules link) gets its Goals/Rules thread first, then a thread per rank group, highest first',
        [...dirA.rec.threads.values()].map((t) => t.name), ['Otherrose Goals/Rules', 'S', 'A']);
    check('Checkrose links its own rules, so it gets none', [...dirA.rec.threads.values()].some((t) => t.name === 'Checkrose Goals/Rules'), false);
    const otherRules = (await prisma.trackedCircle.findUniqueOrThrow({ where: { id: other.id } })).rulesThreadId;
    check('the rules thread opens by saying who may post', dirA.inThread('Otherrose Goals/Rules').map((p) => p.content), [directory.rulesThreadOpening('Otherrose')]);
    check('and is locked', dirA.rec.threads.get(otherRules!)?.locked, true);
    // Unlocked by hand: the next refresh locks it again.
    dirA.rec.threads.get(otherRules!)!.locked = false;
    await directory.refreshDirectory(FAKE_GUILD);
    check('a refresh locks a rules thread found unlocked', dirA.rec.threads.get(otherRules!)?.locked, true);
    check("the club's post links to it", dirA.inThread('S').find((p) => p.content?.startsWith('**\u2605'))?.content?.includes(`[Link to Otherrose Goals/Rules](https://discord.com/channels/${GUILD}/${otherRules})`), true);
    await directory.publishDirectory(FAKE_GUILD, dirA.channel, undefined, { force: true });
    check('a repost keeps the rules thread and what is in it', [(await prisma.trackedCircle.findUniqueOrThrow({ where: { id: other.id } })).rulesThreadId, dirA.rec.threads.has(otherRules!)], [otherRules, true]);
    // A message deleted by hand: posted afresh too.
    dirA.rec.live.delete([...dirA.rec.live.keys()][1]!);
    check('an automatic refresh with nothing changed does not look', (await directory.publishDirectory(FAKE_GUILD, dirA.channel)).mode, 'edited');
    check('a forced one finds it and reposts', (await directory.publishDirectory(FAKE_GUILD, dirA.channel, undefined, { force: true })).mode, 'posted');

    const dirB = dirChannel('c-directory-2');
    const dirMoveText = lastDesc(await runClubCmd({ sub: 'directory', userId: 'u-officer', officer: true, strings: { channel: 'c-directory-2' } }));
    // The old channel keeps only the rules thread, which people may have written in; the new one gets its own.
    check('/club directory can move it', [dirMoveText.startsWith('Posted the directory in <#c-directory-2> with 2 clubs.'), dirB.rec.sent.length, [...dirA.rec.threads.values()].map((t) => t.name)],
        [true, 10, ['Otherrose Goals/Rules']]);
    check('/club directory with no channel refreshes it where it is',
        lastDesc(await runClubCmd({ sub: 'directory', userId: 'u-officer', officer: true })).startsWith('Updated the directory in <#c-directory-2>'), true);

    // Another rank, another thread.
    await prisma.trackedCircle.update({ where: { id: loose.id }, data: { rank: 'B_PLUS' } });
    await directory.refreshDirectory(FAKE_GUILD);
    check('a B+ club gets the B+ thread', dirB.inThread('B+')[0]?.content, '## __Current B+ Clubs__');
    await prisma.trackedCircle.update({ where: { id: loose.id }, data: { rank: null } });
    await directory.refreshDirectory(FAKE_GUILD);

    // A rules file posts after the club's post, in messages of its own.
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { rulesFile: LONG_RULES.trim(), rulesFileName: 'rules.md' } });
    await directory.refreshDirectory(FAKE_GUILD);
    const inA = dirB.inThread('A');
    const postAt = inA.findIndex((p) => p.content?.startsWith('**\u2605 \u2500\u2500\u2500 Checkrose'));
    const indexAt = inA.findIndex((p) => p.content?.startsWith('-----'));
    check('the rules file follows the post, all of it', inA.slice(postAt + 1, indexAt).map((p) => p.content).join('\n'), LONG_RULES.trim());

    // Only a club's staff and Club Managers may post in its rules thread.
    const { guardRulesThread, linkedChannelId } = await import('../src/lib/clubRulesThreads');
    // After the move, Otherrose's rules thread is the one in the new channel.
    const otherRulesNow = (await prisma.trackedCircle.findUniqueOrThrow({ where: { id: other.id } })).rulesThreadId!;
    const guardLog: string[] = [];
    const threadPost = (channelId: string, userId: string, opts: { officer?: boolean; bot?: boolean } = {}) => ({
        guildId: GUILD, channelId, channel: { isThread: () => true },
        author: { bot: opts.bot ?? false, send: async (t: string) => void guardLog.push(`dm ${userId}: ${t}`) },
        member: { id: userId, roles: { cache: roleCache(opts.officer ?? false) }, guild: FAKE_GUILD },
        delete: async () => void guardLog.push(`deleted ${userId}`),
    });
    check('an outsider in a rules thread is removed and told why', [await guardRulesThread(threadPost(otherRulesNow, 'u-behind')), guardLog],
        [true, ['deleted u-behind', "dm u-behind: Only **Otherrose**'s trainers and assistants can post in its Goals/Rules thread, so your message there was removed."]]);
    check('a Club Manager may post', await guardRulesThread(threadPost(otherRulesNow, 'u-officer', { officer: true })), false);
    check('bots are left alone', await guardRulesThread(threadPost(otherRulesNow, 'u-bot', { bot: true })), false);
    check('other threads are not guarded', await guardRulesThread(threadPost('t-elsewhere', 'u-behind')), false);
    check('a thread link gives the thread ID', [linkedChannelId('https://discord.com/channels/123/456'), linkedChannelId('https://discord.com/channels/123/456/789'), linkedChannelId('https://example.com')], ['456', '456', null]);
    // A club whose Rules link points at its own thread: that thread is guarded too.
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { rules: 'https://discord.com/channels/123/456' } });
    check("its staff may post in the thread it links", await guardRulesThread(threadPost('456', 'u-trainer')), false);
    check('an outsider there is removed', await guardRulesThread(threadPost('456', 'u-behind')), true);
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { rules: RULES } });
    await prisma.trackedCircle.update({ where: { id: club.id }, data: { rulesFile: null, rulesFileName: null } });

    await directory.refreshDirectory(FAKE_GUILD);
    await prisma.clubDirectory.deleteMany({ where: { guildId: GUILD } });
    await prisma.trackedCircle.updateMany({ where: { guildId: GUILD }, data: { tier: null } });
    FAKE_GUILD.roles.cache.clear();
    FAKE_GUILD.channelsById.clear();

    // ── Clubs and circles are one thing ───────────────────────────────────────
    const runClub = runClubCmd;
    const created = await runClub({ sub: 'create', userId: 'u-officer', officer: true, strings: { name: 'Fresh Club', rank: 'A' } });
    const fresh = await prisma.trackedCircle.findFirst({ where: { guildId: GUILD, name: 'Fresh Club' } });
    check('/club create without a circle makes an untracked club', [fresh?.circleId, fresh?.rank], [null, 'A']);
    check('/club create confirms', created.find((x) => x.kind === 'edit')?.embeds?.[0]?.title, 'Club created');
    check('/club create refuses a taken name, ignoring case',
        desc(await runClub({ sub: 'create', userId: 'u-officer', officer: true, strings: { name: 'fresh club', rank: 'B_PLUS' } })), 'A club named **fresh club** already exists.');

    // Casual sits below B.
    await runClub({ sub: 'create', userId: 'u-officer', officer: true, strings: { name: 'Casual Club', rank: 'CASUAL' } });
    const casual = await prisma.trackedCircle.findFirstOrThrow({ where: { guildId: GUILD, name: 'Casual Club' } });
    check('a club can be Casual', casual.rank, 'CASUAL');
    const casualForm = clubCmd.buildAdminModal(casual).toJSON() as unknown as ModalJson;
    check('Casual is listed first, below B+', pre(casualForm, 'Expected rank')?.options?.slice(0, 2).map((o) => o.value), ['CASUAL', 'B_PLUS']);
    const { renderClubList } = await import('../src/lib/image/renderClubList');
    const png = await renderClubList([{ id: casual.id, name: casual.name, rank: 'CASUAL', headcount: null, quotaText: 'Not set' }]);
    check('the club directory draws a Casual badge', png.subarray(1, 4).toString(), 'PNG');

    const allAgain = await run({ sub: 'all', userId: 'u-officer', officer: true });
    const allTitle = allAgain.filter((x) => x.kind === 'edit').at(-1)?.embeds?.[0]?.title;
    check('fan checks skip clubs without a uma.moe circle', allTitle, 'Quota check · 1 circle');

    // /fans circle add for a circle whose uma.moe name matches an untracked club
    // folds into that club instead of making a second one.
    const { adoptUntrackedClub } = await import('../src/lib/fans/ingest');
    const added = await prisma.trackedCircle.create({ data: { guildId: GUILD, circleId: BigInt(999990), name: 'fresh CLUB', quota: BigInt(70_000_000) } });
    await prisma.fanSnapshot.create({ data: { trackedCircleId: added.id, viewerId: BigInt(77), year, month, day: 1, cumulativeFans: BigInt(5) } });
    const survivor = await adoptUntrackedClub(added);
    check('the club takes over the tracking', [survivor.id, String(survivor.circleId), String(survivor.quota)], [fresh?.id, '999990', '70000000']);
    check('the club keeps its own info', survivor.rank, 'A');
    check('the duplicate row is gone', await prisma.trackedCircle.count({ where: { id: added.id } }), 0);
    check('its fan data moved to the club', await prisma.fanSnapshot.count({ where: { trackedCircleId: survivor.id } }), 1);
    const other2 = await prisma.trackedCircle.create({ data: { guildId: GUILD, circleId: BigInt(999991), name: 'No Match' } });
    check('no same-name club means no change', (await adoptUntrackedClub(other2)).id, other2.id);

    // /help: every command on a page, said who can use it, within Discord's limits.
    const help = await import('../src/commands/help');
    const { commands: registered } = await import('../src/commands/index');
    const helpJson = [...registered.values()].map((c) => c.data.toJSON() as unknown as import('../src/commands/help').CommandJson);
    const entries = help.helpEntries(helpJson);
    check('every command has a /help audience', entries.filter((e) => !(e.name in help.AUDIENCE)).map((e) => e.name), []);
    check('no /help audience is left for a command that is gone', Object.keys(help.AUDIENCE).filter((k) => !entries.some((e) => e.name === k)), []);
    check('every command has a /help page', [...new Set(entries.map((e) => e.name.split(' ')[0]!))].filter((n) => !(n in help.TOPIC_OF)), []);
    check('subcommands in a group are listed', entries.some((e) => e.name === 'club member add'), true);
    type V2 = { type: number; content?: string; components?: V2[]; accessory?: V2 };
    const flat = (c: V2): V2[] => [c, ...(c.components ?? []).flatMap(flat), ...(c.accessory ? flat(c.accessory) : [])];
    const pages = (['start', 'fans', 'clubs', 'applications', 'timer', 'tools'] as const).map((t) => ({
        topic: t,
        parts: flat(help.buildHelp(helpJson, t, { manager: false, avatarUrl: 'https://cdn.example/a.png' }).toJSON() as unknown as V2),
    }));
    const pageText = (parts: V2[]) => parts.map((p) => p.content ?? '').join('\n');
    const shown = pages.filter((p) => p.topic !== 'start').map((p) => pageText(p.parts)).join('\n');
    check('every command is on a topic page', entries.filter((e) => !shown.includes(`\`/${e.name}\``)).map((e) => e.name), []);
    check('each page stays under 4000 characters of text', pages.every((p) => pageText(p.parts).length <= 4000), true);
    check('and 40 components', pages.every((p) => p.parts.length <= 40), true);
    check('each page has the topic menu, its page picked',
        pages.every((p) => p.parts.some((c) => c.type === 3 && (c as unknown as { options: { value: string; default?: boolean }[] }).options.find((o) => o.default)?.value === p.topic)), true);
    check('a Club Manager is told everything is open to them',
        pageText(flat(help.buildHelp(helpJson, 'start', { manager: true }).toJSON() as unknown as V2)).includes('You are a Club Manager'), true);
    const { rememberCommandIds, commandMention } = await import('../src/lib/commandIds');
    check('without IDs a command is shown as code', commandMention('fans me'), '`/fans me`');
    rememberCommandIds([{ id: '111', name: 'fans' }, { id: '222', name: 'club' }]);
    check('with them it is a clickable mention, grouped subcommands too', [commandMention('fans me'), commandMention('club member add')], ['</fans me:111>', '</club member add:222>']);
    rememberCommandIds([]);
    help.setHelpSource(() => helpJson);
    let helpReply: { components?: { toJSON(): unknown }[]; flags?: number } | undefined;
    await help.execute({ reply: async (r: typeof helpReply) => void (helpReply = r), member: null, client: null } as never);
    const { MessageFlags: Flags } = await import('discord.js');
    check('/help replies only to the asker, as a laid-out panel', helpReply?.flags, Flags.IsComponentsV2 | Flags.Ephemeral);
    let updated: { components?: { toJSON(): unknown }[] } | undefined;
    await help.handleHelpSelect({ values: ['timer'], update: async (r: typeof updated) => void (updated = r), member: null, client: null } as never);
    check('picking a topic swaps the page in place', pageText(flat(updated?.components?.[0]?.toJSON() as V2)).includes('## Trainer Timer'), true);
    check('the menu is routed to it', [help.isHelpSelect(help.HELP_SELECT_ID), help.isHelpSelect('timer:start')], [true, false]);

    await prisma.clubDirectory.deleteMany({ where: { guildId: GUILD } });
    await prisma.trackedCircle.deleteMany({ where: { guildId: GUILD } });
    await prisma.trainerLink.deleteMany({ where: { guildId: GUILD } });
    await prisma.$disconnect();

    // A club typed by name instead of picked from the suggestions.
    const { findClubByIdOrName } = await import('../src/commands/club');
    const LG = `test-lookup-${Date.now()}`;
    const ascella = await prisma.trackedCircle.create({ data: { guildId: LG, name: 'Ascella' } });
    await prisma.trackedCircle.create({ data: { guildId: LG, name: 'Rose' } });
    await prisma.trackedCircle.create({ data: { guildId: LG, name: 'Primrose' } });
    check('club lookup: by ID, by exact name ignoring case, by a single partial match', [
        (await findClubByIdOrName(LG, ascella.id))?.name,
        (await findClubByIdOrName(LG, 'ascella'))?.name,
        (await findClubByIdOrName(LG, 'Asc'))?.name,
    ], ['Ascella', 'Ascella', 'Ascella']);
    check('club lookup: exact name wins over a longer match; ambiguous or unknown is null', [
        (await findClubByIdOrName(LG, 'Rose'))?.name,
        await findClubByIdOrName(LG, 'ros'),
        await findClubByIdOrName(LG, 'Rigil'),
    ], ['Rose', null, null]);
    await prisma.trackedCircle.deleteMany({ where: { guildId: LG } });

    // Club directory image: grouped by expected rank, highest first, names sorted within.
    const { groupByRank } = await import('../src/lib/image/renderClubList');
    const dc = (name: string, rank: string | null, daily: number | null = null) => ({ id: name, name, rank: rank as never, headcount: 30, quotaText: '', dailyRequirement: daily });
    const grouped = groupByRank([
        dc('Umbra', 'CASUAL'), dc('Tempest', null), dc('Rose', 'A', 2_000_000), dc('Spica', 'S'),
        dc('Canopus', 'A', 2_000_000), dc('Capella', 'A', 1_500_000), dc('Cosmos', 'A', 3_000_000), dc('Ascella', 'A'), dc('Alkes', 'A_PLUS'),
    ]);
    check('directory: groups run S+ to Casual, then unset; empty ranks left out', grouped.map((g) => g.rank), ['S', 'A_PLUS', 'A', 'CASUAL', null]);
    check('directory: highest daily requirement first, ties by name, no quota last', grouped[2]!.clubs.map((c) => c.name), ['Cosmos', 'Canopus', 'Rose', 'Capella', 'Ascella']);
    const { shortDaily } = await import('../src/lib/image/renderClubList');
    check('directory: daily figures stay short', [shortDaily(8_233_333), shortDaily(533_333), shortDaily(1_000), shortDaily(950)], ['8.2M', '533K', '1K', '950']);
    const { clubDailyRequirement } = await import('../src/lib/clubFormat');
    const nov = new Date('2026-11-10T12:00:00Z');
    check('daily requirement: monthly over the game month, 2-weekly over 14, none without a quota', [
        clubDailyRequirement({ quota: 300_000_000n as never, quotaPeriod: 'MONTH' }, nov),
        clubDailyRequirement({ quota: 140_000_000n as never, quotaPeriod: 'BIWEEKLY' }, nov),
        clubDailyRequirement({ quota: 0n as never, quotaPeriod: 'DAY' }, nov),
    ], [10_000_000, 10_000_000, null]);

    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail === 0 ? 0 : 1);
}

main();

/**
 * End-to-end test for the timer scheduler.
 *
 * Exercises the path that matters most: a run that reached zero while the bot
 * was offline must still ping the trainer when the bot comes back, rather than
 * being silently dropped. Uses a stub Discord client so no network is needed.
 *
 *   DATABASE_URL=postgresql://... npm run test:scheduler
 */
import { prisma } from '../src/db/prisma';
import { PING_OPENERS, RARE_OPENER_CHANCE, RARE_PING_OPENERS, buildPingContent, pickOpener, startScheduler } from '../src/lib/timer/scheduler';

/** The base special chance, and how many of `n` even steps it covers. */
const P = RARE_OPENER_CHANCE;
const stepsOf = (n: number, chance = P) => Math.round(n * chance);

const G = 'test-guild-sched';
const CHANNEL = 'chan-1';
let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  got=${JSON.stringify(actual)} want=${JSON.stringify(expected)}`);
}

/** Records everything the scheduler tries to send or delete. */
const sent: { content: string; mentions: string[] }[] = [];
const deleted: string[] = [];
let nextMessageId = 1000;

const channelStub = {
    isTextBased: () => true,
    send: async (options: { content?: string; components?: { toJSON(): unknown }[]; allowedMentions?: { users?: string[] } }) => {
        // A ping is a Components V2 box: read its text blocks back in order, as one text.
        const blocks = (options.components ?? []).flatMap((c) => ((c.toJSON() as { components?: { content?: string }[] }).components ?? []));
        const content = options.content ?? blocks.flatMap((b) => (b.content === undefined ? [] : [b.content])).join('\n');
        sent.push({ content, mentions: options.allowedMentions?.users ?? [] });
        return { id: String(nextMessageId++) };
    },
    messages: {
        fetch: async () => ({ edit: async () => undefined }),
        delete: async (id: string) => {
            deleted.push(id);
        },
    },
};

/** The DM copies, read back the same way as channel pings. */
const dms: { content: string }[] = [];
const userStub = {
    send: async (options: { components?: { toJSON(): unknown }[] }) => {
        const blocks = (options.components ?? []).flatMap((c) => ((c.toJSON() as { components?: { content?: string }[] }).components ?? []));
        dms.push({ content: blocks.flatMap((b) => (b.content === undefined ? [] : [b.content])).join('\n') });
        return {};
    },
};

// No guilds cached or fetchable: milestone roles are skipped, as for a guild the bot left.
const clientStub = { channels: { fetch: async () => channelStub }, guilds: { cache: new Map(), fetch: async () => null }, users: { fetch: async () => userStub } } as never;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
    await prisma.trainingRun.deleteMany({ where: { guildId: G } });
    await prisma.trainingTimer.deleteMany({ where: { guildId: G } });
    await prisma.timerNotification.deleteMany({ where: { channelId: CHANNEL } });
    await prisma.timerUserSettings.deleteMany({ where: { guildId: G } });
    // DM Me Too on, so the DM copy can be compared with the channel ping.
    await prisma.timerUserSettings.create({ data: { guildId: G, discordUserId: 'trainer-a', dmPing: true } });

    // A run that ended 40 minutes ago, i.e. while the bot was down.
    const endedAt = new Date(Date.now() - 40 * 60_000);
    await prisma.trainingTimer.create({
        data: {
            guildId: G,
            channelId: CHANNEL,
            panelMessageId: 'panel-1',
            discordUserId: 'trainer-a',
            startedAt: new Date(endedAt.getTime() - 50 * 60_000),
            expiresAt: endedAt,
        },
    });

    // A run still in progress must be left alone.
    await prisma.trainingTimer.create({
        data: {
            guildId: G,
            channelId: CHANNEL,
            discordUserId: 'trainer-b',
            startedAt: new Date(),
            expiresAt: new Date(Date.now() + 30 * 60_000),
        },
    });

    const stop = startScheduler(clientStub);
    await sleep(1500);

    check('offline expiry delivered one ping', sent.length, 1);
    check('ping mentions the right trainer', sent[0]?.mentions, ['trainer-a']);
    check('DM copy: one, the same box as the channel ping', [dms.length, dms[0]?.content === sent[0]?.content], [1, true]);
    check('ping pings the trainer', sent[0]?.content.includes('<@trainer-a>'), true);
    check('ping explains the delay', sent[0]?.content.includes('while I was offline'), true);
    check('ping confirms it still counted', sent[0]?.content.includes('It still counts!'), true);
    check('first run is celebrated', sent[0]?.content.includes('**Debut!** Your very first run is on the record!'), true);
    const allOpeners = [...PING_OPENERS, ...RARE_PING_OPENERS];
    const { fillOpener: fillLine } = await import('../src/lib/timer/openers');
    // The mention can sit anywhere in a line, so compare the whole filled-in line.
    check('ping opens with one of the openers', allOpeners.some((o) => sent[0]?.content.startsWith(fillLine(o, 'trainer-a'))), true);
    check('openers: every one names the trainer at least once', allOpeners.every((o) => o.split('{user}').length >= 2), true);
    check('openers: below the base chance a rare one, spread evenly', [pickOpener(0), pickOpener(P - 1e-7), pickOpener(P / 2)], [RARE_PING_OPENERS[0], RARE_PING_OPENERS[RARE_PING_OPENERS.length - 1], RARE_PING_OPENERS[Math.floor(RARE_PING_OPENERS.length / 2)]]);
    check('openers: from the base chance up a common one, spread evenly', [pickOpener(P), pickOpener(P + (1 - P) * 0.5), pickOpener(0.9999)], [PING_OPENERS[0], PING_OPENERS[Math.floor(PING_OPENERS.length / 2)], PING_OPENERS[PING_OPENERS.length - 1]]);
    let rare = 0;
    for (let i = 0; i < 100000; i += 1) if (RARE_PING_OPENERS.includes(pickOpener(i / 100000))) rare += 1;
    check('openers: the base chance is 6%, and rare ones are 6% of the range', [P, rare], [0.06, stepsOf(100000)]);
    check('openers: the mention can sit mid-sentence', buildPingContent('u1', { milestone: null, newLongestStreak: false, currentStreakDays: 1, firstOfDay: false, totalRuns: 3 } as never, 0, null, () => (RARE_PING_OPENERS.findIndex((o) => o.startsWith('Torena')) + 0.5) / RARE_PING_OPENERS.length * P), "Torena-san, there's a new burger place in town! I'll ask El and Grass to come too, so come with me, okay <@u1>? We can host a party afterwards too! I can't wait...");

    // Rare lines are recorded and tallied.
    const rares = await import('../src/lib/timer/rares');
    const { RARE_OPENERS } = await import('../src/lib/timer/openers');
    // Set 1.1 opens with Overslept?! now; Machitan moved to Set 1.2 (owner, 2026-11-22), first there.
    check('specials: Set 1.2 starts with Matikanetannhauser', (await import('../src/lib/timer/openers')).SPECIAL_SETS.find((x) => x.id === 'set1-2')!.openers[0]?.name, 'Matikanetannhauser');
    const RG = `test-rares-${Date.now()}`;
    check('rares: a rare line is rare, a common one is not', [rares.isRareOpener(RARE_PING_OPENERS[1]!), rares.isRareOpener(PING_OPENERS[0]!)], [true, false]);
    await rares.recordRareOpener(RG, 'u1', RARE_PING_OPENERS[1]!);
    await rares.recordRareOpener(RG, 'u2', RARE_PING_OPENERS[1]!);
    await rares.recordRareOpener(RG, 'u3', RARE_PING_OPENERS[3]!);
    // Fixed times around the Fortune Tent's opening: before it, Matikanefukukitaru is hidden everywhere.
    const { isOpenAt } = await import('../src/lib/timer/openers');
    const PRE = new Date('2026-11-20T00:00:00Z');
    const POST = new Date('2026-11-23T03:00:00Z');
    const tally = await rares.rareTally(RG);
    check('rares: tally per line, first finder kept', [tally.length, tally[1]?.count, tally[1]?.firstUserId, tally[3]?.count, tally[0]?.count], [RARE_PING_OPENERS.length, 2, 'u1', 1, 0]);
    type ViewJson = { embeds: { title?: string; description?: string; fields?: { name: string; value: string }[]; footer?: { text: string } }[]; components: { components: { custom_id: string; label?: string; disabled?: boolean; placeholder?: string; options?: { label: string; value: string }[] }[] }[] };
    const json = (v: { embeds: { toJSON(): unknown }[]; components: { toJSON(): unknown }[] }) => ({ embeds: v.embeds.map((e) => e.toJSON()), components: v.components.map((c) => c.toJSON()) }) as ViewJson;
    const { SPECIAL_SETS: SETS } = await import('../src/lib/timer/openers');
    const page0 = json(rares.specialsView(tally, rares.SPECIALS_FIRST_PAGE, undefined, PRE));
    const embed = page0.embeds[0]!;
    const col = (n: number) => embed.fields?.[n]?.value.split('\n') ?? [];
    check('specials: one set per page, three columns', [embed.title, embed.description, embed.fields?.map((f) => f.name), col(0).length, col(2).length], [
        `Specials found: 2 of ${RARE_OPENERS.filter((o) => !o.extra && isOpenAt(o, PRE)).length}`,
        `**Set 1.1: ${SETS[0]!.name}** (2 of ${SETS[0]!.openers.filter((o) => isOpenAt(o, PRE)).length})`,
        ['Special', 'Times', 'First found by'],
        SETS[0]!.openers.filter((o) => isOpenAt(o, PRE)).length,
        SETS[0]!.openers.filter((o) => isOpenAt(o, PRE)).length,
    ]);
    check('specials: unfound rows hide the name', [col(0)[0], col(1)[0], col(2)[0]], ['**1.** ???', '—', '—']);
    check('specials: a found row shows name, count and finder', [col(0)[1], col(1)[1], col(2)[1]?.startsWith('<@u1> <t:')], [`**2.** ${RARE_OPENERS[1]!.name}`, '**×2**', true]);
    check('specials: no line text is ever shown', RARE_PING_OPENERS.some((t) => JSON.stringify(page0).includes(t.replace('{user}', '').trim().slice(0, 20))), false);
    const nav0 = page0.components[0]!.components;
    check('pages: the server list opens on Set 1, Back to Set 0', nav0.map((b) => [b.label, b.custom_id, b.disabled ?? false]), [
        ['Back', `${rares.SPECIALS_PAGE_PREFIX}all:0`, false],
        ['Next', `${rares.SPECIALS_PAGE_PREFIX}all:2`, false],
    ]);
    const set0 = json(rares.specialsView(tally, 0, undefined, PRE));
    check('set 0: the reminders, in full, Back off', [set0.embeds[0]!.title, PING_OPENERS.every((o) => set0.embeds[0]!.description?.includes(o.replaceAll('{user}', '@trainer'))), set0.components[0]!.components[0]!.disabled, set0.components.length], ['Set 0: Reminders', true, true, 2]); // Back/Next, then Jump
    check('set 0: the same for a trainer, no toggle', json(rares.specialsView(tally, 0, { lockedSets: [], disabledSets: [], boosts: [], boostsOn: true }, PRE)).components[0]!.components.map((b) => b.label), ['Back', 'Next']);
    // Pages: Set 0, each set, and a "Set <n>.5" extras page right after a set with extras (owner, 2026-11-15).
    const extrasPages = SETS.filter((x) => RARE_OPENERS.some((o) => o.set === x.id && o.extra)).length;
    // Sets with a line open at PRE (Set 1.2 has none before the tent, so no page).
    const lastPage = SETS.filter((x) => x.openers.some((o) => isOpenAt(o, PRE))).length + extrasPages;
    const last = json(rares.specialsView(tally, lastPage, undefined, PRE));
    check('pages: the last page is the last open set\'s extras (Set 5.1 opens later), Next off', [last.embeds[0]!.description?.startsWith('**Set 3.5: The Mejiro Estate Extras**'), last.embeds[0]!.fields?.[0]?.value.split('\n')[0], last.components[0]!.components.at(-1)?.disabled, last.embeds[0]!.footer?.text.endsWith(`Page ${lastPage + 1} of ${lastPage + 1}`)], [true, '???', true, true]);
    check('pages: a set\'s page lists only its lines', json(rares.specialsView(tally, rares.pageOfSet('mejiro-estate', PRE), undefined, PRE)).embeds[0]!.description?.startsWith('**Set 3: The Mejiro Estate** (0 of 9)'), true);
    check('pages: a page out of range is clamped', [json(rares.specialsView(tally, 99, undefined, PRE)).embeds[0]!.description, json(rares.specialsView(tally, -5, undefined, PRE)).embeds[0]!.title], [last.embeds[0]!.description, 'Set 0: Reminders']);
    const { buildPanel, BUTTON_SPECIALS } = await import('../src/lib/timer/panel');
    const panelJson = JSON.stringify(buildPanel([], { runsToday: 0, topToday: null } as never));
    check('panel: has the Specials button', [panelJson.includes(BUTTON_SPECIALS), panelJson.includes('"label":"Specials"')], [true, true]);
    const noExtras = { lockedSets: [] as string[], disabledSets: [] as string[], boosts: [], boostsOn: true };
    const mineView = json(rares.specialsView(await rares.rareTally(RG, 'u2'), 1, noExtras, PRE));
    const mine = mineView.embeds[0]!;
    const mcol = (n: number) => mine.fields?.[n]?.value.split('\n') ?? [];
    check('specials: your own list counts only your finds (extras left out)', [mine.title, mcol(0)[1], mcol(1)[1], mcol(0)[4]], [`Your specials: 1 of ${RARE_OPENERS.filter((o) => !o.extra && isOpenAt(o, PRE)).length}`, `**2.** ${RARE_OPENERS[1]!.name}`, '**×1**', '**5.** ???']);
    check('specials: your own list shows when, not who', [mine.fields?.[2]?.name, mcol(2)[1]?.startsWith('<t:'), mine.footer?.text.startsWith('1 special ping for you')], ['First got', true, true]);
    check('pages: your page has Back, the set\'s toggle, Next', mineView.components[0]!.components.map((b) => [b.label, b.custom_id]), [
        ['Back', `${rares.SPECIALS_PAGE_PREFIX}mine:0`],
        [`${SETS[0]!.name}: On`, `${rares.SPECIALS_SET_PREFIX}${SETS[0]!.id}`],
        ['Next', `${rares.SPECIALS_PAGE_PREFIX}mine:2`],
    ]);
    check('pages: a set turned off says so', [json(rares.specialsView(await rares.rareTally(RG, 'u2'), 1, { ...noExtras, disabledSets: ['set1'] }, PRE)).components[0]!.components[1]!.label, json(rares.specialsView(await rares.rareTally(RG, 'u2'), 1, { ...noExtras, disabledSets: ['set1'] }, PRE)).embeds[0]!.description?.includes('Off:')], [`${SETS[0]!.name}: Off`, true]);
    // Reading an unlocked special in full. u2 found only special 2 (index 1); u3 found index 3.
    const menu = mineView.components[1]?.components[0];
    check('read menu: only your unlocked specials of this set', [menu?.custom_id, menu?.options?.map((o) => [o.label, o.value])], [rares.READ_MENU_ID, [[`2. ${RARE_OPENERS[1]!.name}`, RARE_OPENERS[1]!.id]]]);
    check('read menu: none when nothing is unlocked', json(rares.specialsView(await rares.rareTally(RG, 'nobody'), 1, noExtras, PRE)).components.length, 2); // Back/Next, Jump
    check('read menu: none on the server list', page0.components.length, 2); // Back/Next, Jump
    // Jump to a set (owner, 2026-12-08): every page by title, the current one marked, last row.
    const jump = page0.components.at(-1)!.components[0]! as unknown as { custom_id: string; options: { label: string; value: string; default?: boolean }[] };
    check('jump: a menu of every page, the current one marked', [jump.custom_id, jump.options[0]?.label, jump.options.find((o) => o.default)?.value, jump.options.length], [`${rares.SPECIALS_JUMP_PREFIX}all`, 'Set 0: Reminders', String(rares.SPECIALS_FIRST_PAGE), json(rares.specialsView(tally, 99, undefined, PRE)).embeds[0]!.footer!.text.match(/of (\d+)/)!.map(Number)[1]]);
    const read = await rares.readSpecial(RG, 'u2', RARE_OPENERS[1]!.id);
    check('read: an unlocked special shows in full, as you', [read?.name, read?.text === RARE_OPENERS[1]!.text.replace('{user}', '<@u2>')], [RARE_OPENERS[1]!.name, true]);
    check("read: someone else's special stays locked", await rares.readSpecial(RG, 'u2', RARE_OPENERS[3]!.id), null);
    check('read: a forged choice reveals nothing', [await rares.readSpecial(RG, 'u2', 'x'), await rares.readSpecial(RG, 'u2', '1')], [null, null]);
    // Sets: a set turned off never comes up.
    const openers = await import('../src/lib/timer/openers');
    const allIds = openers.RARE_OPENERS.map((o) => o.id);
    check('ids: every special has a unique id', new Set(allIds).size, allIds.length);
    // Machitan kept `set1.matikane` when she moved to Set 1.2 (finds are stored by id).
    check('ids: each id starts with its set', openers.RARE_OPENERS.every((o) => o.id === 'set1.matikane' || o.id.startsWith(o.guest ? 'guest.' : ({ 'online-sensations': 'os.', 'mejiro-estate': 'mejiro.' } as Record<string, string>)[o.set] ?? `${o.set}.`)), true);
    check('ids: prerequisites and locks name real specials', [...openers.SPECIAL_SETS.flatMap((x) => (x.requires ? [x.requires] : [])), ...openers.SPECIAL_LOCKS.map((l) => l.id)].every((id) => openers.specialById(id) !== undefined), true);
    // A reworded special keeps its finds: they follow the id, not the text.
    const IG = `test-ids-${Date.now()}`;
    await rares.recordRareOpener(IG, 'u1', RARE_OPENERS[2]!.text);
    await prisma.rareOpenerHit.updateMany({ where: { guildId: IG }, data: { opener: 'the old wording of this line' } });
    check('ids: a find survives rewording', [(await rares.rareTally(IG, 'u1'))[2]?.count, (await rares.readSpecial(IG, 'u1', RARE_OPENERS[2]!.id))?.name], [1, RARE_OPENERS[2]!.name]);
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: IG } });
    check('sets: every special belongs to a set', openers.RARE_OPENERS.every((o) => openers.SPECIAL_SETS.some((set) => set.id === o.set)), true);
    // Paused sets (The Mejiro Estate, owner 2026-11-10) give no new finds: never in the pool.
    // A special not open yet (Matikanefukukitaru, until the Fortune Tent opens) is in no pool either.
    // Guests are in the usual pool too (owner, 2026-11-19); other extras never.
    // A story set's chapters (Set 5.3) are never in a pool.
    const liveSpecials = RARE_OPENERS.filter((o) => !openers.PAUSED_SETS.includes(o.set) && !openers.STORY_SETS.includes(o.set) && (!o.extra || o.guest) && openers.isOpenAt(o)).length;
    const set1Open = openers.SPECIAL_SETS[0]!.openers.filter((o) => openers.isOpenAt(o)).length;
    check('sets: all on gives every special of the sets not paused (guests too; other extras never)', openers.rarePoolFor([]).length, liveSpecials);
    check('sets: a set off leaves its specials out', openers.rarePoolFor(['set1']).length, liveSpecials - set1Open);
    // The Mejiro Estate was paused 2026-11-10 and resumed 2026-11-15 (owner).
    check('paused: no set is paused', openers.PAUSED_SETS, []);
    check('resumed: the Estate\'s lines roll once it is unlocked', openers.rarePoolFor([], []).some((t) => RARE_OPENERS.some((o) => o.set === 'mejiro-estate' && o.text === t)), true);
    check('resumed: finding the Mejiro Family line announces the Estate', openers.setsUnlockedBy(openers.specialById('set1.mejiro')!.text, ['mejiro-estate']).map((x) => x.name), ['The Mejiro Estate']);
    check('paused: no boost draws on it', openers.boostPool('mejiro-estate', 'collab'), []);
    check('sets: with no special on, a rare roll gives a common line', PING_OPENERS.includes(openers.pickOpener(0.001, [])), true);

    // #OnlineSensations: locked behind Curren Chan, a collab boost, and {set_name}.
    const XG = `test-boosts-${Date.now()}`;
    const curren = RARE_OPENERS.find((o) => o.name === 'Curren Chan')!;
    const loves = RARE_OPENERS.find((o) => o.id === 'os.loves')!;
    check('sets: Curren Chan is the last of Set 1', [curren.set, openers.SPECIAL_SETS[0]!.openers.at(-1)?.name], ['set1', 'Curren Chan']);
    check('fill: every {user} and {set_name}', [openers.fillOpener(loves.text, 'u9').includes('{'), openers.fillOpener(loves.text, 'u9').split('<@u9>').length - 1, openers.fillOpener(loves.text, 'u9').includes('in #OnlineSensations.')], [false, 2, true]);
    check('locks: each gated set is locked until its special (Curren Chan, the Mejiro Family line)', await rares.lockedSetsFor(XG, 'u1'), ['online-sensations', 'mejiro-estate', 'after-dark-3']);
    // Set 1 and Set 1.2 (Fukukitaru, from TENT_OPENS) are the ungated sets.
    check('locks: a locked set is out of the pool', openers.rarePoolFor([], ['online-sensations', 'mejiro-estate']).length, RARE_OPENERS.filter((o) => (o.set === 'set1' || o.set === 'set1-2' || o.set === 'after-dark' || o.set === 'after-dark-2') && !o.extra && openers.isOpenAt(o)).length);
    await rares.recordRareOpener(XG, 'u1', curren.text);
    check('locks: open once Curren Chan is found (only that set)', [await rares.lockedSetsFor(XG, 'u1'), await rares.lockedSetsFor(XG, 'u2')], [['mejiro-estate', 'after-dark-3'], ['online-sensations', 'mejiro-estate', 'after-dark-3']]);
    const collabs = openers.boostPool('online-sensations', 'collab');
    check('boost: covers every #OnlineSensations line, Loves and #Celebrate included', [collabs.length, collabs.includes(loves.text), RARE_OPENERS.filter((o) => collabs.includes(o.text)).map((o) => o.name).includes('#Celebrate')], [openers.SPECIAL_SETS[1]!.openers.length, true, true]);
    check('boost: a plain special grants nothing', await rares.grantBoost(XG, 'u1', curren.text), false);
    check('boost: Loves grants 50 runs', [await rares.grantBoost(XG, 'u1', loves.text), await rares.activeBoosts(XG, 'u1')], [true, [{ setId: 'online-sensations', runsLeft: 50 }]]);
    await rares.spendBoosts(XG, 'u1');
    await rares.spendBoosts(XG, 'u1');
    check('boost: each ping spends one', (await rares.activeBoosts(XG, 'u1'))[0]?.runsLeft, 48);
    await rares.grantBoost(XG, 'u1', loves.text);
    check('boost: getting Loves again stacks the runs (48 + 50), not the chance', await rares.activeBoosts(XG, 'u1'), [{ setId: 'online-sensations', runsLeft: 98 }]);
    for (let k = 0; k < 98; k += 1) await rares.spendBoosts(XG, 'u1');
    check('boost: gone once every run is spent', await rares.activeBoosts(XG, 'u1'), []);
    await rares.grantBoost(XG, 'u1', loves.text);
    const { extraChances } = await import('../src/lib/timer/scheduler');
    const us0 = await import('../src/lib/timer/userSettings');
    const base = { dmPing: false, earlyRiser: true, boosts: true, disabledSets: [] as string[] };
    const fullPool = openers.rarePoolFor([]);
    // A time with no seasonal buff running, so the checks below see only boosts.
    const OFF_SEASON = new Date('2026-01-01T00:00:00Z');
    check('extras: boost plus early start', (await extraChances(XG, 'u1', base, [], true, fullPool, OFF_SEASON)).map((e) => [e.chance, e.pool.length]), [[0.04, openers.SPECIAL_SETS[1]!.openers.length], [0.01, fullPool.length], [0.01, openers.SPECIAL_SETS[1]!.openers.length]]);
    check('extras: the unlock bonus only once the set is unlocked', (await extraChances(XG, 'u1', base, ['online-sensations'], false, fullPool, OFF_SEASON)).length, 0);
    check('extras: early start without Early Riser too', (await extraChances(XG, 'u1', { ...base, earlyRiser: false }, [], true, fullPool, OFF_SEASON)).map((e) => e.chance), [0.04, 0.01, 0.01]);
    check('extras: none with Boosts off', await extraChances(XG, 'u1', { ...base, boosts: false }, [], true, fullPool, OFF_SEASON), []);
    // Tylina's personal boosts (owner, 2026-11-11, raised 2026-11-18): +4% "Ei, Ei, Mun!" and +4% "Fuku-chan's Forecast", from her usual pool, paused with Boosts off.
    const tylina = openers.PERSONAL_BOOSTS[0]!;
    const hers = await extraChances(XG, tylina.owner, base, ['online-sensations'], false, fullPool, OFF_SEASON);
    check('personal: Tylina gets +4% twice from her usual pool, "Ei, Ei, Mun!" and "Fuku-chan\'s Forecast"', hers.map((e) => [e.chance, e.pool.length, e.label?.split(':')[0]]), [[0.04, fullPool.length, 'Ei, Ei, Mun!'], [0.04, fullPool.length, "Fuku-chan's Forecast"]]);
    // Weekly tiers (owner, 2026-11-18): +5% places 1-2, +3% places 3-5, +1% places 6-10, from the latest awarded week, until the next.
    {
        const TG = `test-tiers-${Date.now()}`;
        await prisma.timerSettings.create({ data: { guildId: TG, lastAwardedWeek: '2026-11-09' } });
        await prisma.timerWeeklyAward.createMany({
            data: [
                { guildId: TG, week: '2026-11-02', place: 1, discordUserId: 'old-top', runs: 50 },
                { guildId: TG, week: '2026-11-09', place: 2, discordUserId: 'p2', runs: 40 },
                { guildId: TG, week: '2026-11-09', place: 3, discordUserId: 'p3', runs: 30 },
                { guildId: TG, week: '2026-11-09', place: 10, discordUserId: 'p10', runs: 5 },
            ],
        });
        const tierOf = async (id: string) => (await extraChances(TG, id, base, ['online-sensations'], false, fullPool, OFF_SEASON)).map((e) => [e.chance, e.label?.split(':')[0], e.pool.length]);
        check('tiers: place 2 Abusers +5%, place 3 Enjoyers +3%, place 10 Regulars +1%, from the usual pool', [await tierOf('p2'), await tierOf('p3'), await tierOf('p10')], [[[0.05, 'Abusers', fullPool.length]], [[0.03, 'Enjoyers', fullPool.length]], [[0.01, 'Regulars', fullPool.length]]]);
        check('tiers: only the latest awarded week counts; unplaced get none', [await tierOf('old-top'), await tierOf('nobody')], [[], []]);
        check('tiers: paused with Boosts off', await extraChances(TG, 'p2', { ...base, boosts: false }, [], false, fullPool, OFF_SEASON), []);
        const ty = await extraChances(TG, tylina.owner, base, ['online-sensations'], false, fullPool, OFF_SEASON);
        check('tiers: none in a guild with no awards (XG) for Tylina; 8% personal', [ty.reduce((s, e) => s + e.chance, 0)], [0.08]);
        await prisma.timerWeeklyAward.create({ data: { guildId: TG, week: '2026-11-09', place: 1, discordUserId: tylina.owner, runs: 60 } });
        const tyTop = await extraChances(TG, tylina.owner, base, ['online-sensations'], false, fullPool, OFF_SEASON);
        check('tiers: Tylina as an Abuser: 6% + 8% + 5% = 19% raw, under the soft caps', [Math.round((openers.RARE_OPENER_CHANCE + tyTop.reduce((s, e) => s + e.chance, 0)) * 1000) / 1000, openers.effectiveChance(openers.RARE_OPENER_CHANCE + tyTop.reduce((s, e) => s + e.chance, 0)) === openers.RARE_OPENER_CHANCE + tyTop.reduce((s, e) => s + e.chance, 0)], [0.19, true]);
        await prisma.timerWeeklyAward.deleteMany({ where: { guildId: TG } });
        await prisma.timerSettings.delete({ where: { guildId: TG } });
    }
    check('personal: nobody else gets it', (await extraChances(XG, 'someone-else', base, ['online-sensations'], false, fullPool, OFF_SEASON)).length, 0);
    // A trainer can hold several (owner, 2026-11-12): two at +1.5% each, each its own line.
    const leneya = await extraChances(XG, '340238209147600897', base, ['online-sensations'], false, fullPool, OFF_SEASON);
    check('personal: two boosts are two lines, +1.5% each', leneya.map((e) => [e.chance, e.label?.split(':')[0]]), [[0.015, 'Faster Than Light'], [0.015, "Principal's Pirouette"]]);
    check('personal: paused with her Boosts off', await extraChances(XG, tylina.owner, { ...base, boosts: false }, [], false, fullPool, OFF_SEASON), []);
    // A turned-off set's boosts are listed inactive (owner, 2026-11-20), with nothing to draw on.
    const offExtras = await extraChances(XG, 'u1', { ...base, disabledSets: ['online-sensations'] }, [], false, fullPool, OFF_SEASON);
    check('extras: a set turned off gives nothing (its boosts inactive, empty pools)', [offExtras.filter((e) => !e.inactive).length, offExtras.every((e) => e.inactive && e.pool.length === 0)], [0, true]);
    // The chances add: 4% boost + 1% early + 1% unlock bonus + the base 6% = 12%, the base intact.
    const extras = await extraChances(XG, 'u1', base, [], true, fullPool, OFF_SEASON);
    const counts = new Map<string, number>();
    const STEPS = 20000;
    for (let k = 0; k < STEPS; k += 1) {
        const o = await rares.chooseOpener(XG, 'someone', k / STEPS, fullPool, extras);
        counts.set(o, (counts.get(o) ?? 0) + 1);
    }
    const specialCount = [...counts].filter(([o]) => rares.isRareOpener(o)).reduce((n, [, c]) => n + c, 0);
    const collabCount = [...counts].filter(([o]) => collabs.includes(o)).reduce((n, [, c]) => n + c, 0);
    const commonCounts = PING_OPENERS.map((o) => counts.get(o) ?? 0);
    check('odds: special chance is 4% + 1% + 1% + 6% = 12%', Math.abs(specialCount - stepsOf(STEPS, 0.04 + 0.01 + 0.01 + P)) <= 1, true);
    // Collab lines: all of the 4% boost, plus their share of the 1% and 6%
    // (spread over every special; no lock since 2026-11-22).
    const shareOf = (n: number, of: number) => Math.round((STEPS * n * collabs.length) / of);
    check('odds: the collab lines get the whole boost', Math.abs(collabCount - (stepsOf(STEPS, 0.04) + shareOf(0.01, fullPool.length) + shareOf(P, fullPool.length) + shareOf(0.01, openers.SPECIAL_SETS[1]!.openers.length))) <= 3, true);
    // The sweep is discrete, so step boundaries can shift a count by one either way.
    const commonEach = (STEPS - stepsOf(STEPS, 0.04 + 0.01 + 0.01 + P)) / PING_OPENERS.length;
    check('odds: common lines stay even', commonCounts.every((c) => Math.abs(c - commonEach) <= 1), true);
    const lockedPage = json(await rares.mySpecialsView(XG, 'u2', rares.pageOfSet('online-sensations', PRE), PRE));
    check('pages: a locked set hides its rows, toggle greyed out', [lockedPage.embeds[0]!.description, lockedPage.embeds[0]!.fields ?? [], lockedPage.components[0]!.components[1]?.label, lockedPage.components[0]!.components[1]?.disabled], [
        `**Set 2: #OnlineSensations** (0 of ${openers.SPECIAL_SETS[1]!.openers.length})\nLocked: find **Curren Chan** to open it.`,
        [],
        '#OnlineSensations: Locked',
        true,
    ]);
    await us0.toggleSetting(XG, 'u1', 'boosts');
    const boostPage = json(await rares.mySpecialsView(XG, 'u1', 1, PRE));
    check('specials: your boost is in the footer', boostPage.embeds[0]!.footer?.text.split('\n')[1], 'Boost: +4% #OnlineSensations for 50 more runs (paused: Boosts are off).');
    await prisma.timerUserSettings.deleteMany({ where: { guildId: XG } });
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: XG } });
    await prisma.timerSpecialBoost.deleteMany({ where: { guildId: XG } });

    // Early start: within 3 minutes of the last ping, 4 for early risers.
    const svc = await import('../src/lib/timer/service');
    const EG = `test-early-${Date.now()}`;
    const ago = (s: number) => new Date(Date.now() - s * 1000);
    await prisma.trainingRun.create({ data: { guildId: EG, discordUserId: 'e1', startedAt: ago(3060), completedAt: ago(60) } });
    await prisma.trainingRun.create({ data: { guildId: EG, discordUserId: 'e2', startedAt: ago(3270), completedAt: ago(270) } });
    await prisma.trainingRun.create({ data: { guildId: EG, discordUserId: 'e6', startedAt: ago(3210), completedAt: ago(210) } });
    await prisma.trainingRun.create({ data: { guildId: EG, discordUserId: 'e3', startedAt: ago(3600), completedAt: ago(600), deliveryLagS: 540 } });
    await prisma.trainingRun.create({ data: { guildId: EG, discordUserId: 'e4', startedAt: ago(3150), completedAt: ago(150) } });
    await prisma.trainingRun.create({ data: { guildId: EG, discordUserId: 'e5', startedAt: ago(3210), completedAt: ago(210) } });
    check('early: within the window', await svc.inEarlyWindow(EG, 'e1', new Date()), true);
    check('early: 3.5 minutes is in the 4, not the 3', [await svc.inEarlyWindow(EG, 'e6', new Date(), 4), await svc.inEarlyWindow(EG, 'e6', new Date(), 3)], [true, false]);
    check('early: counted from a late ping, not the scheduled end', await svc.inEarlyWindow(EG, 'e3', new Date()), true);
    check('early: no last run, no window', await svc.inEarlyWindow(EG, 'nobody', new Date()), false);
    const s1 = await svc.startTimer(EG, 'c', null, 'e1', 49, true);
    const s2 = await svc.startTimer(EG, 'c', null, 'e2', 49, true);
    const s6 = await svc.startTimer(EG, 'c', null, 'e6', 49, true);
    const s4 = await svc.startTimer(EG, 'c', null, 'e4', 50, false);
    const s5 = await svc.startTimer(EG, 'c', null, 'e5', 50, false);
    // e6 and e5 both pinged 3.5 minutes ago: in time as an early riser, late otherwise.
    check('early: 4 minutes for early risers, 3 for everyone else', [s1.timer.earlyStart, s6.timer.earlyStart, s2.timer.earlyStart, s4.timer.earlyStart, s5.timer.earlyStart], [true, true, false, true, false]);
    check('early: a reset keeps the mark', (await svc.startTimer(EG, 'c', null, 'e1', 49, true)).timer.earlyStart, true);
    await prisma.trainingTimer.deleteMany({ where: { guildId: EG } });
    await prisma.trainingRun.deleteMany({ where: { guildId: EG } });

    // Seasonal buffs: a flat slice on one special, for a time window. None run now;
    // a sample one checks the mechanism.
    const week = openers.SEASONAL_BUFFS[0]!;
    check('season: Curren Chan week, +1% Curren Chan, extended to the reset of Nov 22 (owner)', [week.specialId, week.chance, week.until.toISOString(), week.label], ['set1.curren', 0.01, '2026-11-22T15:00:00.000Z', 'Curren Chan: meet her in the lobby!']);
    // No bonus is permanent (owner, 2026-11-15): the #OnlineSensations unlock bonus ends at the reset of Nov 22.
    const osBefore = await extraChances(XG, 'os-end', { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [] }, [], false, fullPool, new Date('2026-11-20T00:00:00Z'));
    const osAfter = await extraChances(XG, 'os-end', { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [] }, [], false, fullPool, new Date('2026-11-22T15:00:00Z'));
    const osLabel = (xs: { label?: string }[]) => xs.find((e) => e.label?.startsWith('#OnlineSensations: Curren'))?.label;
    check('unlock bonus: +1% #OnlineSensations until the reset of Nov 22, then gone', [osLabel(osBefore)?.endsWith(`Ends <t:${Date.UTC(2026, 10, 22, 15) / 1000}:R>.`), osLabel(osAfter)], [true, undefined]);
    // Mejiro week (owner, 2026-11-15): reset to reset; +2% the invitation until the Estate opens, then +2% its lines.
    const [, invite, estateWeek] = openers.SEASONAL_BUFFS;
    check('season: Mejiro week, reset to reset, +2% each', [invite?.specialId, estateWeek?.setId, invite?.chance, estateWeek?.chance, invite?.from.toISOString(), estateWeek?.until.toISOString()], ['set1.mejiro', 'mejiro-estate', 0.02, 0.02, '2026-11-15T15:00:00.000Z', '2026-11-22T15:00:00.000Z']);
    const MW = new Date('2026-11-17T00:00:00Z');
    const mwBase = { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [] as string[] };
    const mwLocked = await extraChances(XG, 'mw-new', mwBase, ['online-sensations', 'mejiro-estate'], false, fullPool, MW);
    const mwOpen = await extraChances(XG, 'mw-open', mwBase, ['online-sensations'], false, fullPool, MW);
    check('season: before the Estate opens, +2% on the invitation; after, +2% on its 9 lines', [mwLocked.filter((e) => e.label?.startsWith('Mejiro week')).map((e) => [e.chance, e.pool.length]), mwOpen.filter((e) => e.label?.startsWith('Mejiro week')).map((e) => [e.chance, e.pool.length])], [[[0.02, 1]], [[0.02, 9]]]);
    // Her line waits on Grandmother for a trainer who has not met her (`trainerPool` redirects it).
    check('season: Mejiro week also gives Ramonu her own +2% once the Estate is open', [mwLocked.some((e) => e.label?.startsWith('Mejiro Ramonu')), mwOpen.filter((e) => e.label?.startsWith('Mejiro Ramonu: You stayed when it mattered')).map((e) => [e.chance, e.pool.length, e.pool[0] === openers.specialById('mejiro.grandmother')!.text])], [false, [[0.02, 1, true]]]);
    check('season: the Estate label', openers.SEASONAL_BUFFS[2]?.label, 'Mejiro week: Come meet the Mejiros at the Estate!');
    // Ramonu's +2% runs until the server's first Ramonu's Second Love, its end never shown (owner, 2026-11-15).
    const ramonuBuff = mwOpen.find((e) => e.label?.startsWith('Mejiro Ramonu'));
    check('season: Ramonu\'s buff shows no end', ramonuBuff?.label?.includes('Ends'), false);
    const rewardsSL = await import('../src/lib/timer/rewards');
    await rewardsSL.grantSecondLove(null, XG, 'first-lover');
    const mwAfterLove = await extraChances(XG, 'mw-open', mwBase, ['online-sensations'], false, fullPool, MW);
    check('season: the server\'s first Second Love ends Ramonu\'s buff; Mejiro week goes on', [mwAfterLove.some((e) => e.label?.startsWith('Mejiro Ramonu')), mwAfterLove.some((e) => e.label?.startsWith('Mejiro week: Come meet'))], [false, true]);
    check('season: the first is recorded once', (await prisma.timerSecondLove.findUnique({ where: { guildId: XG } }))?.firstUserId, 'first-lover');
    await rewardsSL.grantSecondLove(null, XG, 'second-lover');
    check('season: later winners do not replace the first', (await prisma.timerSecondLove.findUnique({ where: { guildId: XG } }))?.firstUserId, 'first-lover');
    const buff = { label: 'Sample week', specialId: 'set1.curren', chance: 0.01, from: new Date('2026-12-01T00:00:00Z'), until: new Date('2026-12-08T00:00:00Z') };
    const inSeason = new Date(buff.from.getTime() + 60_000);
    const currenText = RARE_OPENERS.find((o) => o.id === buff.specialId)!.text;
    const SN = `test-season-${Date.now()}`;
    const plain = { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [] as string[] };
    const LOCKED = ['online-sensations'];
    const seasonal = await extraChances(SN, 's1', plain, LOCKED, false, openers.rarePoolFor([]), inSeason, [buff]);
    check('season: in its window, an extra slice that only draws its special', seasonal.map((e) => [e.chance, e.pool]), [[0.01, [currenText]]]);
    check('season: not before or after the window', [(await extraChances(SN, 's1', plain, LOCKED, false, [], new Date(buff.from.getTime() - 1), [buff])).length, (await extraChances(SN, 's1', plain, LOCKED, false, [], buff.until, [buff])).length], [0, 0]);
    // (This sample week is in December, after the #OnlineSensations unlock bonus ended on Nov 22.)
    check('season: a prerequisite buff stops once its set is unlocked (and by December the unlock bonus is over)', (await extraChances(SN, 's1', plain, [], false, openers.rarePoolFor([]), inSeason, [buff])).map((e) => [e.chance, e.pool.length]), []);
    check('season: not with its set off, or Boosts off', [(await extraChances(SN, 's1', { ...plain, disabledSets: ['set1'] }, LOCKED, false, [], inSeason, [buff])).filter((e) => !e.inactive && e.pool.length > 0).length, (await extraChances(SN, 's1', { ...plain, boosts: false }, LOCKED, false, [], inSeason, [buff])).length], [0, 0]);

    // The Boosts view: base, each boost, and the next ping's total.
    const { boostsView, BOOSTS_TOGGLE_ID } = await import('../src/lib/timer/boosts');
    await rares.grantBoost(SN, 's1', loves.text);
    await rares.recordRareOpener(SN, 's1', curren.text);
    const bv = (await boostsView(SN, 's1', inSeason)).embeds[0]!.toJSON().description ?? '';
    check('boosts view: base and Loves; the unlock bonus is over by December, total 10%', [bv.includes('**Base:** 6%'), bv.includes('**+4%** #OnlineSensations collab lines, 50 runs left.'), bv.includes('**+1%** #OnlineSensations: Curren ~~drags~~ invites you for her #SpecialCollabs!'), bv.includes('Curren Chan week'), bv.includes('**Your next ping: 10% chance of a special.**')], [true, true, false, false, true]);
    await us0.toggleSetting(SN, 's1', 'boosts');
    const off = await boostsView(SN, 's1', inSeason);
    const offText = off.embeds[0]!.toJSON().description ?? '';
    check('boosts view: off pauses them, total is the base', [offText.includes('(paused)'), offText.includes('**Your next ping: 6% chance of a special.**'), (off.components[0]!.toJSON().components[0] as { custom_id: string; label: string }).custom_id, (off.components[0]!.toJSON().components[0] as { label: string }).label], [true, true, BOOSTS_TOGGLE_ID, 'Boosts: Off']);
    const quiet = (await boostsView(SN, 'nobody', OFF_SEASON)).embeds[0]!.toJSON().description ?? '';
    check('boosts view: nothing running, with the early-start tip', [quiet.includes('No boosts right now.'), quiet.includes('-# Early Start: start your next run quickly for +1% overall!'), quiet.includes('**Your next ping: 6% chance')], [true, true, true]);
    // Everything off (owner, 2026-11-19): the view says so, personal boosts stay listed at 0%, no early-start tip.
    {
        const ty = '457773317739380738';
        // Unlock #OnlineSensations and hold its Loves boost, then turn only that set off: the boost is inactive.
        await rares.recordRareOpener(SN, ty, curren.text);
        await rares.grantBoost(SN, ty, loves.text);
        await us0.toggleSetting(SN, ty, 'set:online-sensations');
        const oneOff = (await boostsView(SN, ty, OFF_SEASON)).embeds[0]!.toJSON().description ?? '';
        check('boosts view: a turned-off set\'s boost says inactive; her personal boosts stay live', [oneOff.includes('**+4%** #OnlineSensations collab lines, 50 runs left. (inactive)'), oneOff.includes('**+4%** Ei, Ei, Mun!: Machitan cheers on her Leading Mambologist!\n'), oneOff.includes('All sets have been disabled')], [true, true, false]);
        for (const id of ['set1', 'set1-2', 'mejiro-estate', 'after-dark']) await us0.toggleSetting(SN, ty, `set:${id}`);
        const allOff = (await boostsView(SN, ty, OFF_SEASON)).embeds[0]!.toJSON().description ?? '';
        check('boosts view: all sets off says so, lists her personal boosts as inactive, total 0%', [allOff.startsWith('**All sets have been disabled. Enable one to find specials!**'), allOff.includes('**+4%** Ei, Ei, Mun!: Machitan cheers on her Leading Mambologist! (inactive)'), allOff.includes('Early Start: start your next run'), allOff.includes('**Your next ping: 0% chance of a special.**')], [true, true, false, true]);
    }
    const inWeek = new Date(week.from.getTime() + 60_000);
    const before = (await boostsView(SN, 'not-unlocked', inWeek)).embeds[0]!.toJSON().description ?? '';
    check('boosts view: Curren Chan week before unlocking, total 7%', [before.includes(`**+1%** Curren Chan: meet her in the lobby! Ends <t:${Math.floor(week.until.getTime() / 1000)}:R>.`), before.includes('**Your next ping: 7% chance')], [true, true]);
    check('names: #OnlineSensations specials are hashtags', openers.SPECIAL_SETS[1]!.openers.every((o) => /^#[A-Za-z]+$/.test(o.name)), true);
    const { BUTTON_BOOSTS } = await import('../src/lib/timer/panel');
    check('panel: has the Boosts button', JSON.stringify(buildPanel([], { runsToday: 0, topToday: null } as never)).includes(BUTTON_BOOSTS), true);
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: SN } });
    await prisma.timerSpecialBoost.deleteMany({ where: { guildId: SN } });
    await prisma.timerUserSettings.deleteMany({ where: { guildId: SN } });

    // Specials leaderboard: sets completed, then specials found, then pings.
    const LB = `test-sboard-${Date.now()}`;
    const set1 = openers.SPECIAL_SETS[0]!.openers.map((o) => o.text);
    const all = RARE_OPENERS.map((o) => o.text);
    const at = (k: number) => new Date(Date.UTC(2026, 10, 1, 0, k));
    const seedHits = async (user: string, texts: string[], from: number) => {
        for (const [k, t] of texts.entries()) await prisma.rareOpenerHit.create({ data: { guildId: LB, discordUserId: user, opener: t, specialId: openers.specialIdOf(t)!, at: at(from + k) } });
    };
    // Set 1.1's 12 lines and both Matikanes (Set 1.2, owner 2026-11-22): 14 found, one set complete (Set 1.2 does not count yet).
    await seedHits('lb-set', [...set1, openers.specialById('set1.matikane')!.text, openers.specialById('set1-2.fukukitaru')!.text], 0);
    await seedHits('lb-wide', all.slice(1, 21), 100); // 20 found, no set complete
    await seedHits('lb-wide-more', [...all.slice(1, 21), all[1]!], 200); // 20 found, one repeat
    await seedHits('lb-wide-late', all.slice(1, 21), 300); // ties lb-wide, but later
    const sb = await rares.specialsBoard(LB, 15, POST);
    // Points: 15 a new special, 3 a repeat, 100 a full set.
    check('specials board: points (15 new, 3 repeat, 100 a set)', rares.SPECIAL_POINTS, { found: 15, repeat: 3, set: 100 });
    check('specials board: ranked by points, a tie to who got there first', sb.rows.map((r) => [r.discordUserId, r.points, r.setsComplete, r.found, r.pings]), [
        ['lb-set', 310, 1, 14, 14],
        ['lb-wide-more', 303, 0, 20, 21],
        ['lb-wide', 300, 0, 20, 20],
        ['lb-wide-late', 300, 0, 20, 20],
    ]);
    check('specials board: limit caps the rows, not the totals', [(await rares.specialsBoard(LB, 3, POST)).rows.length, (await rares.specialsBoard(LB, 3, POST)).trainers], [3, 4]);
    check('specials board: totals', [sb.totalPings, sb.trainers, sb.specialCount, sb.setCount], [14 + 20 + 21 + 20, 4, RARE_OPENERS.filter((o) => !o.extra && isOpenAt(o, POST)).length + 13, openers.SPECIAL_SETS.filter((x) => openers.countsAsSet(x, POST)).length + 1]); // + Set 4's 13 fortunes; Set 1.2 not counted yet
    const { renderSpecialsLeaderboard } = await import('../src/lib/image/renderSpecialsLeaderboard');
    const png = await renderSpecialsLeaderboard(sb, new Map([['lb-set', 'Tylina']]));
    check('specials board: renders a PNG', [png.subarray(1, 4).toString(), png.length > 1000], ['PNG', true]);
    check('specials board: empty renders too', (await renderSpecialsLeaderboard(await rares.specialsBoard('nobody-here'), new Map())).subarray(1, 4).toString(), 'PNG');
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: LB } });

    // Unlocking a set: the first time the prerequisite comes up, the ping says so.
    const currenLine = RARE_OPENERS.find((o) => o.id === 'set1.curren')!.text;
    check('unlock: Curren Chan opens #OnlineSensations while it is locked, not after', [openers.setsUnlockedBy(currenLine, ['online-sensations']).map((x) => x.name), openers.setsUnlockedBy(currenLine, []).length, openers.setsUnlockedBy(PING_OPENERS[0]!, ['online-sensations']).length], [['#OnlineSensations'], 0, 0]);
    const plainRun = { milestone: null, newLongestStreak: false, currentStreakDays: 1, firstOfDay: false, totalRuns: 3 } as never;
    check('unlock: the ping says Congrats right under the line', buildPingContent('u1', plainRun, 0, null, Math.random, currenLine, ['#OnlineSensations']).split('\n')[1], '**Congrats!** #OnlineSensations unlocked!');

    // Soft caps: full to raw 20%, half to raw 30% (25%), a quarter beyond, 30% at most.
    const eff = (t: number) => Math.round(openers.effectiveChance(t) * 10000) / 10000;
    check('caps: full, then half, then a quarter, then the 30% hard cap', [0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.7].map(eff), [0.1, 0.2, 0.225, 0.25, 0.275, 0.3, 0.3]);
    // A big pile of boosts: base 6% + 30% raw extras = raw 36%, so 26.5% effective
    // (25% + 6% / 4); the base slice stays 6% and the extras shrink to 20.5%.
    const CG = `test-caps-${Date.now()}`;
    const bigExtras = [{ chance: 0.3, pool: openers.boostPool('online-sensations', 'collab') }];
    const capCounts = new Map<string, number>();
    for (let k = 0; k < 20000; k += 1) {
        const o = await rares.chooseOpener(CG, 'someone', k / 20000, fullPool, bigExtras);
        capCounts.set(o, (capCounts.get(o) ?? 0) + 1);
    }
    const capSpecials = [...capCounts].filter(([o]) => rares.isRareOpener(o)).reduce((n, [, c]) => n + c, 0);
    check('caps: raw 36% plays as 26.5% (base whole, boosts shrunk)', Math.abs(capSpecials - stepsOf(20000, 0.265)) <= 2, true);

    // The Mejiro Estate: Set 1's Mejiro Family line opens it; Grandmother first (8x), then the seven, then the photograph.
    const mejiro = openers.SPECIAL_SETS.find((x) => x.id === 'mejiro-estate')!;
    const grandma = mejiro.openers.find((o) => o.id === 'mejiro.grandmother')!;
    const seven = mejiro.openers.filter((o) => !o.extra && o.after?.length === 1).map((o) => o.id);
    const photo = mejiro.openers.find((o) => o.id === 'mejiro.photo')!;
    check('mejiro: 9 lines and 1 extra, opened by the Mejiro Family line; 7 wait on Grandmother; the photo on all 8', [mejiro.openers.filter((o) => !o.extra).length, mejiro.openers.filter((o) => o.extra && !o.guest).map((o) => o.id), mejiro.requires, seven.length, photo.after?.length], [9, ['mejiro.rehearsal'], 'set1.mejiro', 7, 8]);
    // The Family Photograph names the trainer three times, by the owner's design (the finale); every other line once.
    check('mejiro: one {user} each, guests included; the photograph three', [mejiro.openers.filter((o) => o.id !== 'mejiro.photo').every((o) => o.text.split('{user}').length === 2), photo.text.split('{user}').length - 1], [true, 3]);
    check('photo: the art, credited, under the finale', [photo.media, photo.credit, openers.specialMediaPath(photo.text) ? (await import('fs')).existsSync(openers.specialMediaPath(photo.text)!) : false, photo.text.endsWith('Welcome to the Mejiro Family, {user}.')], ['mejiro-family-photograph.jpg', 'Art: <https://x.com/mokumoku_warabi/status/1783425000428757341>', true, true]);
    // No hashtags, except Palmer's one: #SweetieSecrecies is Palmer imitating Helios, on purpose.
    check('mejiro: no hashtags, but Palmer\'s one Helios imitation', [mejiro.openers.filter((o) => o.id !== 'mejiro.palmer' && !o.guest).every((o) => !/#\w/.test(o.text)), mejiro.openers.find((o) => o.id === 'mejiro.palmer')!.text.match(/#\w+/g)], [true, ['#SweetieSecrecies']]);
    const sevenTexts = seven.map((id) => openers.specialById(id)!.text);
    check('stages: before Grandmother, the seven and the photo are closed', openers.closedSpecials(new Set()).filter((t) => [...sevenTexts, photo.text].includes(t)).length, 8);
    check('stages: after Grandmother, only the photo waits', openers.closedSpecials(new Set([grandma.id])).filter((t) => [...sevenTexts, photo.text].includes(t)), [photo.text]);
    check('stages: the photo opens once all eight are found', openers.closedSpecials(new Set([grandma.id, ...seven])).includes(photo.text), false);
    const FG = `test-stages-${Date.now()}`;
    // The set is paused, so its pool is built directly: the staging must still work when it resumes.
    const mejiroPool = mejiro.openers.filter((o) => !o.extra).map((o) => o.text);
    const poolBefore = await rares.trainerPool(FG, 'f1', mejiroPool);
    check('redirect: before her welcome, every Mejiro roll is Grandmother (9 of 9)', [poolBefore.length, poolBefore.every((t) => t === grandma.text)], [9, true]);
    await rares.recordRareOpener(FG, 'f1', grandma.text);
    const poolAfter = await rares.trainerPool(FG, 'f1', mejiroPool);
    check('redirect: once found she counts once, the seven open, and a photo roll gives an unmet member', [poolAfter.filter((t) => t === grandma.text).length, poolAfter.length, poolAfter.includes(photo.text), poolAfter.filter((t) => t === sevenTexts[0]).length], [1, 9, false, 2]);
    for (const t of sevenTexts.slice(0, 6)) await rares.recordRareOpener(FG, 'f1', t);
    const poolSeven = await rares.trainerPool(FG, 'f1', mejiroPool);
    check('photo claim: with one of the eight missing, no claim (photo rolls give the missing one)', [poolSeven.includes(photo.text), poolSeven.filter((t) => t === sevenTexts[6]).length, poolSeven.filter((t) => t === grandma.text).length], [false, 2, 1]);
    await rares.recordRareOpener(FG, 'f1', sevenTexts[6]!);
    const poolEight = await rares.trainerPool(FG, 'f1', mejiroPool);
    check('photo claim: with all eight found, every Estate line is the photo (9 of 9)', [poolEight.length, poolEight.every((t) => t === photo.text)], [9, true]);
    const ramonuOnly = await rares.trainerPool(FG, 'f1', [openers.specialById('mejiro.ramonu')!.text]);
    const extrasStay = await rares.trainerPool(FG, 'f1', [openers.specialById('mejiro.rehearsal')!.text, PING_OPENERS[0]!, openers.specialById('set1.mejiro')!.text]);
    check('photo claim: a single-line buff (Ramonu) gives the photo; extras, commons and other sets do not', [JSON.stringify(ramonuOnly) === JSON.stringify([photo.text]), JSON.stringify(extrasStay) === JSON.stringify([openers.specialById('mejiro.rehearsal')!.text, PING_OPENERS[0]!, openers.specialById('set1.mejiro')!.text])], [true, true]);
    await prisma.timerUserSettings.upsert({ where: { guildId_discordUserId: { guildId: FG, discordUserId: 'f1' } }, create: { guildId: FG, discordUserId: 'f1', guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 3 }, update: { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 3 } });
    const poolHeld = await rares.trainerPool(FG, 'f1', mejiroPool);
    check('photo claim: a held Ramonu stays out (8 photos, not 9)', [poolHeld.length, poolHeld.every((t) => t === photo.text), (await rares.trainerPool(FG, 'f1', [openers.specialById('mejiro.ramonu')!.text])).length], [8, true, 0]);
    await prisma.timerUserSettings.deleteMany({ where: { guildId: FG } });
    const mPage = json(rares.specialsView(await rares.rareTally(FG), 3, undefined, PRE));
    check('stages: the page never shows the lock, just ???', mPage.embeds[0]!.fields?.[0]?.value.split('\n')[8], '**9.** ???');
    await rares.recordRareOpener(FG, 'f1', photo.text);
    const poolDone = await rares.trainerPool(FG, 'f1', mejiroPool);
    check('photo claim: once the photo is found, the pool is back to normal', [poolDone.length, new Set(poolDone).size, poolDone.filter((t) => t === photo.text).length], [9, 9, 1]);
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: FG } });

    // Outcomes: Ramonu rolls one each time; her Remedial Rehearsal is an extra with a losing streak.
    // The set is paused, so pools are built directly, as the staging checks above do.
    const ramonu = openers.specialById('mejiro.ramonu')!;
    const rehearsal = openers.specialById('mejiro.rehearsal')!;
    check('outcomes: Ramonu rolls 75% lesson, 25% footwork', [0, 0.5, 0.7499, 0.75, 0.9999].map((r) => openers.rollOutcome(ramonu, r)?.outcome), ['lesson', 'lesson', 'lesson', 'footwork', 'footwork']);
    check('outcomes: a special without outcomes rolls nothing', openers.rollOutcome(grandma, 0.3), null);
    const lesson = openers.rollOutcome(ramonu, 0.1)!;
    const footwork = openers.rollOutcome(ramonu, 0.9)!;
    check('outcomes: Ramonu\'s lesson schedules the Rehearsal within 25 runs, with no boost', [lesson.schedule, lesson.boost, lesson.footer.startsWith('-# Ramonu is still not quite satisfied'), lesson.footer.endsWith('She will summon you for a lesson sometime in the next 25 runs.')], [{ special: 'mejiro.rehearsal', within: 25 }, undefined, true, true]);
    check('outcomes: Ramonu\'s footwork is +5% any Mejiro line for 50 runs', [footwork.boost?.special, footwork.boost?.set, footwork.boost?.chance, footwork.boost?.runs, footwork.boost?.endsOnHit ?? false, footwork.footer.endsWith('gain a 5% chance of meeting another Mejiro.')], [undefined, 'mejiro-estate', 0.05, 50, false, true]);
    check('outcomes: the odds are never in a footer', [...(ramonu.outcomes ?? []), ...(rehearsal.outcomes ?? [])].some((o) => /75%|25%|50%/.test(o.footer ?? '')), false);
    check('rehearsal: an extra, out of the base pool and every set-wide pool', [rehearsal.extra, openers.rarePoolFor([], []).includes(rehearsal.text), openers.setLinesPool('mejiro-estate').length, openers.setLinesPool('mejiro-estate').includes(rehearsal.text), RARE_OPENERS.filter((o) => o.set === 'mejiro-estate' && !o.extra).length], [true, false, 9, false, 9]);
    check('rehearsal: unlocked by Ramonu, one {user}, its own text', [rehearsal.after, rehearsal.text.split('{user}').length - 1, rehearsal.name], [['mejiro.ramonu'], 1, "Ramonu's Remedial Rehearsal"]);
    check('rehearsal: a boost on it would draw just its line', openers.outcomeBoostPool({ set: 'mejiro-estate', special: 'mejiro.rehearsal' }), [rehearsal.text]);
    check('rehearsal: 50% win, 50% lose', [0, 0.4999, 0.5, 0.9999].map((r) => openers.rollOutcome(rehearsal, r)?.outcome), ['win', 'win', 'lose', 'lose']);
    const win = openers.rollOutcome(rehearsal, 0.2)!;
    check('rehearsal: a win is +3% any Mejiro line for 25 runs and resets the streak', [win.win, win.lose, win.boost?.chance, win.boost?.runs, win.boost?.special, win.footer.startsWith('-# Your practice paid off.'), win.footer.endsWith('gain a 3% chance of meeting another Mejiro.')], [true, false, 0.03, 25, undefined, true, true]);
    check('rehearsal: a loss spreads evenly over the three mishaps', [0.5, 0.7, 0.9].map((r) => openers.rollOutcome(rehearsal, r)?.mishap), ['tail', 'dress', 'feet']);
    check('rehearsal: a loss never repeats a mishap of the streak', [openers.rollOutcome(rehearsal, 0.5, ['tail'])?.mishap, openers.rollOutcome(rehearsal, 0.9, ['tail'])?.mishap, openers.rollOutcome(rehearsal, 0.5, ['dress', 'tail'])?.mishap, openers.rollOutcome(rehearsal, 0.99, ['feet', 'dress'])?.mishap], ['dress', 'feet', 'feet', 'tail']);
    const mishapFooter = openers.rollOutcome(rehearsal, 0.5)!.footer;
    check('rehearsal: the tail footer, word for word', mishapFooter, '-# You tried. Admittedly. You still stepped on her tail, and she was *displeased*. She has cleared your schedule: your next run ends in another lesson.');
    check('rehearsal: three losses in a row are a forced success, whatever the roll', [openers.rollOutcome(rehearsal, 0.1, ['tail', 'dress', 'feet'])?.forced, openers.rollOutcome(rehearsal, 0.9, ['feet', 'tail', 'dress'])?.outcome, openers.rollOutcome(rehearsal, 0.9, ['feet', 'tail'])?.forced], [true, 'forced', false]);

    // The Boosts storage and mechanics, through the database.
    const OG = `test-outcomes-${Date.now()}`;
    const T = 'o1';
    const ping = async (opener: string, r: number, pick = 0.4) => {
        // As the scheduler does after a ping: spend, count the guarantee down, record, end one-time boosts, apply the outcome.
        const state = await rares.outcomeState(OG, T);
        const special = openers.specialByText(opener);
        const rolled = special ? openers.rollOutcome(special, r, state.losingStreak) : null;
        await rares.spendBoosts(OG, T);
        await rares.tickGuarantee(OG, T, opener);
        if (openers.specialIdOf(opener)) {
            await rares.recordRareOpener(OG, T, opener);
            await rares.endBoostsHitBy(OG, T, opener);
            await rares.applyOutcome(OG, T, opener, rolled, () => pick);
        }
        return rolled;
    };
    const stateOf = () => rares.outcomeState(OG, T);
    for (const id of ['mejiro.grandmother', 'mejiro.mcqueen']) await rares.recordRareOpener(OG, T, openers.specialById(id)!.text);
    // Ramonu's lesson (owner, 2026-11-15): the Rehearsal on a run picked at random from the next 25; no boost, no stacking.
    await ping(ramonu.text, 0.1, 0.4);
    check('ramonu: the lesson schedules the Rehearsal 11 runs out (pick 0.4), with no boost', [await stateOf(), await rares.activeBoosts(OG, T)], [{ guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 11, losingStreak: [] }, []]);
    check('ramonu: the pick covers runs 1 to 25', [0, 0.04, 0.5, 0.9999].map((x) => 1 + Math.min(24, Math.floor(x * 25))), [1, 2, 13, 25]);
    check('schedule: not due yet, so no guarantee', rares.guaranteedOpener(await stateOf(), []), undefined);
    // No Ramonu until her Rehearsal is passed (owner, 2026-11-15): out of every pool while it is owed.
    const mejiroLines = RARE_OPENERS.filter((o) => o.set === 'mejiro-estate' && !o.extra).map((o) => o.text);
    const hasRamonu = async () => (await rares.trainerPool(OG, T, mejiroLines)).includes(ramonu.text);
    check('held: no Ramonu while her lesson is scheduled', await hasRamonu(), false);
    const currenSpecial = openers.specialById('set1.curren')!;
    check('schedule: a guarantee fires only on its run (shown on a live set)', [rares.guaranteedOpener({ guaranteedSpecialId: 'set1.curren', guaranteedInRuns: 2, losingStreak: [] }, [], []), rares.guaranteedOpener({ guaranteedSpecialId: 'set1.curren', guaranteedInRuns: 1, losingStreak: [] }, [], [])], [undefined, currenSpecial.text]);
    await ping(PING_OPENERS[0]!, 0.5);
    check('schedule: every other ping counts it down', (await stateOf()).guaranteedInRuns, 10);
    const usable = { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [] as string[] };
    const NOT_OS = ['online-sensations'];
    await ping(ramonu.text, 0.9);
    check('ramonu: footwork adds +5% any Mejiro line for 50 runs; the schedule keeps counting', [(await rares.activeBoosts(OG, T)).map((b) => [b.key, b.runsLeft, b.chance, b.specialId ?? null]), (await stateOf()).guaranteedInRuns], [[['mejiro.ramonu:footwork', 50, 0.05, null]], 9]);
    await ping(ramonu.text, 0.1, 0.99);
    check('ramonu: a second lesson does not stack or move the pending one', await stateOf(), { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 8, losingStreak: [] });
    await ping(ramonu.text, 0.9);
    check('boosts: outcome boosts do not stack; a repeat tops up to full', (await rares.activeBoosts(OG, T)).find((b) => b.key === 'mejiro.ramonu:footwork')?.runsLeft, 50);
    check('boosts view labels: any Mejiro line, the win', [openers.outcomeBoostLabel(openers.outcomeBoostByKey('mejiro.ramonu:footwork')!, 50), openers.outcomeBoostLabel(openers.outcomeBoostByKey('mejiro.rehearsal:win')!, 25)], ['The Mejiro Estate: any Mejiro line, 50 runs left.', 'The Mejiro Estate: any Mejiro line, 25 runs left, after a lesson well learned.']);
    for (let k = 0; k < 10; k += 1) await ping(PING_OPENERS[0]!, 0.5);
    check('schedule: counts down to 1 and stays due (the set is paused, so it waits)', (await stateOf()).guaranteedInRuns, 1);
    // McQueen is found, so her three guests are unlocked: the guest slice (content) stays with Boosts off (owner, 2026-11-18).
    check('boosts: outcome boosts apply, but give nothing with Boosts off (the guest slice stays) or with the set off', [(await extraChances(OG, T, usable, NOT_OS, false, [], OFF_SEASON)).length, (await extraChances(OG, T, { ...usable, boosts: false }, NOT_OS, false, [], OFF_SEASON)).length, (await extraChances(OG, T, { ...usable, disabledSets: ['mejiro-estate'] }, NOT_OS, false, [], OFF_SEASON)).filter((e) => !e.inactive && e.pool.length > 0).length], [2, 1, 0]);
    // The same storage on a set that is not paused (stored by hand: no Set 1 line has outcomes).
    const UG = `${OG}-live`;
    await prisma.timerSpecialBoost.createMany({ data: [
        { guildId: UG, discordUserId: T, setId: 'set1', key: 'test:one', specialId: 'set1.curren', chance: 0.02, endsOnHit: true, runsLeft: 5 },
        { guildId: UG, discordUserId: T, setId: 'set1', key: 'test:set', chance: 0.03, runsLeft: 1 },
    ] });
    const live1 = await extraChances(UG, T, usable, NOT_OS, false, [], OFF_SEASON);
    check('boosts: on a live set, one special or the set\'s lines, at their own chance, labelled', live1.map((e) => [e.chance, e.pool.length, e.label]), [[0.02, 1, 'Curren Chan, 5 runs left.'], [0.03, set1Open, 'Lobby Loungers 1: any of its lines, 1 run left.']]);
    await rares.endBoostsHitBy(UG, T, openers.specialById('set1.curren')!.text);
    check('boosts: a one-time boost on a live set ends on its hit, the other stays', (await rares.activeBoosts(UG, T)).map((b) => b.key), ['test:set']);
    await prisma.timerSpecialBoost.deleteMany({ where: { guildId: UG } });
    const footer = json(await rares.mySpecialsView(OG, T, 3, PRE)).embeds[0]!.footer?.text.split('\n') ?? [];
    check('specials: outcome boosts in the footer', footer.some((l) => l.startsWith('Boost: +5% The Mejiro Estate for ')), true);

    // The Rehearsal comes up: the schedule is fulfilled; a loss guarantees the next ping.
    const lost1 = await ping(rehearsal.text, 0.5);
    check('held: still no Ramonu after a lost lesson', await hasRamonu(), false);
    check('rehearsal: a loss starts the streak and guarantees the next ping', [lost1?.mishap, await stateOf()], ['tail', { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 1, losingStreak: ['tail'] }]);
    await ping(ramonu.text, 0.1, 0.9);
    check('ramonu: a lesson during a losing streak schedules nothing new', await stateOf(), { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 1, losingStreak: ['tail'] });
    const st = await rares.outcomeState(OG, T);
    check('guarantee: due now, it fires, even with the set turned off; not while locked', [rares.guaranteedOpener(st, []), rares.guaranteedOpener(st, ['mejiro-estate'])], [rehearsal.text, undefined]);
    // A guarantee waits while its special is still closed for the trainer (owner, 2026-11-18): McQueen before Grandmother.
    const mcqueenSp = openers.specialById('mejiro.mcqueen')!;
    const mcqDue = { guaranteedSpecialId: 'mejiro.mcqueen', guaranteedInRuns: 1, losingStreak: [] as string[] };
    check('guarantee: a closed special waits (McQueen before Grandmother), fires once open', [rares.guaranteedOpener(mcqDue, [], openers.closedSpecials(new Set())), rares.guaranteedOpener(mcqDue, [], openers.closedSpecials(new Set([grandma.id]))) === mcqueenSp.text, rares.guaranteedOpener(mcqDue, ['mejiro-estate'], openers.closedSpecials(new Set([grandma.id])))], [undefined, true, undefined]);
    {
        const CGd = `test-closed-guarantee-${Date.now()}`;
        await prisma.timerUserSettings.create({ data: { guildId: CGd, discordUserId: 'c1', guaranteedSpecialId: 'mejiro.mcqueen', guaranteedInRuns: 1 } });
        const before = rares.guaranteedOpener(await rares.outcomeState(CGd, 'c1'), [], await rares.closedSpecialsFor(CGd, 'c1'));
        await rares.tickGuarantee(CGd, 'c1', PING_OPENERS[0]!);
        await rares.recordRareOpener(CGd, 'c1', grandma.text);
        const after = rares.guaranteedOpener(await rares.outcomeState(CGd, 'c1'), [], await rares.closedSpecialsFor(CGd, 'c1'));
        check('guarantee: from the database, closed McQueen waits (still due after a ping), then fires once Grandmother is found', [before, (await rares.outcomeState(CGd, 'c1')).guaranteedInRuns, after === mcqueenSp.text], [undefined, 1, true]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: CGd } });
        await prisma.timerUserSettings.deleteMany({ where: { guildId: CGd } });
    }
    check('guarantee: chooseOpener honours it, whatever the roll and before any boost', [await rares.chooseOpener(OG, T, 0.99, fullPool, [], PING_OPENERS, rehearsal.text), await rares.chooseOpener(OG, T, 0.001, fullPool, extras, PING_OPENERS, rehearsal.text)], [rehearsal.text, rehearsal.text]);
    const lost2 = await ping(rehearsal.text, 0.5);
    const lost3 = await ping(rehearsal.text, 0.5);
    check('rehearsal: three losses are the tail, the dress and the feet, once each', [lost1?.mishap, lost2?.mishap, lost3?.mishap], ['tail', 'dress', 'feet']);
    check('rehearsal: still guaranteed after the third loss', (await rares.outcomeState(OG, T)).guaranteedSpecialId, 'mejiro.rehearsal');
    check('held: still no Ramonu mid losing streak', await hasRamonu(), false);
    const forced = await ping(rehearsal.text, 0.1);
    check('held: Ramonu is back once the lesson is passed (here, forced)', await hasRamonu(), true);
    check('rehearsal: the 4th lesson is a forced success; streak and guarantee reset; no boost', [forced?.forced, await rares.outcomeState(OG, T), (await rares.activeBoosts(OG, T)).map((b) => b.key)], [true, { guaranteedSpecialId: null, guaranteedInRuns: 1, losingStreak: [] }, ['mejiro.ramonu:footwork']]);
    await ping(rehearsal.text, 0.6);
    check('held: a lost lesson takes Ramonu away again', await hasRamonu(), false);
    const won = await ping(rehearsal.text, 0.2);
    check('held: a won lesson brings Ramonu back', await hasRamonu(), true);
    check('rehearsal: a win resets the streak, clears the guarantee, and adds +3% any Mejiro line', [won?.outcome, await rares.outcomeState(OG, T), (await rares.activeBoosts(OG, T)).find((b) => b.key === 'mejiro.rehearsal:win')?.runsLeft], ['win', { guaranteedSpecialId: null, guaranteedInRuns: 1, losingStreak: [] }, 25]);
    check('rehearsal: the next loss can be the tail again (a new streak)', (await ping(rehearsal.text, 0.5))?.mishap, 'tail');

    // A forced success sits below a divider in the box (owner, 2026-11-17).
    {
        const pbx = await import('../src/lib/timer/pingBox');
        const forcedRoll = openers.rollOutcome(rehearsal, 0.1, ['tail', 'dress', 'feet'])!;
        const forcedText = `${openers.fillOpener(rehearsal.text, 'u1')}\n${openers.outcomeLines(forcedRoll, 'u1', { roleId: 'r9', had: false })}`;
        const bx = pbx.pingBox({ text: forcedText }).components[0]!.toJSON() as { components: { type: number; content?: string }[] };
        check('box: the forced success is below a divider, the role footer last', [bx.components.map((c) => c.type), bx.components[0]!.content?.startsWith('Ah, <@u1>. Welcome back.'), bx.components[2]!.content?.startsWith('Finally, <@u1> succeeded'), bx.components[3]!.content], [[10, 14, 10, 10], true, true, '-# You obtained <@&r9>.']);
        check('box: text without "---" is one block, as before', (pbx.pingBox({ text: 'Hi <@u1>!\nSecond line.' }).components[0]!.toJSON() as { components: unknown[] }).components.length, 1);
    }
    // The ping text: the line, then the footer; a forced success has the paragraph and the role footer.
    const sched = await import('../src/lib/timer/scheduler');
    const pb = await import('../src/lib/timer/pingBox');
    const lessonPing = sched.pingText(ramonu.text, 'u1', lesson);
    check('ping: the outcome footer goes under the line, as subtext', [lessonPing.startsWith(openers.fillOpener(ramonu.text, 'u1') + '\n-# Ramonu is still'), pb.splitSubtext(lessonPing).sub === lesson.footer], [true, true]);
    const forcedRoll = openers.rollOutcome(rehearsal, 0.3, ['tail', 'dress', 'feet'])!;
    const forcedPing = sched.pingText(rehearsal.text, 'u1', forcedRoll, { roleId: 'role-love', had: false });
    check('forced: line, a divider, the paragraph (main text), then the role footer', forcedPing.split('\n'), [
        openers.fillOpener(rehearsal.text, 'u1'),
        '---',
        "Finally, <@u1> succeeded in not failing. Ramonu couldn't help but crack a tiny smile, amused by how pleased you were with yourself... and, secretly, already missing your clumsiness.",
        '-# You obtained <@&role-love>.',
    ]);
    check('forced: the paragraph is main text, the role footer subtext', pb.splitSubtext(forcedPing).sub, '-# You obtained <@&role-love>.');
    check('forced: "still" when they had it; no footer without a role', [sched.pingText(rehearsal.text, 'u1', forcedRoll, { roleId: 'role-love', had: true }).split('\n').at(-1), sched.pingText(rehearsal.text, 'u1', forcedRoll, null).split('\n').length], ["-# Ramonu's Second Love, still.", 3]);
    // Giving the role: set in /timer rewards; a stub guild stands in for Discord.
    const rewardsMod = await import('../src/lib/timer/rewards');
    const added: string[] = [];
    const guildWith = (has: boolean, fails = false) => ({ members: { fetch: async () => ({ roles: { cache: new Map(has ? [['role-love', {}]] : []), add: async (id: string) => { if (fails) throw new Error('Missing Permissions'); added.push(id); } } }) } }) as never;
    check('second love: no role set gives nothing', await rewardsMod.grantSecondLove(guildWith(false), OG, T), null);
    await rewardsMod.saveTimerSettings(OG, { secondLoveRoleId: 'role-love' });
    check('second love: given, or already had', [await rewardsMod.grantSecondLove(guildWith(false), OG, T), await rewardsMod.grantSecondLove(guildWith(true), OG, T), added], [{ roleId: 'role-love', had: false }, { roleId: 'role-love', had: true }, ['role-love']]);
    // Reward roles (owner, 2026-12-28): the bot finds a role by its saved id, else by name, else makes it.
    {
        const RG = 'reward-roles-guild';
        await prisma.timerSettings.deleteMany({ where: { guildId: RG } });
        const have = [{ id: RG, name: '@everyone' }, { id: 'r-bot', name: '『Late Night Darling』', managed: true }, { id: 'r-old', name: ' 『late night darling』 ' }, { id: 'r-x', name: 'Other' }];
        check('reward roles: the saved role wins; else one of the same name (not an integration\'s); else none', [rewardsMod.adoptableRole(have, 'r-x', '『Late Night Darling』', RG), rewardsMod.adoptableRole(have, 'r-gone', '『Late Night Darling』', RG), rewardsMod.adoptableRole(have, null, 'Nope', RG), rewardsMod.adoptableRole(have, null, '@everyone', RG)], ['r-x', 'r-old', null, null]);
        const made: string[] = [];
        const added: string[] = [];
        const fakeGuild = (roles: { id: string; name: string }[], canMake = true) =>
            ({
                id: RG,
                roles: {
                    fetch: async () => new Map(roles.map((r) => [r.id, r])),
                    create: async (o: { name: string }) => {
                        if (!canMake) throw new Error('Missing Permissions');
                        made.push(o.name);
                        roles.push({ id: 'r-made', name: o.name });
                        return { id: 'r-made' };
                    },
                },
                members: { fetch: async () => ({ roles: { cache: new Map<string, unknown>(), add: async (id: string) => void added.push(id) } }) },
            }) as never;
        check('reward roles: with no Manage Roles and nothing to take over, nothing is given', [await rewardsMod.grantTireless(fakeGuild([], false), RG, 'fin'), (await rewardsMod.getTimerSettings(RG))?.tirelessRoleId ?? null], [null, null]);
        const server: { id: string; name: string }[] = [];
        check('reward roles: finishing Set 5.3 makes the role once, saves it, and gives it', [await rewardsMod.grantTireless(fakeGuild(server), RG, 'fin'), await rewardsMod.grantTireless(fakeGuild(server), RG, 'fin2'), made, added, (await rewardsMod.getTimerSettings(RG))?.tirelessRoleId], [{ roleId: 'r-made', had: false }, { roleId: 'r-made', had: false }, ['『Late Night Darling』'], ['r-made', 'r-made'], 'r-made']);
        check('reward roles: making one does not set off a weekly award', (await rewardsMod.getTimerSettings(RG))?.lastAwardedWeek, rewardsMod.shiftKey(rewardsMod.weekKey(new Date()), -7));
        check('reward roles: a renamed role is still the one (the id counts)', await rewardsMod.ensureRewardRole(fakeGuild([{ id: 'r-made', name: 'Renamed' }]), 'tireless'), 'r-made');
        check('reward roles: a deleted role is replaced by one of the same name, taken over as it is', [await rewardsMod.ensureRewardRole(fakeGuild([{ id: 'r-theirs', name: '『Late Night Darling』' }]), 'tireless'), made.length], ['r-theirs', 1]);
        check('reward roles: the ping says so only when the role was just given', [rewardsMod.tirelessRoleLine({ roleId: 'r1', had: false }), rewardsMod.tirelessRoleLine({ roleId: 'r1', had: true }), rewardsMod.tirelessRoleLine(null)], ['\n-# You obtained <@&r1>.', '', '']);
        // Colours (owner, 2026-12-28): blue into sunrise peach, forced.
        const want = rewardsMod.LATE_NIGHT_COLORS;
        const fakeRole = (primary: number, secondary: number | null, gradients = true) => {
            const set: object[] = [];
            return {
                set,
                role: {
                    colors: { primaryColor: primary, secondaryColor: secondary },
                    edit: async (o: { colors: { secondaryColor?: number } }) => {
                        if (o.colors.secondaryColor !== undefined && !gradients) throw new Error('This server cannot use gradient roles');
                        set.push(o.colors);
                    },
                },
            };
        };
        const plain = fakeRole(0, null);
        const red = fakeRole(0xff0000, null);
        const done = fakeRole(want.primary, want.secondary);
        const noGrad = fakeRole(0xff0000, null, false);
        const noGradDone = fakeRole(want.primary, null, false);
        check('reward roles: the gradient is forced on a plain role and over another colour; one that has it is left', [await rewardsMod.forceRoleColors(plain.role, want, 't'), plain.set, await rewardsMod.forceRoleColors(red.role, want, 't'), red.set, await rewardsMod.forceRoleColors(done.role, want, 't'), done.set], ['gradient', [{ primaryColor: 0x5b6cff, secondaryColor: 0xff9e7a }], 'gradient', [{ primaryColor: 0x5b6cff, secondaryColor: 0xff9e7a }], 'kept', []]);
        check('reward roles: where gradients are refused, the blue alone, once', [await rewardsMod.forceRoleColors(noGrad.role, want, 't'), noGrad.set, await rewardsMod.forceRoleColors(noGradDone.role, want, 't'), noGradDone.set], ['solid', [{ primaryColor: 0x5b6cff }], 'kept', []]);
        const coloured: object[] = [];
        const colourGuild = (color: number) =>
            ({
                id: RG,
                roles: {
                    fetch: async (id?: string) => {
                        const role = { id: 'r-made', name: '『Late Night Darling』', color, colors: { primaryColor: color, secondaryColor: null }, edit: async (o: { colors: object }) => void coloured.push(o.colors) };
                        return id ? role : new Map([[role.id, role]]);
                    },
                },
            }) as never;
        await rewardsMod.ensureRewardRole(colourGuild(0xff0000), 'tireless');
        check('reward roles: finding the role forces its colours', coloured, [{ primaryColor: 0x5b6cff, secondaryColor: 0xff9e7a }]);
        const seenAtStartup = await rewardsMod.refreshRewardRoleColors(async (id: string) => (id === RG ? colourGuild(0) : null));
        check('reward roles: at startup, every saved coloured role is checked', [seenAtStartup >= 1, coloured.length], [true, 2]);
        check('reward roles: five, each with its own setting', [rewardsMod.REWARD_ROLES.map((r) => r.key), new Set(rewardsMod.REWARD_ROLES.map((r) => r.field)).size], [['top', 'second', 'third', 'secondLove', 'tireless'], 5]);
        await prisma.timerSettings.deleteMany({ where: { guildId: RG } });
    }
    check('second love: a refused grant (permissions) gives nothing, without throwing', await rewardsMod.grantSecondLove(guildWith(false, true), OG, T), null);

    // Set completion and the page: the Rehearsal is listed after the 9, never counted.
    const nine = RARE_OPENERS.filter((o) => o.set === 'mejiro-estate' && !o.extra).map((o) => o.text);
    const CB = `test-complete-${Date.now()}`;
    for (const t of nine) await rares.recordRareOpener(CB, 'c-nine', t);
    for (const t of [...nine.slice(0, 8), rehearsal.text]) await rares.recordRareOpener(CB, 'c-eight', t);
    const cb = await rares.specialsBoard(CB, 15, POST);
    check('completion: the 9 lines complete the set; the Rehearsal does not stand in for one, but scores 15', cb.rows.map((r) => [r.discordUserId, r.setsComplete, r.found, r.points]), [['c-nine', 1, 9, 9 * 15 + 100], ['c-eight', 0, 8, 9 * 15]]);
    const mejiroPage = json(rares.specialsView(await rares.rareTally(CB, 'c-eight'), rares.pageOfSet('mejiro-estate', POST), { lockedSets: [], disabledSets: [], boosts: [], boostsOn: true }, POST));
    const mNames = mejiroPage.embeds[0]!.fields?.[0]?.value.split('\n') ?? [];
    const mejiroExtras = json(rares.specialsView(await rares.rareTally(CB, 'c-eight'), rares.pageOfSet('mejiro-estate', POST) + 1, { lockedSets: [], disabledSets: [], boosts: [], boostsOn: true }, POST));
    check('page: the Mejiro page has just its 9; the Rehearsal is on Set 3.5, counted there only', [mejiroPage.embeds[0]!.description?.startsWith('**Set 3: The Mejiro Estate** (8 of 9)'), mNames.length, mejiroExtras.embeds[0]!.description?.startsWith('**Set 3.5: The Mejiro Estate Extras** (1 of 6)'), mejiroExtras.embeds[0]!.fields?.[0]?.value.split('\n')[0]], [true, 9, true, "Ramonu's Remedial Rehearsal"]);
    check('page: ??? until found', json(rares.specialsView(await rares.rareTally(CB, 'c-nine'), rares.pageOfSet('mejiro-estate', PRE) + 1, { lockedSets: [], disabledSets: [], boosts: [], boostsOn: true }, PRE)).embeds[0]!.fields?.[0]?.value.split('\n')[0], '???');
    const readOpts = mejiroExtras.components[1]?.components[0]?.options?.map((o) => o.label) ?? [];
    check('read menu: the Rehearsal can be read once found, from Set 3.5', readOpts, ["Ramonu's Remedial Rehearsal"]);
    const readRamonu = await rares.readSpecial(OG, T, 'mejiro.ramonu');
    check('read: Ramonu in full, without any outcome footer', [readRamonu?.text, readRamonu?.text.includes('-#')], [openers.fillOpener(ramonu.text, T), false]);
    check('read: the Rehearsal without footers', (await rares.readSpecial(OG, T, 'mejiro.rehearsal'))?.text, openers.fillOpener(rehearsal.text, T));
    // Guests (owner, 2026-11-15): the Mejiro Estate's visitors, each after its counterpart Mejiro (2026-11-18), through their own slice.
    const guests = openers.GUESTS;
    const guestIds = guests.map((g) => g.id);
    const helios0 = openers.specialById('guest.helios')!;
    check('guests: the five, in the Mejiro Estate, each an extra and a guest, after its counterpart', [guestIds, guests.map((g) => g.name), guests.every((g) => g.set === 'mejiro-estate' && g.extra === true && g.guest === true), guests.map((g) => g.after)], [
        ['guest.helios', 'guest.satono', 'guest.goldship', 'guest.symboli', 'guest.teio'],
        ['#MejiroAfterParty', 'Satono & Kita', "Golshi's Crashdown", 'The Symboli-cs', "Teio's Tag-along"],
        true,
        [['mejiro.palmer'], ['mejiro.mcqueen'], ['mejiro.mcqueen'], ['mejiro.ramonu'], ['mejiro.mcqueen']],
    ]);
    check('guests: the Rehearsal still waits on Ramonu', rehearsal.after, ['mejiro.ramonu']);
    check('guests: exactly one {user} each', guests.map((g) => g.text.split('{user}').length - 1), [1, 1, 1, 1, 1]);
    check('guests: Helios keeps her hashtags; Gold Ship her ☆ and じゃあね; multi-voice lines kept', [openers.specialById('guest.helios')!.text.match(/#\w+/g), ['☆', '*said*', 'じゃあね', 'Gorushi-sama has spoken~'].every((x) => openers.specialById('guest.goldship')!.text.includes(x)), openers.specialById('guest.satono')!.text.split('\n').map((l) => l.split(':')[0]), openers.specialById('guest.symboli')!.text.split('\n').map((l) => l.split(':')[0])], [['#DJHelios', '#MusicalEternity', '#MejiroAfterParty', '#ZuttomoDJ', '#BakunigeBPM'], true, ['Diamond', 'Kitasan', 'Diamond', 'McQueen'], ['Rudolf', 'Sirius', 'Ramonu']]);
    const guestTexts = guests.map((g) => g.text);
    const hasGuest = (pool: readonly string[]) => pool.some((t) => guestTexts.includes(t));
    const mejiroLinesLive = RARE_OPENERS.filter((o) => o.set === 'mejiro-estate' && !o.extra).map((o) => o.text);
    check('guests: in the usual pool (owner, 2026-11-19), but out of set-wide pools, boosts and the photo\'s wait', [!hasGuest(openers.rarePoolFor([], [])), hasGuest(openers.setLinesPool('mejiro-estate')), hasGuest(mejiroLinesLive), hasGuest(openers.boostPool('mejiro-estate', 'collab')), hasGuest(openers.outcomeBoostPool({ set: 'mejiro-estate' })), photo.after?.some((id) => guestIds.includes(id))], [false, false, false, false, false, false]);
    const openGuests = (...ids: string[]) => guestIds.filter((id) => !openers.closedSpecials(new Set([grandma.id, ...ids])).includes(openers.specialById(id)!.text));
    check('guests: each opens with its counterpart (none with Grandmother alone; Palmer: Helios; Ramonu: the Symbolis; McQueen: the other three; all seven: all five)', [
        openGuests(),
        openGuests('mejiro.palmer'),
        openGuests('mejiro.ramonu'),
        openGuests('mejiro.mcqueen'),
        openGuests('mejiro.ryan', 'mejiro.dober', 'mejiro.ardan', 'mejiro.bright'),
        openGuests(...seven),
    ], [[], ['guest.helios'], ['guest.symboli'], ['guest.satono', 'guest.goldship', 'guest.teio'], [], guestIds]);
    check('guests: the photo is no longer needed', openGuests(...seven).length === 5 && !openers.closedSpecials(new Set([grandma.id, ...seven])).some((t) => guestTexts.includes(t)), true);
    // The slice: 4% x unfound (of all five) / 5, once any guest is unlocked; drawn from the unlocked guests only.
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-12;
    const withPhoto = (...ids: string[]) => new Set([grandma.id, ...seven, photo.id, ...ids]);
    const textsOf = (...ids: string[]) => ids.map((id) => openers.specialById(id)!.text);
    check('guest slice: 0 with no guest unlocked (Grandmother, Ryan, Dober, Ardan, Bright)', openers.guestSliceChance(new Set([grandma.id, 'mejiro.ryan', 'mejiro.dober', 'mejiro.ardan', 'mejiro.bright'])), 0);
    const palmerOnly = openers.guestSlice(new Set([grandma.id, 'mejiro.palmer']), [], [], []);
    check('guest slice: Palmer alone opens it at the full 4%, drawing only Helios', [near(palmerOnly?.chance ?? 0, 0.04), palmerOnly?.pool.length, palmerOnly?.pool[0] === helios0.text], [true, 1, true]);
    const mcqueenRamonu = openers.guestSlice(new Set([grandma.id, 'mejiro.mcqueen', 'mejiro.ramonu', 'guest.teio']), [], [], []);
    check('guest slice: McQueen and Ramonu: 4 guests in the pool (found Teio included), 3.2% (one of five found)', [near(mcqueenRamonu?.chance ?? 0, 0.032), JSON.stringify(mcqueenRamonu?.pool) === JSON.stringify(textsOf('guest.satono', 'guest.goldship', 'guest.symboli', 'guest.teio'))], [true, true]);
    const allUnlockedFound = openers.guestSlice(new Set([grandma.id, 'mejiro.palmer', 'guest.helios']), [], [], []);
    check('guest slice: unlocked guests all found but others not: still open (repeats), chance from all five', [near(allUnlockedFound?.chance ?? 0, 0.032), allUnlockedFound?.pool.length], [true, 1]);
    check('guest slice: 4%, then 3.2% after one, 0.8% with one left, 0 after all five', [
        near(openers.guestSliceChance(withPhoto()), 0.04),
        near(openers.guestSliceChance(withPhoto('guest.teio')), 0.032),
        near(openers.guestSliceChance(withPhoto(...guestIds.slice(0, 4))), 0.008),
        openers.guestSliceChance(withPhoto(...guestIds)),
    ], [true, true, true, 0]);
    check('guest slice: none while the set is paused (passed in), some once it is not', [openers.guestSlice(withPhoto(), [], [], ['mejiro-estate']), openers.guestSlice(withPhoto(), [], []) !== null], [null, true]);
    const liveSlice = openers.guestSlice(withPhoto('guest.helios'), [], [], []);
    check('guest slice: once resumed, all five guests (repeats possible), labelled, content not a boost', [near(liveSlice?.chance ?? 0, 0.032), liveSlice?.pool, liveSlice?.label, liveSlice?.content], [true, guestTexts, 'The Mejiro Estate: guests are dropping by.', true]);
    check('guest slice: none with the set off or locked, with no guest unlocked, or with every guest found', [openers.guestSlice(withPhoto(), ['mejiro-estate'], [], []), openers.guestSlice(withPhoto(), [], ['mejiro-estate'], []), openers.guestSlice(new Set([grandma.id]), [], [], []), openers.guestSlice(withPhoto(...guestIds), [], [], [])], [null, null, null, null]);
    // Through extraChances and the Boosts view, from the database.
    const GG = `test-guests-${Date.now()}`;
    const GT = 'g1';
    for (const id of ['set1.mejiro', grandma.id, ...seven, photo.id]) await rares.recordRareOpener(GG, GT, openers.specialById(id)!.text);
    {
        const on = (await extraChances(GG, GT, usable, NOT_OS, false, [], OFF_SEASON)).filter((e) => e.content);
        const offExtras = await extraChances(GG, GT, { ...usable, boosts: false }, NOT_OS, false, [], OFF_SEASON);
        check('guest slice: in extraChances with Boosts on, and still there with Boosts off', [on.map((e) => [e.chance, e.pool.length, e.label]), offExtras.map((e) => [e.chance, e.pool.length, e.label])], [[[0.04, 5, 'The Mejiro Estate: guests are dropping by.']], [[0.04, 5, 'The Mejiro Estate: guests are dropping by.']]]);
        check('guest slice: none with the Mejiro Estate off', (await extraChances(GG, GT, { ...usable, boosts: false, disabledSets: ['mejiro-estate'] }, NOT_OS, false, [], OFF_SEASON)).length, 0);
        check('guest slice: its slice comes first in the roll, drawn from the guests', [await rares.chooseOpener(GG, GT, 0.001, fullPool, offExtras), await rares.chooseOpener(GG, GT, 0.039, fullPool, offExtras)], [guestTexts[0], guestTexts[4]]);
        await us0.toggleSetting(GG, GT, 'boosts');
        const gv = (await boostsView(GG, GT, OFF_SEASON)).embeds[0]!.toJSON().description ?? '';
        check('boosts view: the guest slice with Boosts off, not paused, in the total (6% + 4%)', [gv.includes('**+4%** The Mejiro Estate: guests are dropping by.\n'), gv.includes('guests are dropping by. (paused)'), gv.includes('**Your next ping: 10% chance of a special.**')], [true, false, true]);
        await rares.recordRareOpener(GG, GT, openers.specialById('guest.satono')!.text);
        check('guest slice: shrinks as guests are found (3.2% after one)', (await extraChances(GG, GT, { ...usable, boosts: false }, NOT_OS, false, [], OFF_SEASON)).map((e) => near(e.chance, 0.032)), [true]);
    }
    {
        const PG = `test-guests-palmer-${Date.now()}`;
        for (const id of ['set1.mejiro', grandma.id, 'mejiro.palmer']) await rares.recordRareOpener(PG, GT, openers.specialById(id)!.text);
        const pe = (await extraChances(PG, GT, { ...usable, boosts: false }, NOT_OS, false, [], OFF_SEASON)).filter((e) => e.content);
        check('guest slice: from the database, Palmer alone: 4%, Helios only', [pe.length, near(pe[0]?.chance ?? 0, 0.04), pe[0]?.pool.length, pe[0]?.pool[0] === helios0.text], [1, true, 1, true]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: PG } });
    }
    // Helios's introductions (owner, 2026-11-15): the next run is a guest not yet met; never while a Rehearsal is owed.
    const helios = openers.specialById('guest.helios')!;
    const intro = openers.rollOutcome(helios, 0.5)!;
    check('helios: every time, introductions: a guaranteed guest, with the footer', [intro.outcome, intro.guaranteeGuest, intro.footer.startsWith('-# Despite being initially confused by both Helios'), intro.footer.endsWith('introduce you to the other guests in the house!'), helios.heldUntilPassed], ['introductions', true, true, true, 'mejiro.rehearsal']);
    const HG = `test-helios-${Date.now()}`;
    for (const id of ['set1.mejiro', grandma.id, ...seven, photo.id, 'guest.helios']) await rares.recordRareOpener(HG, 'h1', openers.specialById(id)!.text);
    await rares.applyOutcome(HG, 'h1', helios.text, intro, () => 0);
    const unmetFirst = guestIds.filter((id) => id !== 'guest.helios')[0];
    check('helios: the next run is a guest not yet met (never Helios)', await rares.outcomeState(HG, 'h1'), { guaranteedSpecialId: unmetFirst, guaranteedInRuns: 1, losingStreak: [] });
    await rares.applyOutcome(HG, 'h1', openers.specialById(unmetFirst!)!.text, null);
    for (const id of guestIds) await rares.recordRareOpener(HG, 'h1', openers.specialById(id)!.text);
    await rares.applyOutcome(HG, 'h1', helios.text, intro, () => 0.999);
    const allMet = (await rares.outcomeState(HG, 'h1')).guaranteedSpecialId;
    check('helios: once every guest is met, any guest but Helios', [guestIds.includes(allMet!), allMet === 'guest.helios'], [true, false]);
    // Unlocked guests only (owner, 2026-11-18).
    const HU = `test-helios-unlock-${Date.now()}`;
    for (const id of ['set1.mejiro', grandma.id, 'mejiro.palmer', 'guest.helios']) await rares.recordRareOpener(HU, 'h2', openers.specialById(id)!.text);
    await rares.applyOutcome(HU, 'h2', helios.text, intro, () => 0);
    check('helios: with only Helios unlocked, introductions do nothing', (await rares.outcomeState(HU, 'h2')).guaranteedSpecialId, null);
    await rares.recordRareOpener(HU, 'h2', ramonu.text);
    await rares.applyOutcome(HU, 'h2', helios.text, intro, () => 0.999);
    check('helios: with Palmer and Ramonu, the Symbolis (the only other unlocked guest)', (await rares.outcomeState(HU, 'h2')).guaranteedSpecialId, 'guest.symboli');
    await rares.applyOutcome(HU, 'h2', openers.specialById('guest.symboli')!.text, null);
    await rares.recordRareOpener(HU, 'h2', openers.specialById('guest.symboli')!.text);
    await rares.recordRareOpener(HU, 'h2', openers.specialById('mejiro.mcqueen')!.text);
    const heliosPicks: string[] = [];
    for (const r of [0, 0.5, 0.999]) {
        await prisma.timerUserSettings.deleteMany({ where: { guildId: HU } });
        await rares.applyOutcome(HU, 'h2', helios.text, intro, () => r);
        heliosPicks.push((await rares.outcomeState(HU, 'h2')).guaranteedSpecialId!);
    }
    check('helios: once McQueen is found, an unmet McQueen guest first (never the met Symbolis or Helios)', heliosPicks, ['guest.satono', 'guest.goldship', 'guest.teio']);
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: HU } });
    await prisma.timerUserSettings.deleteMany({ where: { guildId: HU } });
    // Ramonu's lesson overrides a pending guest guarantee.
    await rares.applyOutcome(HG, 'h1', ramonu.text, openers.rollOutcome(ramonu, 0.1), () => 0);
    check('helios: Ramonu\'s lesson overrides a pending guest guarantee', await rares.outcomeState(HG, 'h1'), { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 1, losingStreak: [] });
    check('helios: no Helios while a Rehearsal is owed', (await rares.trainerPool(HG, 'h1', guestTexts)).includes(helios.text), false);
    await rares.applyOutcome(HG, 'h1', helios.text, intro, () => 0);
    check('helios: introductions do nothing while a Rehearsal is owed', (await rares.outcomeState(HG, 'h1')).guaranteedSpecialId, 'mejiro.rehearsal');

    const symboliRoll = openers.rollOutcome(openers.specialById('guest.symboli')!, 0.5)!;
    check('symboli: the daggers footer, and no effect', [symboliRoll.footer.startsWith('-# Ramonu kept staring daggers at you'), symboliRoll.boost, symboliRoll.schedule, symboliRoll.guaranteeGuest], [true, undefined, undefined, undefined]);

    // Auto-off (owner, 2026-11-15): a finished set rests (all but what its extras need), then turns off once its extras are found too.
    const usA = await import('../src/lib/timer/userSettings');
    const AG = `test-autooff-${Date.now()}`;
    const AU = 'a1';
    const mejiroMain = RARE_OPENERS.filter((o) => o.set === 'mejiro-estate' && !o.extra);
    await rares.recordRareOpener(AG, AU, openers.specialById('set1.mejiro')!.text);
    for (const o of mejiroMain.slice(0, 8)) await rares.recordRareOpener(AG, AU, o.text);
    const lastMain = mejiroMain[8]!;
    const done1 = await rares.completionNotice(AG, AU, lastMain.text);
    check('auto-off: the 9th line completes the set: the ping says it rests', done1?.line, 'Congratulations on finishing the main set in The Mejiro Estate! The main set has been disabled, but you can re-enable it anytime. Enjoy the extras!');
    await rares.recordRareOpener(AG, AU, lastMain.text);
    await done1!.record();
    const restingNow = rares.restingLines('mejiro-estate', await rares.foundSpecialIds(AG, AU), (await usA.getUserSettings(AG, AU)).autoOffSets ?? []);
    const palmerText = openers.specialById('mejiro.palmer')!.text;
    const mcqueenText = openers.specialById('mejiro.mcqueen')!.text;
    check('auto-off: found lines rest, but Ramonu stays (the Rehearsal); guest counterparts and the photo rest', [restingNow.length, restingNow.includes(ramonu.text), restingNow.includes(palmerText), restingNow.includes(mcqueenText), restingNow.includes(photo.text)], [8, false, true, true, true]);
    const mejiroAll = mejiroMain.map((o) => o.text);
    check('auto-off: the pool leaves resting lines out', await rares.trainerPool(AG, AU, mejiroAll), [ramonu.text]);
    // The usual pool hunts guests too (owner, 2026-11-19): a resting Estate with the other sets off is Ramonu plus unfound guests; a found guest rests.
    {
        const usual = () => rares.trainerPool(AG, AU, openers.rarePoolFor(['set1', 'set1-2', 'online-sensations', 'after-dark', 'after-dark-2']));
        const guestTexts5 = RARE_OPENERS.filter((o) => o.guest).map((o) => o.text);
        check('usual pool: Ramonu and every unlocked unfound guest', (await usual()).sort(), [ramonu.text, ...guestTexts5].sort());
        await rares.recordRareOpener(AG, AU, openers.specialById('guest.teio')!.text);
        check('usual pool: a found guest rests', (await usual()).includes(openers.specialById('guest.teio')!.text), false);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: AG, discordUserId: AU, specialId: 'guest.teio' } });
        check('usual pool: a locked guest stays out (no Palmer, no Helios)', (await rares.trainerPool(AG, 'nobody', openers.rarePoolFor([]))).some((t) => guestTexts5.includes(t)), false);
    }
    // Set 1.2 (owner, 2026-11-22): Fukukitaru lives there, so a finished Set 1 stays finished when the tent opens.
    // `wakeForNewLines` still wakes a finished set that gains a line; simulated by un-finding one of its lines.
    {
        const WG = `test-wake-${Date.now()}`;
        const after = new Date(openers.TENT_OPENS.getTime() + 60_000);
        const set1Lines = openers.SPECIAL_SETS[0]!.openers.filter((o) => !o.extra && openers.isOpenAt(o, after));
        for (const o of set1Lines) await rares.recordRareOpener(WG, 'w1', o.text);
        await prisma.timerUserSettings.create({ data: { guildId: WG, discordUserId: 'w1', disabledSets: ['set1'], autoOffSets: ['set1', 'set1:all'] } });
        check('set 1.2: Fukukitaru is in Lobby Loungers 2 (Set 1.2), not Set 1; the tent needs her', [openers.specialById('set1-2.fukukitaru')?.set, openers.SPECIAL_SETS[0]!.openers.some((o) => o.name === 'Matikanefukukitaru')], ['set1-2', false]);
        check('set 1.2: a finished Set 1 stays finished after the tent opens', await rares.wakeForNewLines(WG, 'w1', after), []);
        check('set 1.2: not a set yet (fewer than 12 lines): no completion, numbered 1.2', [openers.countsAsSet(openers.SPECIAL_SETS.find((x) => x.id === 'set1-2')!, after), await rares.completionNotice(WG, 'w1', openers.specialById('set1-2.fukukitaru')!.text), openers.setNumber(openers.SPECIAL_SETS.find((x) => x.id === 'set1-2')!)], [false, null, '1.2']);
        check('set 1.2: its page sits right after Set 1.1 (Machitan is open already, so Set 2 is page 3)', [rares.pageOfSet('set1-2', after), rares.pageOfSet('set1', after) + 1, rares.pageOfSet('online-sensations', new Date(openers.TENT_OPENS.getTime() - 60_000))], [rares.pageOfSet('set1', after) + 1, rares.pageOfSet('set1-2', after), 3]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: WG, specialId: set1Lines[1]!.id } });
        check('wake: a finished set with a line not found wakes', await rares.wakeForNewLines(WG, 'w1', after), ['set1']);
        const woke = await usA.getUserSettings(WG, 'w1');
        check('wake: on and resting (not kept), no longer done', [woke.disabledSets, woke.autoOffSets?.includes('set1'), woke.autoOffSets?.includes('set1:all'), rares.isResting('set1', woke.autoOffSets ?? [])], [[], true, false, true]);
        check('wake: only the unfound line is live', await rares.trainerPool(WG, 'w1', openers.rarePoolFor(['set1-2', 'after-dark'], ['online-sensations', 'mejiro-estate'], after)), [set1Lines[1]!.text]);
        check('wake: once is enough', await rares.wakeForNewLines(WG, 'w1', after), []);
        await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: WG, discordUserId: 'w1' } }, data: { disabledSets: ['set1'], autoOffSets: ['set1', 'set1:all', 'set1:kept'] } });
        check('wake: a kept set stays as the trainer left it', await rares.wakeForNewLines(WG, 'w1', after), []);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: WG } });
        await prisma.timerUserSettings.deleteMany({ where: { guildId: WG } });
    }
    // Tracen After Dark, part 1 (owner, 2026-12-07): Set 5.1, the experiment's outcomes, the rainbow, the night shift.
    {
        const ad = openers.SPECIAL_SETS.find((x) => x.id === 'after-dark')!;
        check('after dark: opens at 22:00 JST on 2026-12-07 with its notice; no free set before', [ad.openers.filter((o) => o.id !== 'after-dark.victoryclub').every((o) => o.opensAt === openers.AFTER_DARK_OPENS), openers.AFTER_DARK_OPENS.toISOString(), openers.countsAsSet(ad, new Date('2026-12-07T12:59:00Z')), openers.countsAsSet(ad, new Date('2026-12-07T13:00:00Z'))], [true, '2026-12-07T13:00:00.000Z', false, true]);
        check('after dark: Set 5.1, eleven lines (the Victory Club from 2026-12-23), one {user} each, no em dashes', [openers.setNumber(ad), ad.name, ad.openers.length, ad.openers.every((o) => o.text.split('{user}').length - 1 === 1), ad.openers.some((o) => o.text.includes('\u2014'))], ['5.1', 'Tracen After Dark: Rule-breakers', 11, true, false]);
        const car = openers.specialById('after-dark.getinthecar')!;
        const fsMod = await import('fs');
        check('after dark: the car clip is there and credited', [fsMod.existsSync(openers.specialMediaPath(car.text) ?? ''), car.credit], [true, 'Video: <https://x.com/TheSafeAnnaAnon/status/2053956931832926545>']);
        const exp = openers.specialById('after-dark.experiment')!;
        const ok = openers.rollOutcome(exp, 0.25)!;
        const bad = openers.rollOutcome(exp, 0.75)!;
        check('experiment: a coin flip; success +2% After Dark for 20 runs, failure a 15-ping rainbow', [ok.outcome, ok.boost?.set, ok.boost?.chance, ok.boost?.runs, ok.rainbow, bad.outcome, bad.boost, bad.rainbow], ['success', 'after-dark', 0.02, 20, undefined, 'failure', undefined, 15]);
        const RG2 = `test-rainbow-${Date.now()}`;
        await rares.applyOutcome(RG2, 'r1', exp.text, bad);
        check('experiment: a failure sets 15 rainbow pings; another one starts over', [(await prisma.timerUserSettings.findUnique({ where: { guildId_discordUserId: { guildId: RG2, discordUserId: 'r1' } } }))?.rainbowRuns], [15]);
        await prisma.timerUserSettings.deleteMany({ where: { guildId: RG2 } });
        const pb = await import('../src/lib/timer/pingBox');
        check('rainbow: six colours in order, cycling over 15 pings', [pb.rainbowAccent(15), pb.rainbowAccent(14), pb.rainbowAccent(10), pb.rainbowAccent(9), pb.rainbowAccent(1)], [pb.RAINBOW[0], pb.RAINBOW[1], pb.RAINBOW[5], pb.RAINBOW[0], pb.RAINBOW[2]]);
        // Tracen After Dark, part 2 (owner, 2026-12-23): Set 5.2, its catches, grounded, the night shift on both.
        {
            const ad2 = openers.SPECIAL_SETS.find((x) => x.id === 'after-dark-2')!;
            const OPEN2 = openers.AFTER_DARK_2_OPENS;
            const at2 = new Date(OPEN2.getTime() + 60_000);
            check('after dark 2: Set 5.2, nine lines at 22:00 JST on 2026-12-23, one {user} each, no em dashes; no free set before', [openers.setNumber(ad2), ad2.name, ad2.openers.length, OPEN2.toISOString(), ad2.openers.every((o) => o.opensAt === OPEN2), ad2.openers.every((o) => o.text.split('{user}').length - 1 === 1), ad2.openers.some((o) => o.text.includes('\u2014')), openers.countsAsSet(ad2, new Date(OPEN2.getTime() - 60_000)), openers.countsAsSet(ad2, at2)], ['5.2', 'Tracen After Dark: Enforcers', 9, '2026-12-23T13:00:00.000Z', true, true, false, false, true]);
            check('after dark 2: the Victory Club opens in Set 5.1 with it', [openers.specialById('after-dark.victoryclub')?.set, openers.specialById('after-dark.victoryclub')?.opensAt === OPEN2], ['after-dark', true]);
            const finale = openers.specialById('after-dark-2.finale')!;
            const everyOther = [...ad.openers, ...ad2.openers].filter((o) => o.id !== finale.id).map((o) => o.id).sort();
            check('after dark 2: the finale waits on every other line of both sets; Curfew at the Door on all three runners', [[...(finale.after ?? [])].sort(), openers.specialById('after-dark-2.door')?.after], [everyOther, ['after-dark.cafeteria', 'after-dark.tagalong', 'after-dark.frontview']]);
            const G2 = `test-ad2-${Date.now()}`;
            const pool5 = () => rares.trainerPool(G2, 'n1', openers.rarePoolFor(['set1', 'set1-2', 'online-sensations', 'mejiro-estate'], [], at2));
            const catches = (p: string[]) => ad2.openers.filter((o) => p.includes(o.text)).map((o) => o.id);
            check('after dark 2: nothing found: no catch is open, and no catch redirects to its scene', [catches(await pool5()), (await pool5()).length], [[], ad.openers.length]);
            await rares.recordRareOpener(G2, 'n1', openers.specialById('after-dark.evilplan')!.text);
            await rares.recordRareOpener(G2, 'n1', openers.specialById('after-dark.cafeteria')!.text);
            check('after dark 2: a catch opens once its scene is found; the door needs all three', catches(await pool5()), ['after-dark-2.hole']);
            const only52 = () => rares.trainerPool(G2, 'n1', openers.rarePoolFor(['set1', 'set1-2', 'online-sensations', 'mejiro-estate', 'after-dark'], [], at2));
            check('after dark 2: with Set 5.1 off, no 5.1 line leaks in through a closed catch', await only52(), [openers.specialById('after-dark-2.hole')!.text]);
            for (const o of ad.openers) await rares.recordRareOpener(G2, 'n1', o.text);
            for (const o of ad2.openers.filter((x) => x.id !== finale.id && x.id !== 'after-dark-2.gate')) await rares.recordRareOpener(G2, 'n1', o.text);
            check('after dark 2: the finale stays closed until the last other line', (await only52()).includes(finale.text), false);
            await rares.recordRareOpener(G2, 'n1', openers.specialById('after-dark-2.gate')!.text);
            check('after dark 2: ...and opens with it', (await only52()).includes(finale.text), true);
            await prisma.rareOpenerHit.deleteMany({ where: { guildId: G2 } });
            const gate = openers.specialById('after-dark-2.gate')!;
            const rolledGate = openers.rollOutcome(gate, 0.5)!;
            check('grounded: the gate grounds you for 30 runs (+2%)', [rolledGate.grounded, openers.GROUNDED_CHANCE], [30, 0.02]);
            await rares.applyOutcome(G2, 'g1', gate.text, rolledGate);
            check('grounded: 30 runs saved; the After Dark sets count as off', [await rares.groundedLeft(G2, 'g1'), rares.groundedSettings({ disabledSets: ['set1'] }, 30).disabledSets, rares.groundedSettings({ disabledSets: ['set1'] }, 0).disabledSets], [30, ['set1', 'after-dark', 'after-dark-2', 'after-dark-3'], ['set1']]);
            await prisma.timerUserSettings.deleteMany({ where: { guildId: G2 } });
            const night = new Date('2026-12-23T14:00:00Z');
            const hole = openers.specialById('after-dark-2.hole')!.text;
            check('night shift: covers Set 5.2 too', [openers.nightWeighted([hole], night).length, openers.nightWeighted([hole], new Date('2026-12-23T03:00:00Z')).length], [3, 1]);
            const lp = await import('../src/lib/timer/livePanel');
            const n2 = lp.SCHEDULED_NOTICES.find((n) => n.key === '2026-12-23-after-dark-2');
            check('after dark 2: its notice is at 22:00 JST, no em dashes', [n2?.at.toISOString(), n2?.text.includes('\u2014')], ['2026-12-23T13:00:00.000Z', false]);
        }
        // Tracen After Dark, part 3 (owner, 2026-12-24): Set 5.3, The Tireless. A story: thirteen chapters, forced, in order.
        {
            const ad3 = openers.SPECIAL_SETS.find((x) => x.id === 'after-dark-3')!;
            const OPEN3 = openers.AFTER_DARK_3_OPENS;
            const before3 = new Date(OPEN3.getTime() - 60_000);
            const at3 = new Date(OPEN3.getTime() + 60_000);
            const G3 = `test-ad3-${Date.now()}`;
            const fm = await import('../src/lib/timer/forced');
            const finale = openers.specialById('after-dark-2.finale')!;
            check(
                'tireless: Set 5.3, thirteen chapters on Monday 2026-12-28 at 22:00 JST, one {user} each, no em dashes; a story, locked behind Night Check Report',
                [openers.setNumber(ad3), ad3.name, ad3.openers.length, OPEN3.toISOString(), ad3.openers.every((o) => o.opensAt === OPEN3), ad3.openers.every((o) => o.text.split('{user}').length === 2), ad3.openers.some((o) => o.text.includes('\u2014')), ad3.story, ad3.requires],
                ['5.3', 'Tracen After Dark: The Tireless', 13, '2026-12-28T13:00:00.000Z', true, true, false, true, 'after-dark-2.finale'],
            );
            check('tireless: the chapters in order', ad3.openers.map((o) => o.name), ['Luna-chan', 'Not Kaichou,', 'Teio Step', '...Just Rudolf.', 'The Light Left On,', '...at 3 AM,', '...Again.', 'Afterglow', 'The Night Watch', 'Haroharo', 'Rendezvous', 'One More Lap', 'Signatures']);
            // Owner, 2026-12-24: every word Neo Universe marks uses the Japanese brackets, never straight quotes.
            const neoLines = ad3.openers.flatMap((o) => o.text.split('\n')).filter((l) => l.startsWith('Neo:'));
            check('tireless: Neo Universe marks her words with the Japanese brackets only', [neoLines.length > 10, neoLines.some((l) => l.includes('"'))], [true, false]);
            check('tireless: no chapter is ever in a pool, before or after the launch', [openers.rarePoolFor([], [], before3), openers.rarePoolFor([], [], at3)].map((pool) => pool.filter((x) => ad3.openers.some((o) => o.text === x)).length), [0, 0]);
            const ctx3 = async (user: string, now: Date, disabledSets: string[] = []) => ({ guildId: G3, discordUserId: user, state: await rares.outcomeState(G3, user), lockedSets: await rares.lockedSetsFor(G3, user), disabledSets, now });
            check('tireless: nothing until Night Check Report is found', await fm.nextForcedPing(await ctx3('s1', at3)), null);
            await rares.recordRareOpener(G3, 's1', finale.text);
            check('tireless: the report found before the launch: the story waits, and the set is not announced', [await fm.nextForcedPing(await ctx3('s1', before3)), openers.setsUnlockedBy(finale.text, ['after-dark-3'], before3).length], [null, 0]);
            check('tireless: after the launch the report announces the set', openers.setsUnlockedBy(finale.text, ['after-dark-3'], at3).map((x) => x.id), ['after-dark-3']);
            const first = await fm.nextForcedPing(await ctx3('s1', at3));
            check('tireless: then the next ping is chapter one, forced, and it spares the boosts', [first?.source, first?.forced, first?.opener === ad3.openers[0]!.text, first?.sparesBoosts], ['story', true, true, true]);
            check('tireless: it waits while the set is off (or grounded: the After Dark sets count as off)', [await fm.nextForcedPing(await ctx3('s1', at3, ['after-dark-3'])), rares.groundedSettings({ disabledSets: [] as string[] }, 5).disabledSets.includes('after-dark-3')], [null, true]);
            // Every chapter in turn, each found before the next comes.
            const told: string[] = [];
            for (let i = 0; i < 20; i++) {
                const ping = await fm.nextForcedPing(await ctx3('s1', at3));
                if (!ping?.opener) break;
                told.push(openers.specialIdOf(ping.opener) ?? '?');
                await rares.recordRareOpener(G3, 's1', ping.opener);
            }
            check('tireless: thirteen pings in a row tell the story in order, then it ends', [told, await fm.nextForcedPing(await ctx3('s1', at3))], [ad3.openers.map((o) => o.id), null]);
            // A guarantee owed (a lesson, a guest) still comes first.
            await rares.recordRareOpener(G3, 's2', finale.text);
            await prisma.timerUserSettings.upsert({ where: { guildId_discordUserId: { guildId: G3, discordUserId: 's2' } }, create: { guildId: G3, discordUserId: 's2', guaranteedSpecialId: 'set1.curren', guaranteedInRuns: 1 }, update: {} });
            check('tireless: a guarantee owed fires before the story', (await fm.nextForcedPing(await ctx3('s2', at3)))?.source, 'guarantee');
            // The Tireless: +3% from 22:00 to 06:00 JST for a finisher, for good; nothing by day, nothing for anyone else.
            const { extraChances: ec3, boostsView: bv3 } = await import('../src/lib/timer/boosts');
            const us3 = await import('../src/lib/timer/userSettings');
            const night3 = new Date('2027-03-01T15:00:00Z');
            const day3 = new Date('2027-03-01T03:00:00Z');
            const tireless = async (user: string, now: Date) =>
                (await ec3(G3, user, { ...(await us3.getUserSettings(G3, user)), boosts: true }, [], false, ['x'], now)).filter((e) => e.label === openers.TIRELESS_BUFF.label).map((e) => e.chance);
            check('tireless: the buff is +3% at night for a finisher, months later too; not by day; not for others', [await tireless('s1', night3), await tireless('s1', day3), await tireless('s2', night3)], [[0.03], [], []]);
            const view3 = async (now: Date) => (await bv3(G3, 's1', now)).embeds[0]!.toJSON().description ?? '';
            check('tireless: the Boosts view lists it at night and says when it returns by day', [(await view3(night3)).includes('**+3%** The Tireless:'), (await view3(day3)).includes('-# The Tireless: +3% from 22:00 to 06:00 JST.')], [true, true]);
            const sig = openers.specialById('after-dark-3.signatures')!;
            check('tireless: the last chapter says so in its footer', openers.rollOutcome(sig, 0.5)?.footer, '-# The Tireless: from now on, +3% special chance between 22:00 and 06:00 JST. For good.');
            const glow = openers.specialById('after-dark-3.afterglow')!;
            check('tireless: the Tachyon clip is there and credited to its artist', [(await import('fs')).existsSync(openers.specialMediaPath(glow.text) ?? ''), glow.credit], [true, 'Video: <https://youtu.be/NJgILK00LH0>']);
            const lp3 = await import('../src/lib/timer/livePanel');
            const n3 = lp3.SCHEDULED_NOTICES.find((n) => n.key === '2026-12-28-after-dark-3');
            check('tireless: its notice is at 22:00 JST on Monday, no em dashes, no straight quotes', [n3?.at.toISOString(), n3?.text.includes('\u2014'), n3?.text.includes('"')], ['2026-12-28T13:00:00.000Z', false, false]);
            check('tireless: its notice ends with the role for finishing, right after Neo (owner, 2026-12-28)', [n3?.role?.key, n3?.text.endsWith('...Neo Universe will be waiting.'), n3?.role?.earlier], ['tireless', true, ['\n\nSee the night through to the end to earn {role}.']]);
            await prisma.rareOpenerHit.deleteMany({ where: { guildId: G3 } });
            await prisma.timerUserSettings.deleteMany({ where: { guildId: G3 } });
        }
        check('rainbow: the box takes the colour; plain pings stay orange', [(pb.pingBox({ text: 'x', accent: 0x123456 }).components[0]!.toJSON() as { accent_color?: number }).accent_color, (pb.pingBox({ text: 'x' }).components[0]!.toJSON() as { accent_color?: number }).accent_color], [0x123456, 0xf2a87a]);
        // 22:00 JST = 13:00 UTC; 06:00 JST = 21:00 UTC.
        const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 7, h, m));
        check('night shift: 22:00 to 06:00 JST', [openers.isNightShift(at(12, 59)), openers.isNightShift(at(13)), openers.isNightShift(at(20, 59)), openers.isNightShift(at(21))], [false, true, true, false]);
        const mixed = [ad.openers[0]!.text, openers.specialById('set1.tachyon')!.text];
        check('night shift: After Dark lines count three times in the pool at night (owner, 2026-12-28), once by day', [openers.NIGHT_SHIFT_WEIGHT, openers.nightWeighted(mixed, at(15)).length, openers.nightWeighted(mixed, at(15)).filter((t) => t === ad.openers[0]!.text).length, openers.nightWeighted(mixed, at(3)).length], [3, 4, 3, 2]);
        const OPEN2 = new Date('2026-12-08T03:00:00Z');
        check('pages: Set 4 sits between Set 3.5 and Set 5.1', [rares.pageOfSet('after-dark', OPEN2) - rares.pageOfSet('mejiro-estate', OPEN2)], [3]);
    }
    // Per-line boosts (owner, 2026-11-19): Ramonu's footwork boost (+5%, any Mejiro line) on a resting Estate is a ninth of it, on Ramonu only.
    {
        const footwork = openers.outcomeBoostByKey('mejiro.ramonu:footwork')!;
        await rares.grantOutcomeBoost(AG, AU, footwork);
        const { extraChances: ec } = await import('../src/lib/timer/boosts');
        const fw = (await ec(AG, AU, await usA.getUserSettings(AG, AU), [], false, [], new Date('2026-01-01T00:00:00Z'))).filter((e) => e.label?.startsWith('The Mejiro Estate: any Mejiro line'));
        check('per line: a resting Estate keeps a ninth of an Estate boost, on Ramonu', fw.map((e) => [Math.round(e.chance * 1e6) / 1e6, e.pool]), [[Math.round((0.05 / 9) * 1e6) / 1e6, [ramonu.text]]]);
        // A lesson owed holds Ramonu: the boost has nothing to land on, a hidden thing (owner, 2026-11-20): not shown.
        await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: AG, discordUserId: AU } }, data: { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 5 } });
        const heldView = (await (await import('../src/lib/timer/boosts')).boostsView(AG, AU, new Date('2026-01-01T00:00:00Z'))).embeds[0]!.toJSON().description ?? '';
        check('hidden: Ramonu held for a lesson, the footwork boost (nothing to land on) is not shown', heldView.includes('The Mejiro Estate: any Mejiro line'), false);
        await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: AG, discordUserId: AU } }, data: { guaranteedSpecialId: null, guaranteedInRuns: null } });
        await prisma.timerSpecialBoost.deleteMany({ where: { guildId: AG, discordUserId: AU } });
    }
    check('auto-off: a repeat find says nothing more', await rares.completionNotice(AG, AU, lastMain.text), null);
    const restPage = json(await rares.mySpecialsView(AG, AU, rares.pageOfSet('mejiro-estate', PRE), PRE));
    check('auto-off: the page says Resting, and so does its button', [restPage.embeds[0]!.description?.includes('Resting: every line found'), restPage.components[0]!.components[1]?.label], [true, 'The Mejiro Estate: Resting']);
    // Every extra found too: the set turns off.
    const extrasList = RARE_OPENERS.filter((o) => o.set === 'mejiro-estate' && o.extra);
    for (const o of extrasList.slice(0, -1)) await rares.recordRareOpener(AG, AU, o.text);
    // Owner, 2026-11-19: the Rehearsal is done only with Ramonu's Second Love; until then Ramonu stays and the extras are not finished.
    check('auto-off: every extra seen but no Second Love: no notice, Ramonu stays', [await rares.completionNotice(AG, AU, extrasList.at(-1)!.text), await rares.trainerPool(AG, AU, mejiroAll)], [null, [ramonu.text]]);
    await rares.recordRareOpener(AG, AU, extrasList.at(-1)!.text);
    await (await import('../src/lib/timer/rewards')).grantSecondLove(null, AG, AU);
    const done2 = await rares.completionNotice(AG, AU, openers.specialById('mejiro.rehearsal')!.text);
    check('auto-off: the Rehearsal won with the role completes everything: the extras notice', done2?.line, 'Congratulations on finishing the extras in The Mejiro Estate! The extras have been disabled, but you can re-enable them anytime.');
    await done2!.record();
    check('auto-off: the set is off for them', (await usA.getUserSettings(AG, AU)).disabledSets, ['mejiro-estate']);
    await usA.toggleSetting(AG, AU, 'set:mejiro-estate');
    const after = await usA.getUserSettings(AG, AU);
    check('auto-off: they can turn it back on, and it stays on (kept)', [after.disabledSets, after.autoOffSets?.includes('mejiro-estate:kept'), await rares.completionNotice(AG, AU, lastMain.text)], [[], true, null]);
    check('auto-off: once kept, nothing rests', rares.restingLines('mejiro-estate', await rares.foundSpecialIds(AG, AU), after.autoOffSets ?? []), []);
    // Resting, then woken by the button without turning the set off.
    const WG = `${AG}-wake`;
    for (const o of mejiroMain) await rares.recordRareOpener(WG, AU, o.text);
    await (await rares.completionNotice(WG, AU, lastMain.text))!.record();
    await usA.toggleSetting(WG, AU, 'set:mejiro-estate');
    const woke = await usA.getUserSettings(WG, AU);
    check('auto-off: pressing Resting wakes the lines and leaves the set on', [woke.disabledSets, rares.isResting('mejiro-estate', woke.autoOffSets ?? [])], [[], false]);
    // A set without extras turns off at once.
    const OGx = `${AG}-set1`;
    const set1Lines = RARE_OPENERS.filter((o) => o.set === 'set1');
    for (const o of set1Lines.slice(0, -1)) await rares.recordRareOpener(OGx, AU, o.text);
    const set1Done = await rares.completionNotice(OGx, AU, set1Lines.at(-1)!.text);
    await rares.recordRareOpener(OGx, AU, set1Lines.at(-1)!.text);
    await set1Done!.record();
    check('auto-off: a set without extras turns off when complete', [set1Done?.line === 'Congratulations on finishing Lobby Loungers 1! The set has been disabled, but you can re-enable it anytime.', (await usA.getUserSettings(OGx, AU)).disabledSets], [true, ['set1']]);

    // Counts and completion: guests never count, but score.
    const GB = `${GG}-board`;
    for (const t of nine) await rares.recordRareOpener(GB, 'g-all', t);
    for (const t of [...guestTexts, guestTexts[0]!]) await rares.recordRareOpener(GB, 'g-all', t);
    for (const t of [...nine.slice(0, 8), ...guestTexts]) await rares.recordRareOpener(GB, 'g-eight', t);
    const gb = await rares.specialsBoard(GB, 15, POST);
    check('guests: not in the set\'s completion or found count, but 15 new and 3 repeat', gb.rows.map((r) => [r.discordUserId, r.setsComplete, r.found, r.points]), [['g-all', 1, 9, 14 * 15 + 3 + 100], ['g-eight', 0, 8, 13 * 15]]);
    check('guests: not in the board\'s special count', gb.specialCount, RARE_OPENERS.filter((o) => !o.extra && !o.guest && isOpenAt(o, POST)).length + 13);
    const gEight = json(rares.specialsView(await rares.rareTally(GB, 'g-eight'), rares.pageOfSet('mejiro-estate', PRE) + 1, { lockedSets: [], disabledSets: [], boosts: [], boostsOn: true }, PRE));
    const gNames = gEight.embeds[0]!.fields?.[0]?.value.split('\n') ?? [];
    check('page: Set 3.5 lists the Rehearsal then the guests, counted on their own, never in the overall total', [gEight.embeds[0]!.title, gEight.embeds[0]!.description?.startsWith('**Set 3.5: The Mejiro Estate Extras** (5 of 6)'), gNames], [
        `Your specials: 8 of ${RARE_OPENERS.filter((o) => !o.extra && isOpenAt(o, PRE)).length}`,
        true,
        ['???', ...guests.map((g) => g.name)],
    ]);
    const gNone = json(rares.specialsView(await rares.rareTally(GB, 'nobody'), rares.pageOfSet('mejiro-estate', PRE) + 1, { lockedSets: [], disabledSets: [], boosts: [], boostsOn: true }, PRE));
    check('page: ??? until found, on Set 3.5', gNone.embeds[0]!.fields?.[0]?.value.split('\n') ?? [], ['???', '???', '???', '???', '???', '???']);
    const gOpts = gEight.components[1]?.components[0]?.options?.map((o) => [o.label, o.value]) ?? [];
    check('read menu: found guests can be read, from Set 3.5', [gOpts, (await rares.readSpecial(GB, 'g-eight', 'guest.teio'))?.text, await rares.readSpecial(GB, 'nobody', 'guest.teio')], [guests.map((g) => [g.name, g.id]), openers.fillOpener(openers.specialById('guest.teio')!.text, 'g-eight'), null]);
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: { in: [GG, GB] } } });
    await prisma.timerUserSettings.deleteMany({ where: { guildId: GG } });
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: { in: [OG, CB] } } });
    await prisma.timerSpecialBoost.deleteMany({ where: { guildId: OG } });
    await prisma.timerUserSettings.deleteMany({ where: { guildId: OG } });
    await prisma.timerSettings.deleteMany({ where: { guildId: OG } });

    // Reminder lines: none repeats within 4 pings in a row.
    check('reminders: 20 lines, each naming the trainer', [PING_OPENERS.length, PING_OPENERS.every((o) => o.includes('{user}'))], [20, true]);
    const NR = `test-norepeat-${Date.now()}`;
    for (const o of PING_OPENERS.slice(0, 5)) await rares.rememberCommon(NR, 'n1', o);
    check('reminders: the latest 3 are remembered, newest last', await rares.recentCommons(NR, 'n1'), PING_OPENERS.slice(2, 5));
    const allowed = openers.commonsFor(await rares.recentCommons(NR, 'n1'));
    check('reminders: those 3 are left out of the next pick', [allowed.length, PING_OPENERS.slice(2, 5).some((o) => allowed.includes(o))], [PING_OPENERS.length - 3, false]);
    const picks = new Set<string>();
    for (let k = 0; k < 2000; k += 1) picks.add(await rares.chooseOpener(NR, 'n1', P + ((1 - P) * k) / 2000, [], [], allowed));
    check('reminders: a common roll never lands on a recent line, and covers all the others', [PING_OPENERS.slice(2, 5).some((o) => picks.has(o)), [...picks].filter((o) => !rares.isRareOpener(o)).length], [false, PING_OPENERS.length - 3]);
    check('reminders: with nothing recent, all are allowed', openers.commonsFor([]).length, PING_OPENERS.length);
    await prisma.timerUserSettings.deleteMany({ where: { guildId: NR } });

    // Media: #ChuChuChallenge posts its video; the file is in the repo; plain lines post nothing.
    const fs = await import('fs');
    const chu = RARE_OPENERS.find((o) => o.id === 'os.chu')!;
    const chuMedia = openers.specialMediaPath(chu.text);
    check('media: #ChuChuChallenge has its video, and the file exists', [chuMedia?.endsWith('chu-chu-challenge.mp4'), chuMedia ? fs.existsSync(chuMedia) : false], [true, true]);
    check('media: under Discord\'s 10 MB upload limit', chuMedia ? fs.statSync(chuMedia).size < 10 * 1024 * 1024 : false, true);
    // The one link inside a text is the owner's own (Set 5.3, The Light Left On: a reference, not media the bot posts).
    check('credit: each video or picture is credited in its own field (#ChuChuChallenge, the photograph, Teio\'s pose), never in the text', [RARE_OPENERS.filter((o) => o.credit).map((o) => [o.id, o.credit]), RARE_OPENERS.filter((o) => /youtu\.?be/.test(o.text)).map((o) => o.id)], [[['os.chu', 'Video: <https://youtu.be/hJ78i-6uwGM>'], ['mejiro.photo', 'Art: <https://x.com/mokumoku_warabi/status/1783425000428757341>'], ['guest.teio', 'Video: <https://youtube.com/shorts/l-8i2u6T4CM>'], ['after-dark.getinthecar', 'Video: <https://x.com/TheSafeAnnaAnon/status/2053956931832926545>'], ['after-dark-3.afterglow', 'Video: <https://youtu.be/NJgILK00LH0>']], ['after-dark-3.lightlefton']]);
    const teioMedia = openers.specialMediaPath(openers.specialById('guest.teio')!.text);
    check('media: Teio\'s pose clip exists, under 10 MB', [teioMedia?.endsWith('halloween-pose.mp4'), teioMedia ? fs.existsSync(teioMedia) : false, teioMedia ? fs.statSync(teioMedia).size < 10 * 1024 * 1024 : false], [true, true, true]);
    // The media box: main text, subtext, media, credit under it, then the extras.
    const { pingBox, splitSubtext } = await import('../src/lib/timer/pingBox');
    check('box: a line splits into main text and its -# subtext', [splitSubtext('Hi {user}!\n-# Footer one.').main, splitSubtext('Hi {user}!\n-# Footer one.').sub], ['Hi {user}!', '-# Footer one.']);
    const box = pingBox({ text: openers.fillOpener(chu.text, 'u1'), mediaPath: chuMedia!, credit: chu.credit, extraLines: ['**Milestone!** That makes run #**25**!'] });
    const boxJson = box.components[0]!.toJSON() as { components: { type: number; content?: string; items?: { media: { url: string } }[] }[] };
    check('box: main, subtext, media, credit, divider, extras (in that order)', boxJson.components.map((c) => c.type), [10, 10, 12, 10, 14, 10]);
    check('box: the mention is in the main text, the credit under the media', [boxJson.components[0]!.content?.startsWith('<@u1>-chan!'), boxJson.components[1]!.content?.startsWith('-# As #Revenge'), boxJson.components[2]!.items?.[0]?.media.url, boxJson.components[3]!.content], [true, true, 'attachment://chu-chu-challenge.mp4', '-# Video: <https://youtu.be/hJ78i-6uwGM>']);
    check('box: sent as Components V2 with the file attached', [(box.flags & 32768) === 32768, box.files.length], [true, 1]);
    const readBox = pingBox({ heading: chu.name, text: chu.text, mediaPath: chuMedia!, credit: chu.credit }).components[0]!.toJSON() as { components: { type: number; content?: string }[] };
    check('box: the read view adds the name on top and no extras', [readBox.components[0]!.content, readBox.components.at(-1)!.content], ['### #ChuChuChallenge', '-# Video: <https://youtu.be/hJ78i-6uwGM>']);
    // Plain lines are boxes too: just the line, then the extras; nothing attached.
    const plainBox = pingBox({ text: openers.fillOpener(PING_OPENERS[0]!, 'u1'), mediaPath: openers.specialMediaPath(PING_OPENERS[0]!), extraLines: ['**Milestone!** That makes run #**25**!'] });
    const plainBoxJson = plainBox.components[0]!.toJSON() as { components: { type: number; content?: string }[] };
    check('box: a plain reminder is a box too: line, divider, extras, no file', [plainBoxJson.components.map((c) => c.type), plainBox.files.length, (plainBox.flags & 32768) === 32768], [[10, 14, 10], 0, true]);
    // Owner, 2026-12-28: a "---" right before the subtext draws a divider above it.
    const finale = openers.SPECIAL_SETS.flatMap((s) => s.openers).find((o) => o.id === 'after-dark-2.finale')!;
    const finaleJson = pingBox({ text: openers.fillOpener(finale.text, 'u1') }).components[0]!.toJSON() as { components: { type: number; content?: string }[] };
    check('box: Night Check Report is the report, a divider, the paw in normal text, then "To be continued" small', [finaleJson.components.map((c) => c.type), finaleJson.components[0]!.content?.endsWith('Lights out, everyone.'), finaleJson.components[2]!.content?.startsWith('As you are about to head to bed'), finaleJson.components[3]!.content], [[10, 14, 10, 10], true, true, '-# (To be continued.)']);
    check('box: a "---" right before the subtext draws a divider above it', (pingBox({ text: 'Hi!\n---\n-# Footer.' }).components[0]!.toJSON() as { components: { type: number }[] }).components.map((c) => c.type), [10, 14, 10]);
    check('box: no "---" is left as text anywhere in it', finaleJson.components.some((c) => c.content?.includes('---')), false);
    check('box: a subtext with no "---" before it gets no divider', (pingBox({ text: 'Hi!\n-# Footer.' }).components[0]!.toJSON() as { components: { type: number }[] }).components.map((c) => c.type), [10, 10]);
    check('box: with no extras, no divider', (pingBox({ text: 'Hi <@u1>!' }).components[0]!.toJSON() as { components: unknown[] }).components.length, 1);
    const scheduler = await import('../src/lib/timer/scheduler');
    const sum = { milestone: 25, totalRuns: 25, currentStreakDays: 4, newLongestStreak: false, firstOfDay: true } as Parameters<typeof scheduler.pingExtraLines>[0];
    check('box: the extras are the text ping minus its opener', scheduler.buildPingContent('u1', sum, 0, null, Math.random, PING_OPENERS[0]!).split('\n').slice(1), scheduler.pingExtraLines(sum, 0, null));
    check('media: a line without media posts none', [openers.specialMediaPath(RARE_OPENERS[0]!.text), openers.specialMediaPath(PING_OPENERS[0]!)], [null, null]);
    check('chu: grants the collab boost like Loves, and is in its pool like every line', [openers.boostOf(chu.text)?.boost, openers.boostPool('online-sensations', 'collab').includes(chu.text)], [{ tag: 'collab', chance: 0.04, runs: 50 }, true]);
    check('chu: one {user}, and {set_name} fills in', [chu.text.split('{user}').length - 1, openers.fillOpener(chu.text, 'u1').includes('an entry in #OnlineSensations.')], [1, true]);

    // The live board's Today card shows as many trainers as fit beside the week.
    const live = await import('../src/lib/image/renderTimerLeaderboard');
    check('today: 8 fit beside a full week, at least 5 beside a short one', [live.liveDayFit(10, true), live.liveDayFit(10, false), live.liveDayFit(3, true), live.liveDayFit(0, false)], [8, 8, 5, 5]);
    const mkBoard = (n: number) => ({ period: 'thisweek' as const, week: '2026-11-02', rows: Array.from({ length: n }, (_, i) => ({ discordUserId: `t${i}`, runs: 50 - i, minutes: 0 })), totalRuns: 100, trainers: n });
    const liveInfo = { topRoleName: 'A', secondRoleName: 'B', dayLabel: 'Sun Nov 8', updatedLabel: '12:00 JST' };
    const sizeOf = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
    const withFive = await live.renderLiveBoard(mkBoard(10), mkBoard(5), new Map(), liveInfo);
    const withTwelve = await live.renderLiveBoard(mkBoard(10), mkBoard(12), new Map(), liveInfo);
    check('today: filling to 8 does not make the image taller', sizeOf(withTwelve), sizeOf(withFive));

    // Settings: DM me too, early riser, boosts, special sets.
    const us = await import('../src/lib/timer/userSettings');
    const SG = `test-usettings-${Date.now()}`;
    check('settings: defaults', await us.getUserSettings(SG, 'u1'), { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [], autoOffSets: [] });
    check('settings: default run and ping times', [us.runMinutes(await us.getUserSettings(SG, 'u1')), us.pingMinutes(await us.getUserSettings(SG, 'u1'))], [50, 5]);
    await us.toggleSetting(SG, 'u1', 'dm');
    await us.toggleSetting(SG, 'u1', 'early');
    const on = await us.toggleSetting(SG, 'u1', 'set:set1');
    check('settings: each toggle flips', on, { dmPing: true, earlyRiser: true, boosts: true, disabledSets: ['set1'], autoOffSets: [] });
    check('settings: boosts flip off and back', [(await us.toggleSetting(SG, 'u1', 'boosts')).boosts, (await us.toggleSetting(SG, 'u1', 'boosts')).boosts], [false, true]);
    check('settings: early riser runs 49 and clears in 4', [us.runMinutes(on), us.pingMinutes(on)], [49, 4]);
    check('settings: an unknown set is ignored', (await us.toggleSetting(SG, 'u1', 'set:nope')).disabledSets, ['set1']);
    check('settings: a set flips back on', (await us.toggleSetting(SG, 'u1', 'set:set1')).disabledSets, []);
    const view = JSON.stringify(us.settingsView(on));
    check('settings: the screen shows each setting\'s state', [view.includes('DM Me Too: On'), view.includes('Early Riser: On'), view.includes('Boosts: On')], [true, true, true]);
    check('settings: sets are not on this screen any more', [view.includes('Lobby Loungers 1:'), us.settingsView(on).components.length], [false, 1]);
    await prisma.timerUserSettings.deleteMany({ where: { guildId: SG } });
    const { BUTTON_SETTINGS } = await import('../src/lib/timer/panel');
    check('panel: has the Settings button', panelJson.includes(BUTTON_SETTINGS) || JSON.stringify(buildPanel([], { runsToday: 0, topToday: null } as never)).includes(BUTTON_SETTINGS), true);
    await prisma.rareOpenerHit.deleteMany({ where: { guildId: RG } });
    const full = buildPingContent('u1', { milestone: 25, newLongestStreak: true, currentStreakDays: 7, firstOfDay: true, totalRuns: 25 } as never, 600, 'role-25', () => P);
    check('ping: every celebration on its own bold-led line', full.split('\n'), [
        PING_OPENERS[0]!.replace('{user}', '<@u1>'),
        '*Apologies! This run ended about 10 minutes ago while I was offline. It still counts!*',
        '**Milestone!** That makes run #**25**!',
        '**Record!** A new personal best: **7 days** in a row!',
        '**Promotion!** **25 runs** reached, and <@&role-25> is yours!',
    ]);
    check('ping: a plain run is just the opener', buildPingContent('u1', { milestone: null, newLongestStreak: false, currentStreakDays: 1, firstOfDay: false, totalRuns: 3 } as never, 0, null, () => 0.5), PING_OPENERS[Math.floor(((0.5 - P) / (1 - P)) * PING_OPENERS.length)]!.replace('{user}', '<@u1>'));
    check('ping: an ongoing streak, first run of the day', buildPingContent('u1', { milestone: null, newLongestStreak: false, currentStreakDays: 4, firstOfDay: true, totalRuns: 9 } as never, 0, null, () => 0.5).split('\n')[1], '**Persistence!** **4 days** straight! Keep it going!');

    // ─── Fuku-chan's Fortune Tent (owner, 2026-11-15) ───────────────────────
    {
        const fortune = await import('../src/lib/timer/fortune');
        const boostsMod = await import('../src/lib/timer/boosts');
        const usF = await import('../src/lib/timer/userSettings');
        const fs = await import('fs');
        const FG = `test-fortune-${Date.now()}`;
        const BEFORE = new Date('2026-11-22T14:59:00Z');
        const OPEN = new Date('2026-11-23T03:00:00Z'); // Monday noon JST, after the opening
        const fuku = openers.specialById('set1-2.fukukitaru')!;
        const machi = openers.specialById('set1.matikane')!;
        const cleanF = async () => {
            await prisma.rareOpenerHit.deleteMany({ where: { guildId: FG } });
            await prisma.timerUserSettings.deleteMany({ where: { guildId: FG } });
            await prisma.timerFortuneDraw.deleteMany({ where: { guildId: FG } });
        };
        await cleanF();

        // The gate.
        check('tent: opens Monday 00:00 JST, Nov 23 (2026-11-22T15:00Z)', [fortune.TENT_OPENS.toISOString(), fortune.tentIsOpen(BEFORE), fortune.tentIsOpen(fortune.TENT_OPENS)], ['2026-11-22T15:00:00.000Z', false, true]);
        check('fukukitaru: a Lobby Loungers 2 special (Set 1.2), named Matikanefukukitaru', [fuku.set, fuku.name, fuku.extra ?? false], ['set1-2', 'Matikanefukukitaru', false]);
        check('fukukitaru: her line is the doc\'s, one {user}', [fuku.text.startsWith('Mumu...! {user}-san'), fuku.text.split('{user}').length - 1], [true, 1]);
        check('fukukitaru: in no pool before the opening, in the pool from it', [openers.rarePoolFor([], [], BEFORE).includes(fuku.text), openers.rarePoolFor([], [], fortune.TENT_OPENS).includes(fuku.text), openers.setLinesPool('set1-2', BEFORE).includes(fuku.text), openers.setLinesPool('set1-2', OPEN).includes(fuku.text)], [false, true, false, true]);
        // Hidden everywhere players can see until she opens (owner): pages, "N of M", the board's count.
        await rares.recordRareOpener(FG, 'h1', fuku.text); // as if found early (cannot happen; proves the hiding)
        const hv = async (now: Date, mine: boolean) => {
            // Set 1.2's page: Machitan before the opening, both Matikanes after.
            const pg = rares.pageOfSet('set1', now) + 1;
            const v = mine ? await rares.mySpecialsView(FG, 'h1', pg, now) : rares.specialsView(await rares.rareTally(FG), pg, undefined, now);
            const e = v.embeds[0]!.toJSON();
            return [e.title, e.description?.split(' found')[0], (e.fields?.[0]?.value ?? '').includes('Matikanefukukitaru'), (e.fields?.[0]?.value ?? '').split('\n').length];
        };
        // Lines open by the tent's week (later sets, e.g. After Dark from 2026-12-07, are not).
        const nAll = RARE_OPENERS.filter((o) => !o.extra && openers.isOpenAt(o, OPEN)).length;
        check('hidden: her row and counts, before and after the opening (personal)', [await hv(BEFORE, true), await hv(OPEN, true)], [
            [`Your specials: 0 of ${nAll - 1}`, '**Set 1.2: Lobby Loungers 2** (0 of 1)', false, 1],
            [`Your specials: 1 of ${nAll + 13}`, '**Set 1.2: Lobby Loungers 2** (1 of 2)', true, 2],
        ]);
        check('hidden: the same on the server list', [(await hv(BEFORE, false))[0], (await hv(BEFORE, false))[2], (await hv(OPEN, false))[0], (await hv(OPEN, false))[2]], [`Specials found: 0 of ${nAll - 1}`, false, `Specials found: 1 of ${nAll + 13}`, true]);
        const hb = async (now: Date) => { const b = await rares.specialsBoard(FG, 15, now); return [b.specialCount, b.rows.find((r) => r.discordUserId === 'h1')?.found ?? 0]; };
        check('hidden: the board\'s special count and finds', [await hb(BEFORE), await hb(OPEN)], [[nAll - 1, 0], [nAll + 13, 1]]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: FG, discordUserId: 'h1' } });
        // Set 1 stays complete when she opens (owner, 2026-11-22: she is in Set 1.2, which does not count yet).
        const LBF = `${FG}-board`;
        for (const o of openers.SPECIAL_SETS[0]!.openers.filter((x) => x.id !== fuku.id)) await rares.recordRareOpener(LBF, 'c1', o.text);
        check('fukukitaru: Set 1 counts as complete before and after the opening', [(await rares.specialsBoard(LBF, 15, BEFORE)).rows[0]?.setsComplete, (await rares.specialsBoard(LBF, 15, OPEN)).rows[0]?.setsComplete], [1, 1]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: LBF } });

        // The unlock: both Matikanes, and the tent open.
        await rares.recordRareOpener(FG, 't1', machi.text);
        check('unlock: Machitan alone is not enough', [await fortune.hasTent(FG, 't1', OPEN), await fortune.tentUnlockNotice(FG, 't1', PING_OPENERS[0]!, OPEN)], [false, null]);
        check('unlock: no unlock before the opening, even on Fuku\'s ping', [await fortune.tentUnlockNotice(FG, 't1', fuku.text, BEFORE)], [null]);
        const completing = await fortune.tentUnlockNotice(FG, 't1', fuku.text, OPEN);
        check('unlock: the ping that completes the pair says so', completing?.line, "**Congrats!** Fuku-chan's Fortune Tent unlocked!");
        const { pingExtraLines: pel } = await import('../src/lib/timer/scheduler');
        check('unlock: a Congrats line like a set unlock', pel({ milestone: null, newLongestStreak: false, currentStreakDays: 1, firstOfDay: false, totalRuns: 3 } as never, 0, null, [], [completing!.line]), ["**Congrats!** Fuku-chan's Fortune Tent unlocked!"]);
        await rares.recordRareOpener(FG, 't1', fuku.text);
        await completing!.record();
        // The tent itself (button, draws) waits for the intro (owner, 2026-11-22).
        check('unlock: once only; no tent until the intro is shown', [await fortune.tentUnlockNotice(FG, 't1', PING_OPENERS[0]!, OPEN), await fortune.hasTent(FG, 't1', OPEN), await fortune.hasTent(FG, 't1', BEFORE)], [null, false, false]);
        // A trainer with both before the opening: the line on their first ping after it.
        await rares.recordRareOpener(FG, 't2', machi.text);
        await rares.recordRareOpener(FG, 't2', fuku.text);
        check('unlock: had both already: the line on the first ping after the opening, on any line', [await fortune.tentUnlockNotice(FG, 't2', PING_OPENERS[3]!, BEFORE), (await fortune.tentUnlockNotice(FG, 't2', PING_OPENERS[3]!, OPEN))?.line], [null, fortune.TENT_UNLOCK_LINE]);

        // The introduction: the next run's ping, behind a due guarantee, once ever.
        check('intro: owed after the unlock ping, not before', [await fortune.tentIntroDue(FG, 't2', false, OPEN), await fortune.tentIntroDue(FG, 't1', false, OPEN), await fortune.tentIntroDue(FG, 't1', false, BEFORE)], [false, true, false]);
        check('intro: a due guarantee (Rehearsal, a Helios guest) wins; the intro waits', await fortune.tentIntroDue(FG, 't1', true, OPEN), false);
        await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: FG, discordUserId: 't1' } }, data: { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 1 } });
        const st = await rares.outcomeState(FG, 't1');
        check('intro: the guarantee check is guaranteedOpener (due at 1 run)', [rares.guaranteedOpener(st, []) !== undefined, rares.guaranteedOpener({ ...st, guaranteedInRuns: 3 }, [], [])], [true, undefined]);
        check('intro: still owed while it waits', await fortune.tentIntroDue(FG, 't1', false, OPEN), true);
        const intro = fortune.tentIntroText('t1').split('\n');
        check('intro: four speakers, then the -# line, the mention once', [intro.length, intro.map((l) => l.split(':')[0]), intro[4]!.startsWith("-# Fuku-chan's Fortune Tent is open"), fortune.TENT_INTRO.split('{user}').length - 1, intro.join('\n').includes('<@t1>')], [5, ['Machitan', 'Fuku', 'Machitan', 'Fuku', "-# Fuku-chan's Fortune Tent is open"], true, 1, true]);
        check('intro: not a special (no find, not in Specials)', rares.isRareOpener(fortune.TENT_INTRO), false);
        await fortune.tentIntroShown(FG, 't1');
        check('gate: the tent opens once the intro is shown', await fortune.hasTent(FG, 't1', OPEN), true);
        // Forced pings (forced.ts, owner 2026-11-22): every source is forced; a guarantee beats the intro; the intro is a scene.
        {
            const forcedMod = await import('../src/lib/timer/forced');
            check('forced: every source is marked forced, priorities unique, guarantee first', [forcedMod.FORCED_SOURCES.every((x) => x.forced === true), new Set(forcedMod.FORCED_SOURCES.map((x) => x.priority)).size === forcedMod.FORCED_SOURCES.length, [...forcedMod.FORCED_SOURCES].sort((a, b) => a.priority - b.priority).map((x) => x.id)], [true, true, ['guarantee', 'story', 'tent-intro']]);
            const FU = 'forced-u';
            await prisma.timerUserSettings.create({ data: { guildId: FG, discordUserId: FU, tentIntroOwed: true, tentUnlocked: true, guaranteedSpecialId: 'set1.matikane', guaranteedInRuns: 1 } });
            const ctx = async () => ({ guildId: FG, discordUserId: FU, state: await rares.outcomeState(FG, FU), lockedSets: [] as string[], now: OPEN });
            const both = await forcedMod.nextForcedPing(await ctx());
            check('forced: both due, the guarantee fires (a special); the intro waits', [both?.source, both?.opener === machi.text, both?.text], ['guarantee', true, undefined]);
            await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: FG, discordUserId: FU } }, data: { guaranteedSpecialId: null, guaranteedInRuns: null } });
            const introOnly = await forcedMod.nextForcedPing(await ctx());
            check('forced: then the intro, a scene (no special), with the mention', [introOnly?.source, introOnly?.opener, introOnly?.text?.includes(`<@${FU}>`)], ['tent-intro', undefined, true]);
            await introOnly!.shown!();
            check('forced: nothing once shown', await forcedMod.nextForcedPing(await ctx()), null);
            await prisma.timerUserSettings.deleteMany({ where: { guildId: FG, discordUserId: FU } });
        }
        // t2 (had both before the opening): their unlock ping, then their intro.
        await (await fortune.tentUnlockNotice(FG, 't2', PING_OPENERS[3]!, OPEN))!.record();
        check('gate: t2 has no Fortune button until the intro', await fortune.hasTent(FG, 't2', OPEN), false);
        await fortune.tentIntroShown(FG, 't2');
        check('intro: once only', [await fortune.tentIntroDue(FG, 't1', false, OPEN), (await prisma.timerUserSettings.findUnique({ where: { guildId_discordUserId: { guildId: FG, discordUserId: 't1' } } }))?.tentUnlocked], [false, true]);
        await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: FG, discordUserId: 't1' } }, data: { guaranteedSpecialId: null, guaranteedInRuns: null } });

        // The tiers: weights 1, 4, 15, 25, 25, 20, 10 (never shown).
        const T = fortune.FORTUNE_TIERS;
        check('tiers: chances and weights', T.map((t) => [t.id, t.delta, t.weight]), [['oracle', 0.05, 1], ['super', 0.03, 4], ['great', 0.02, 15], ['blessing', 0.01, 25], ['small', 0.005, 25], ['curse', -0.01, 20], ['great-curse', -0.02, 10]]);
        check('tiers: the rolls map in order', [0, 0.0099, 0.01, 0.0499, 0.05, 0.1999, 0.2, 0.4499, 0.45, 0.6999, 0.7, 0.8999, 0.9, 0.9999].map((r) => fortune.tierForRoll(r).id), ['oracle', 'oracle', 'super', 'super', 'great', 'great', 'blessing', 'blessing', 'small', 'small', 'curse', 'curse', 'great-curse', 'great-curse']);
        const tierCounts = new Map<string, number>();
        for (let k = 0; k < 10000; k += 1) tierCounts.set(fortune.tierForRoll(k / 10000).id, (tierCounts.get(fortune.tierForRoll(k / 10000).id) ?? 0) + 1);
        check('tiers: a sweep matches the weights exactly', T.map((t) => tierCounts.get(t.id)), [100, 400, 1500, 2500, 2500, 2000, 1000]);
        check('tiers: lines per tier (大凶 has Air Groove too)', T.map((t) => t.lines.length), [1, 1, 2, 3, 2, 2, 2]);
        check('tiers: headings and effects, Japanese intact', T.map((t) => t.heading), ["Shiraoki-sama's Oracle", '超吉 Super blessing', '大吉 Great blessing', '吉 Blessing', '小吉 Small blessing', '凶 Curse', '大凶 Great curse']);
        const all13 = T.flatMap((t) => t.lines);
        check('lines: 13, unique ids, each exactly one {user}', [all13.length, new Set(all13.map((l) => l.id)).size, all13.every((l) => l.text.split('{user}').length === 2)], [13, 13, true]);
        // Verbatim: every line (and heading, effect, intro) is in the design doc, except Air Groove's (the owner's final copy).
        const doc = fs.readFileSync('docs/special-sets/fortune-tent.md', 'utf8');
        const inDoc = (t: string) => t.split('\n').every((l) => doc.includes(l));
        check('lines: verbatim from the doc', [all13.filter((l) => l.id !== 'great-curse.groove').every((l) => inDoc(l.text)), T.every((t) => doc.includes(`### ${t.heading}`) && doc.includes(t.effect)), inDoc(fortune.TENT_INTRO), doc.includes(fortune.TENT_UNLOCK_LINE), doc.includes(fuku.text)], [true, true, true, true, true]);
        check('lines: Air Groove\'s, the owner\'s final copy', fortune.fortuneTier('great-curse')!.lines[1]!.text, [
            'Fuku: "D-daikyou... {user}-san, it\'s a GREAT curse, and the black cat is back, and–"',
            'Groove: "Mattaku. What is this racket outside the student council room? ...Fukukitaru. It is a cat. Not the end of the world."',
            'Groove: "...Still. Kisama, take this. A Shigaraki tanuki. Fukukitaru insisted it would bring luck, and I am in no mood to argue with a crystal ball. Just in case."',
            'Fuku: "Air Groove-san... you kept it all this time?!"',
            'Machitan: "Ei, ei, mun! ...It\'s still a great curse though, isn\'t it."',
            'Groove: "Yes. But perhaps a smaller one."',
        ].join('\n'));
        const great = fortune.fortuneTier('great')!;
        const oracle = fortune.fortuneTier('oracle')!;
        check('lines: never the previous line; a one-line tier may repeat', [fortune.lineForRoll(great, 0, 'great.tea').id, fortune.lineForRoll(great, 0.99, 'great.tea').id, fortune.lineForRoll(great, 0, null).id, fortune.lineForRoll(great, 0.99, null).id, fortune.lineForRoll(oracle, 0.5, 'oracle.sky').id], ['great.taiki', 'great.taiki', 'great.tea', 'great.taiki', 'oracle.sky']);

        // The draw: once per JST day.
        const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]!; };
        check('draw: none without the tent, or before it opens', [await fortune.drawFortune(FG, 'nobody', OPEN), await fortune.drawFortune(FG, 't1', BEFORE)], [null, null]);
        const d1 = await fortune.drawFortune(FG, 't1', OPEN, seq(0.1, 0)); // 大吉, first line
        check('draw: the first of the day', [d1?.fresh, d1?.draw.tier.id, d1?.draw.line.id], [true, 'great', 'great.tea']);
        const d1b = await fortune.drawFortune(FG, 't1', new Date('2026-11-23T14:59:00Z'), seq(0.95, 0));
        check('draw: once a day: the same draw back until the reset', [d1b?.fresh, d1b?.draw.line.id, await prisma.timerFortuneDraw.count({ where: { guildId: FG, discordUserId: 't1' } })], [false, 'great.tea', 1]);
        const view = (await boostsMod.boostsView(FG, 't1', OPEN)).components[0]!.toJSON() as { components: { custom_id: string; label: string; disabled?: boolean }[] };
        check('draw: the button reads "Drawn today", greyed out', view.components.map((c) => [c.custom_id, c.label, c.disabled ?? false]), [['timer:boosts:toggle', 'Boosts: On', false], [fortune.FORTUNE_BUTTON_ID, 'Drawn today', true]]);
        const fresh = (await boostsMod.boostsView(FG, 't2', OPEN)).components[0]!.toJSON() as { components: { label: string; disabled?: boolean }[] };
        const none = (await boostsMod.boostsView(FG, 'nobody', OPEN)).components[0]!.toJSON() as { components: unknown[] };
        const early = (await boostsMod.boostsView(FG, 't1', BEFORE)).components[0]!.toJSON() as { components: unknown[] };
        check('draw: "Fortune" before drawing; no button without the tent, or before it opens', [fresh.components[1]?.label, fresh.components[1]?.disabled ?? false, none.components.length, early.components.length], ['Fortune', false, 1, 1]);
        const NEXT_DAY = new Date('2026-11-23T15:00:00Z'); // Tuesday 00:00 JST
        const d2 = await fortune.drawFortune(FG, 't1', NEXT_DAY, seq(0.1, 0));
        check('draw: a new one after midnight JST, never the previous line', [d2?.fresh, d2?.draw.tier.id, d2?.draw.line.id], [true, 'great', 'great.taiki']);
        const box = JSON.stringify(fortune.fortuneBox(d1!.draw, 't1'));
        check('draw: a box only to the trainer: heading, the scene with the mention, the effect line', [box.includes('### 大吉 Great blessing'), box.includes('<@t1>-san, three tea stalks'), box.includes("-# Today's fortune: +2% chance of a special line until the daily reset."), (fortune.fortuneBox(d1!.draw, 't1').flags & 64) === 64, box.includes('{user}')], [true, true, true, true, false]);

        // Set 4: Fuku-chan's Fortune Tent, a Specials page from the opening (owner, 2026-11-15).
        type VJ = { embeds: { title?: string; description?: string; fields?: { name: string; value: string }[]; footer?: { text: string } }[]; components: { components: { custom_id: string; label?: string; options?: { label: string; value: string }[] }[] }[] };
        const vj = (v: { embeds: { toJSON(): unknown }[]; components: { toJSON(): unknown }[] }) => ({ embeds: v.embeds.map((e) => e.toJSON()), components: v.components.map((c) => c.toJSON()) }) as VJ;
        const lastBefore = vj(await rares.mySpecialsView(FG, 't1', 99, BEFORE));
        check('set 4: no page before the opening (the last page is still Set 3.5, page 6 of 6)', [lastBefore.embeds[0]!.description?.startsWith('**Set 3.5'), lastBefore.embeds[0]!.footer?.text.endsWith('Page 6 of 6')], [true, true]);
        const s4 = vj(await rares.mySpecialsView(FG, 't1', 6, OPEN)); // after Set 1.2's page (owner, 2026-11-22)
        const s4e = s4.embeds[0]!;
        const s4col = (n: number) => s4e.fields?.[n]?.value.split('\n') ?? [];
        check('set 4: after Set 3.5, before Set 5.1, titled and counted', [s4e.description, s4e.footer?.text.endsWith('Page 7 of 7'), s4e.fields?.map((f) => f.name), s4col(0).length], ["**Set 4: Fuku-chan's Fortune Tent** (2 of 13)", true, ['Fortune', 'Times', 'First drawn'], 14]); // the intro + 13
        // The intro heads the list (seen by t1), unnumbered, never counted (owner, 2026-11-22).
        check('set 4: the intro row first, then ??? until drawn; the drawn one by name, count and when', [s4col(0)[0], s4col(1)[0], s4col(0)[1], s4col(0)[3], s4col(1)[3], s4col(2)[3]?.startsWith('<t:'), s4col(0)[4], s4col(0)[5]], ['**Intro.** Welcome to the Matikane Fortune Tent', '—', '**1.** ???', '**3.** 大吉: Tea Stalks', '**×1**', true, '**4.** 大吉: Taiki Shuttle', '**5.** ???']);
        check('set 4: the row names, in order', fortune.FORTUNE_LINES.map((l) => l.name), ["Shiraoki-sama's Oracle", '超吉: Copano Rickey', '大吉: Tea Stalks', '大吉: Taiki Shuttle', '吉: Rice Shower', '吉: Blue Machitan', '吉: Silence Suzuka', '小吉: Matikanetannhauser', '小吉: Nice Nature', '凶: The Cloudy Crystal Ball', '凶: Meisho Doto', '大凶: The Black Cat', '大凶: Air Groove']);
        check('set 4: no On/Off, a read menu of drawn fortunes', [s4.components[0]!.components.map((b) => b.label), s4.components[1]?.components[0]?.options?.map((o) => [o.label, o.value])], [['Back', 'Next'], [['Intro. Welcome to the Matikane Fortune Tent', 'fortune:intro'], ['3. 大吉: Tea Stalks', 'fortune:great.tea'], ['4. 大吉: Taiki Shuttle', 'fortune:great.taiki']]]);
        const readF = await rares.readSpecial(FG, 't1', 'fortune:great.tea');
        check('set 4: reading a fortune shows its result box text; not one not drawn', [readF?.name, readF?.text.includes('<@t1>-san, three tea stalks'), readF?.text.endsWith("-# Today's fortune: +2% chance of a special line until the daily reset."), await rares.readSpecial(FG, 't1', 'fortune:oracle.sky'), await rares.readSpecial(FG, 't1', 'fortune:nope')], ['大吉 Great blessing', true, true, null, null]);
        check('set 4: fortunes count in the "N of M" totals (personal: 2 Matikanes + 2 fortunes)', s4e.title, `Your specials: 4 of ${nAll + 13}`);
        const s4srv = vj(await rares.serverSpecialsView(FG, 6, OPEN)).embeds[0]!;
        check('set 4: the server list, first drawn by', [s4srv.fields?.[2]?.name, s4srv.fields?.[2]?.value.split('\n')[3]?.startsWith('<@t1> <t:')], ['First drawn by', true]);
        const readIntro = await rares.readSpecial(FG, 't1', 'fortune:intro');
        check('set 4: the intro can be read once seen, not before', [readIntro?.name, readIntro?.text.includes('<@t1>, welcome to the Matikane Fortune Tent'), await rares.readSpecial(FG, 'nobody', 'fortune:intro')], ['Welcome to the Matikane Fortune Tent', true, null]);
        const unseen = vj(await rares.mySpecialsView(FG, 'nobody', 6, OPEN)).embeds[0]!;
        check('set 4: the intro row is ??? until seen', unseen.fields?.[0]?.value.split('\n')[0], '**Intro.** ???');
        // Locked like a set (owner, 2026-11-25): which Matikanes are still needed; nothing once both are found.
        check('set 4: locked line names the missing Matikanes; none with both', [unseen.description?.endsWith('Locked: find **Matikanetannhauser** and **Matikanefukukitaru** to open it.'), s4e.description?.includes('Locked:')], [true, false]);
        // Scoring: 15 a new fortune, 3 a repeat, 100 for all 13.
        const SB = `${FG}-score`;
        let k = 0;
        for (const l of fortune.FORTUNE_LINES) await prisma.timerFortuneDraw.create({ data: { guildId: SB, discordUserId: 'all13', day: `d${k++}`, tier: fortune.fortuneLineById(l.id)!.tier.id, lineId: l.id, drawnAt: new Date(OPEN.getTime() + k * 60_000) } });
        await prisma.timerFortuneDraw.create({ data: { guildId: SB, discordUserId: 'all13', day: 'again', tier: 'great', lineId: 'great.tea', drawnAt: new Date(OPEN.getTime() + 99 * 60_000) } });
        await prisma.timerFortuneDraw.create({ data: { guildId: SB, discordUserId: 'two', day: 'x', tier: 'great', lineId: 'great.tea', drawnAt: OPEN } });
        await prisma.timerFortuneDraw.create({ data: { guildId: SB, discordUserId: 'two', day: 'y', tier: 'curse', lineId: 'curse.doto', drawnAt: OPEN } });
        const fb = await rares.specialsBoard(SB, 15, OPEN);
        check('set 4: scored like a set (15 new, 3 repeat, +100 for all 13), finds and sets counted', fb.rows.map((r) => [r.discordUserId, r.points, r.setsComplete, r.found]), [['all13', 13 * 15 + 3 + 100, 1, 13], ['two', 30, 0, 2]]);
        check('set 4: not on the board before the opening', (await rares.specialsBoard(SB, 15, BEFORE)).rows.length, 0);
        await prisma.timerFortuneDraw.deleteMany({ where: { guildId: SB } });

        // Effects: a blessing is an extra slice (paused with Boosts off); a curse lowers the base (never paused).
        const plainF = { dmPing: false, earlyRiser: false, boosts: true, disabledSets: [] as string[] };
        const poolF = openers.rarePoolFor([], [], OPEN);
        // The Estate locked, as for these trainers (no Mejiro finds), so only the fortune shows.
        const LK = ['online-sensations', 'mejiro-estate'];
        const ex = await boostsMod.extraChances(FG, 't1', plainF, LK, false, poolF, OPEN);
        check('blessing: an extra slice from the usual pool, labelled', ex.map((e) => [e.chance, e.pool.length, e.label]), [[0.02, poolF.length, 'Fortune: Great blessing, until the daily reset.']]);
        check('blessing: paused with Boosts off; gone after the reset', [(await boostsMod.extraChances(FG, 't1', { ...plainF, boosts: false }, LK, false, poolF, OPEN)).length, (await boostsMod.extraChances(FG, 't1', plainF, LK, false, poolF, new Date('2026-11-25T03:00:00Z'))).length], [0, 0]);
        const bvBless = (await boostsMod.boostsView(FG, 't1', OPEN)).embeds[0]!.toJSON().description ?? '';
        check('blessing: the Boosts view line and total', [bvBless.includes('**+2%** Fortune: Great blessing, until the daily reset.'), bvBless.includes('**Your next ping: 8% chance of a special.**')], [true, true]);
        const CURSE_DAY = new Date('2026-11-25T03:00:00Z');
        await fortune.drawFortune(FG, 't2', CURSE_DAY, seq(0.75, 0)); // 凶
        check('curse: lowers the base for the day, Boosts on or off (not a boost)', [await boostsMod.fortuneBaseAdjust(FG, 't2', CURSE_DAY), (await boostsMod.extraChances(FG, 't2', plainF, LK, false, poolF, CURSE_DAY)).length, await boostsMod.fortuneBaseAdjust(FG, 't2', new Date('2026-11-26T03:00:00Z'))], [-0.01, 0, 0]);
        await usF.toggleSetting(FG, 't2', 'boosts');
        const bvCurse = (await boostsMod.boostsView(FG, 't2', CURSE_DAY)).embeds[0]!.toJSON().description ?? '';
        check('curse: the Boosts view line and total, with Boosts off too', [bvCurse.includes('**-1%** Fortune: Curse, until the daily reset.'), bvCurse.includes('**Your next ping: 5% chance of a special.**'), bvCurse.includes('**Base:** 6%')], [true, true, true]);
        await prisma.timerFortuneDraw.create({ data: { guildId: FG, discordUserId: 't2', day: '2026-11-27', tier: 'great-curse', lineId: 'great-curse.cat' } });
        const GC = new Date('2026-11-27T03:00:00Z');
        check('curse: a great curse, -2%, total 4%', [await boostsMod.fortuneBaseAdjust(FG, 't2', GC), ((await boostsMod.boostsView(FG, 't2', GC)).embeds[0]!.toJSON().description ?? '').includes('**Your next ping: 4% chance of a special.**')], [-0.02, true]);
        // chooseOpener with the base adjust: 5% and 4% of the range are specials.
        const sweepBase = async (adjust: number, extras: { chance: number; pool: string[] }[] = []) => {
            let n = 0;
            for (let k = 0; k < 10000; k += 1) if (rares.isRareOpener(await rares.chooseOpener(FG, 'sweeper', k / 10000, poolF, extras, PING_OPENERS, undefined, adjust))) n += 1;
            return n;
        };
        check('curse: chooseOpener\'s base share is 6% less the curse', [await sweepBase(0), await sweepBase(-0.01), await sweepBase(-0.02)], [600, 500, 400]);
        check('curse: other boosts still add on top', await sweepBase(-0.01, [{ chance: 0.02, pool: poolF }]), 700);
        await cleanF();
    }

    // First Victor on Set 3.5 (owner, 2026-11-15): once the guild has a Ramonu's Second Love.
    {
        const VG = `test-victor-${Date.now()}`;
        const openersV = await import('../src/lib/timer/openers');
        await rares.recordRareOpener(VG, 'v1', openersV.specialById('set1.mejiro')!.text);
        const fieldsOf = async (mine: boolean, page: number) => (mine ? await rares.mySpecialsView(VG, 'v1', page, PRE) : await rares.serverSpecialsView(VG, page, PRE)).embeds[0]!.toJSON().fields ?? [];
        const P35 = rares.pageOfSet('mejiro-estate', PRE) + 1; // Set 3.5
        const victorLine = (f: { value: string }[]) => f.find((x) => x.value.startsWith('First Victor'))?.value ?? null;
        check('victor: nothing before anyone has won', [victorLine(await fieldsOf(true, P35)), victorLine(await fieldsOf(false, P35))], [null, null]);
        const at = new Date('2026-11-16T12:00:00Z');
        await prisma.timerSecondLove.create({ data: { guildId: VG, firstUserId: 'winner-1', firstAt: at } });
        const line = `First Victor (Ramonu's Second Love): <@winner-1> <t:${Math.floor(at.getTime() / 1000)}:R>`;
        check('victor: under the Set 3.5 table, personal and server', [victorLine(await fieldsOf(true, P35)), victorLine(await fieldsOf(false, P35)), (await fieldsOf(false, P35)).at(-1)?.value], [line, line, line]);
        check('victor: only on Set 3.5, not on Set 3 or the Boosts view', [victorLine(await fieldsOf(false, P35 - 1)), victorLine(await fieldsOf(false, 1)), JSON.stringify(await (await import('../src/lib/timer/boosts')).boostsView(VG, 'v1', PRE)).includes('First Victor')], [null, null, false]);
        await prisma.timerSecondLove.deleteMany({ where: { guildId: VG } });
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: VG } });
        // First Victor on Set 5.3 (owner, 2026-12-30): the first to find Signatures, locked page or not.
        const LATE = new Date('2026-12-30T12:00:00Z');
        const late = async (mine: boolean, page: number) => (mine ? await rares.mySpecialsView(VG, 'v9', page, LATE) : await rares.serverSpecialsView(VG, page, LATE)).embeds[0]!.toJSON().fields ?? [];
        const P53 = rares.pageOfSet('after-dark-3', LATE);
        check('tireless victor: nothing before anyone has finished', [victorLine(await late(true, P53)), victorLine(await late(false, P53))], [null, null]);
        const t1 = new Date('2026-12-29T20:00:00Z');
        const t2 = new Date('2026-12-29T18:00:00Z');
        await prisma.rareOpenerHit.create({ data: { guildId: VG, discordUserId: 'late-2', specialId: 'after-dark-3.signatures', opener: 'x', at: t1 } });
        await prisma.rareOpenerHit.create({ data: { guildId: VG, discordUserId: 'late-1', specialId: 'after-dark-3.signatures', opener: 'x', at: t2 } });
        const lateLine = `First Victor (\u300eLate Night Darling\u300f): <@late-1> <t:${Math.floor(t2.getTime() / 1000)}:R>`;
        check('tireless victor: the earliest finish, under Set 5.3, personal (locked for them) and server', [victorLine(await late(true, P53)), victorLine(await late(false, P53))], [lateLine, lateLine]);
        check('tireless victor: only on Set 5.3', [victorLine(await late(false, P53 - 1)), victorLine(await late(false, P35))], [null, null]);
        await prisma.timerFirstFinder.create({ data: { guildId: VG, specialId: 'after-dark-3.signatures', discordUserId: 'late-0', at: new Date('2026-12-29T15:00:00Z') } });
        check('tireless victor: a kept first finder that is earlier wins', victorLine(await late(false, P53))?.includes('<@late-0>'), true);
        await prisma.timerFirstFinder.deleteMany({ where: { guildId: VG } });
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: VG } });
        // The owner's heads-up (2026-12-30): a DM when a trainer reaches chapter 9 of Set 5.3.
        const chapters53 = openersV.SPECIAL_SETS.find((s) => s.id === 'after-dark-3')!.openers;
        const said: (string | null)[] = [];
        for (const c of chapters53.slice(0, 10)) {
            await prisma.rareOpenerHit.create({ data: { guildId: VG, discordUserId: 'h1', specialId: c.id, opener: 'x' } });
            said.push(await rares.storyHeadsUp(VG, 'h1', c.id));
        }
        check('heads-up: only on the ninth chapter, with the trainer, the chapter and what is left', [chapters53.length, said.map((s) => s !== null), said[8]], [13, [false, false, false, false, false, false, false, false, true, false], 'Set 5.3 heads-up: <@h1> just reached chapter 9 of 13 (The Night Watch). 4 to go before \u300eLate Night Darling\u300f.']);
        await prisma.rareOpenerHit.create({ data: { guildId: VG, discordUserId: 'h1', specialId: chapters53[8]!.id, opener: 'x' } });
        check('heads-up: not again on a repeat of that chapter, nor for another set\'s line', [await rares.storyHeadsUp(VG, 'h1', chapters53[8]!.id), await rares.storyHeadsUp(VG, 'h1', 'set1.mejiro')], [null, null]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: VG } });
    }

    // Tylina's Grandmother reset (owner, 2026-11-15): the migration's SQL, run on scratch guilds through `resetFinds`.
    {
        const TY = '457773317739380738';
        const GM = 'mejiro.grandmother';
        const R1 = `test-reset1-${Date.now()}`;
        const R2 = `test-reset2-${Date.now()}`;
        const o = await import('../src/lib/timer/openers');
        const gmText = o.specialById(GM)!.text;
        const hit = (guildId: string, discordUserId: string, specialId: string, at: string) =>
            prisma.rareOpenerHit.create({ data: { guildId, discordUserId, specialId, opener: o.specialById(specialId)!.text, at: new Date(at) } });
        await hit(R1, TY, GM, '2026-11-15T16:00:00Z');
        await hit(R1, TY, GM, '2026-11-15T18:00:00Z');
        await hit(R1, TY, 'mejiro.mcqueen', '2026-11-15T17:00:00Z');
        await hit(R1, 'other', GM, '2026-11-15T17:30:00Z');
        await hit(R2, TY, GM, '2026-11-15T20:00:00Z');
        const removed = (await rares.resetFinds(TY, GM, R1)) + (await rares.resetFinds(TY, GM, R2));
        const kept = await prisma.timerFirstFinder.findMany({ where: { guildId: { in: [R1, R2] } }, orderBy: { guildId: 'asc' } });
        check('reset: her earliest Grandmother kept as the first finder, per guild', kept.map((k) => [k.guildId, k.specialId, k.discordUserId, k.at.toISOString()]), [[R1, GM, TY, '2026-11-15T16:00:00.000Z'], [R2, GM, TY, '2026-11-15T20:00:00.000Z']]);
        check('reset: all her Grandmother finds gone, nothing else', [removed, await prisma.rareOpenerHit.count({ where: { guildId: { in: [R1, R2] }, discordUserId: TY, specialId: GM } }), await prisma.rareOpenerHit.count({ where: { guildId: R1, discordUserId: TY } }), await prisma.rareOpenerHit.count({ where: { guildId: R1, discordUserId: 'other' } })], [3, 0, 1, 1]);
        const mineT = (await rares.rareTally(R1, TY)).find((t) => t.id === GM)!;
        check('reset: her own tally has no Grandmother; her Mejiro lines wait on her again', [mineT.count, mineT.firstUserId, o.redirectOpener(o.specialById('mejiro.ryan')!.text, await rares.foundSpecialIds(R1, TY)) === gmText], [0, null, true]);
        const srv1 = (await rares.rareTally(R1)).find((t) => t.id === GM)!;
        const srv2 = (await rares.rareTally(R2)).find((t) => t.id === GM)!;
        check('reset: the server keeps her as first finder (earlier than the remaining find, or none left)', [[srv1.count, srv1.firstUserId, srv1.firstAt?.toISOString()], [srv2.count, srv2.firstUserId]], [[1, TY, '2026-11-15T16:00:00.000Z'], [0, TY]]);
        const estate = rares.pageOfSet('mejiro-estate', PRE);
        const col0 = (await rares.serverSpecialsView(R2, estate, PRE)).embeds[0]!.toJSON().fields?.[0]?.value.split('\n')[0];
        const col2 = (await rares.serverSpecialsView(R2, estate, PRE)).embeds[0]!.toJSON().fields?.[2]?.value.split('\n')[0];
        check('reset: the server list shows her as First found by, even with no find left', [col0, col2?.startsWith(`<@${TY}> <t:`)], ['**1.** Grandmother', true]);
        await hit(R1, TY, GM, '2026-11-16T10:00:00Z');
        await rares.resetFinds(TY, GM, R1);
        check('reset: running again keeps the first override', (await prisma.timerFirstFinder.findUnique({ where: { guildId_specialId: { guildId: R1, specialId: GM } } }))?.at.toISOString(), '2026-11-15T16:00:00.000Z');
        // An override later than a remaining find is ignored.
        await prisma.timerFirstFinder.update({ where: { guildId_specialId: { guildId: R1, specialId: GM } }, data: { at: new Date('2026-11-15T19:00:00Z') } });
        check('reset: an override later than a remaining find does not win', (await rares.rareTally(R1)).find((t) => t.id === GM)?.firstUserId, 'other');
        const fsMig = await import('fs');
        const sql = fsMig.readFileSync('prisma/migrations/20261116000000_first_finder_grandmother_reset/migration.sql', 'utf8');
        check('reset: the migration targets her and Grandmother, keep then delete', [sql.includes(`"discordUserId" = '${TY}' AND "specialId" = '${GM}'`), sql.indexOf('INSERT INTO "TimerFirstFinder"') < sql.indexOf('DELETE FROM "RareOpenerHit"'), sql.includes('ON CONFLICT ("guildId", "specialId") DO NOTHING')], [true, true, true]);
        // And the migration's own statements (its INSERT and DELETE), run as written on a fresh scratch guild.
        const R3 = `test-reset3-${Date.now()}`;
        await hit(R3, TY, GM, '2026-11-15T21:00:00Z');
        await hit(R3, TY, GM, '2026-11-15T22:00:00Z');
        const statements = sql.split(';').map((x) => x.replace(/^\s*--.*$/gm, '').trim()).filter((x) => x.startsWith('INSERT') || x.startsWith('DELETE'));
        for (const st of statements) await prisma.$executeRawUnsafe(st);
        check('reset: the migration SQL itself keeps her earliest and removes her finds', [statements.length, (await prisma.timerFirstFinder.findUnique({ where: { guildId_specialId: { guildId: R3, specialId: GM } } }))?.at.toISOString(), await prisma.rareOpenerHit.count({ where: { guildId: R3, discordUserId: TY, specialId: GM } })], [2, '2026-11-15T21:00:00.000Z', 0]);
        await prisma.rareOpenerHit.deleteMany({ where: { guildId: { in: [R1, R2, R3] } } });
        await prisma.timerFirstFinder.deleteMany({ where: { guildId: { in: [R1, R2, R3] } } });
    }

    // One-time McQueen (owner, 2026-11-18): the migration's SQL, run as written on scratch guilds.
    {
        const fsMig = await import('fs');
        const MU = '801847462209126411';
        const stamp = Date.now();
        const M1 = `test-mcq1-${stamp}`; // two runs, no settings row
        const M2 = `test-mcq2-${stamp}`; // a run and a live timer, settings with no guarantee
        const M3 = `test-mcq3-${stamp}`; // a run, a pending Rehearsal
        const M4 = `test-mcq4-${stamp}`; // only a timer
        const M5 = `test-mcq5-${stamp}`; // another trainer only
        const run = (guildId: string, discordUserId = MU) => prisma.trainingRun.create({ data: { guildId, discordUserId, startedAt: new Date(Date.now() - 3_600_000), completedAt: new Date() } });
        const timer = (guildId: string) => prisma.trainingTimer.create({ data: { guildId, channelId: 'mcq-chan', discordUserId: MU, expiresAt: new Date(Date.now() + 1_800_000) } });
        await run(M1);
        await run(M1);
        await run(M2);
        await timer(M2);
        await prisma.timerUserSettings.create({ data: { guildId: M2, discordUserId: MU, dmPing: true, disabledSets: ['online-sensations'] } });
        await run(M3);
        await prisma.timerUserSettings.create({ data: { guildId: M3, discordUserId: MU, guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 7 } });
        await timer(M4);
        await run(M5, 'someone-else');
        const sql = fsMig.readFileSync('prisma/migrations/20261118000000_one_time_mcqueen_guarantee/migration.sql', 'utf8');
        const statements = sql.split(';').map((x) => x.replace(/^\s*--.*$/gm, '').trim()).filter((x) => x.startsWith('INSERT'));
        check('mcqueen migration: one INSERT ... ON CONFLICT DO UPDATE only where no guarantee is pending', [statements.length, sql.includes('ON CONFLICT ("guildId", "discordUserId") DO UPDATE'), sql.includes('WHERE "TimerUserSettings"."guaranteedSpecialId" IS NULL')], [1, true, true]);
        for (const st of statements) await prisma.$executeRawUnsafe(st);
        const rowOf = (guildId: string, discordUserId = MU) => prisma.timerUserSettings.findUnique({ where: { guildId_discordUserId: { guildId, discordUserId } } });
        const view = async (guildId: string, discordUserId = MU) => {
            const r = await rowOf(guildId, discordUserId);
            return r ? [r.guaranteedSpecialId, r.guaranteedInRuns] : null;
        };
        check('mcqueen migration: McQueen due next ping where they ran or have a timer; a pending Rehearsal kept; no one else touched', [await view(M1), await view(M2), await view(M3), await view(M4), await view(M5), await view(M5, 'someone-else')], [['mejiro.mcqueen', 1], ['mejiro.mcqueen', 1], ['mejiro.rehearsal', 7], ['mejiro.mcqueen', 1], null, null]);
        const m2 = await rowOf(M2);
        const m1 = await rowOf(M1);
        check('mcqueen migration: other settings kept on update; a new row gets the defaults', [m2?.dmPing, m2?.disabledSets, m1?.boosts, m1?.dmPing, m1?.losingStreak, m1?.updatedAt instanceof Date], [true, ['online-sensations'], true, false, [], true]);
        // Run again with a pending Rehearsal where McQueen was: not overwritten.
        await prisma.timerUserSettings.update({ where: { guildId_discordUserId: { guildId: M1, discordUserId: MU } }, data: { guaranteedSpecialId: 'mejiro.rehearsal', guaranteedInRuns: 3 } });
        for (const st of statements) await prisma.$executeRawUnsafe(st);
        check('mcqueen migration: run again, a pending guarantee is never overwritten', [await view(M1), await view(M3), await view(M2)], [['mejiro.rehearsal', 3], ['mejiro.rehearsal', 7], ['mejiro.mcqueen', 1]]);
        const all = [M1, M2, M3, M4, M5];
        await prisma.trainingRun.deleteMany({ where: { guildId: { in: all } } });
        await prisma.trainingTimer.deleteMany({ where: { guildId: { in: all } } });
        await prisma.timerUserSettings.deleteMany({ where: { guildId: { in: all } } });
    }

    check('expired timer removed', await prisma.trainingTimer.count({ where: { guildId: G, discordUserId: 'trainer-a' } }), 0);
    check('in-progress timer untouched', await prisma.trainingTimer.count({ where: { guildId: G, discordUserId: 'trainer-b' } }), 1);

    const runs = await prisma.trainingRun.findMany({ where: { guildId: G } });
    check('run recorded exactly once', runs.length, 1);
    check('run credited to its scheduled end time', runs[0]?.completedAt.getTime(), endedAt.getTime());
    check('delivery lag recorded (~2400s)', Math.abs((runs[0]?.deliveryLagS ?? 0) - 2400) < 30, true);

    const notifications = await prisma.timerNotification.findMany({ where: { channelId: CHANNEL } });
    check('ping queued for auto-deletion', notifications.length, 1);

    // Force the notification due and confirm the next tick removes it.
    const messageId = notifications[0]!.messageId;
    await prisma.timerNotification.updateMany({
        where: { channelId: CHANNEL },
        data: { deleteAt: new Date(Date.now() - 1000) },
    });
    await sleep(11_000);

    check('expired ping deleted from the channel', deleted.includes(messageId), true);
    check('notification row cleared', await prisma.timerNotification.count({ where: { channelId: CHANNEL } }), 0);
    check('no duplicate pings across ticks', sent.length, 1);

    stop();
    await prisma.timerUserSettings.deleteMany({ where: { guildId: G } });
    await prisma.trainingRun.deleteMany({ where: { guildId: G } });
    await prisma.trainingTimer.deleteMany({ where: { guildId: G } });
    await prisma.$disconnect();

    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail === 0 ? 0 : 1);
}

main();

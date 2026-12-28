import * as path from 'path';

/** Timer-ping openers, common and rare. Kept apart so the scheduler and the rare tally share them. */

/**
 * Openers for an expiry ping. {user} is the trainer's mention, placed where
 * a person would say the name: before any "you/your" it introduces (a
 * vocative, "{user}-san"), or as "{user}'s" in a third-person line; at the
 * end only when nothing earlier says "you". Written with the server's staff: keep the wording as
 * given.
 */
export const PING_OPENERS: readonly string[] = [
    "Time, {user}! Your Independent Training is complete!",
    "The timer has reached zero, {user}. Go again?",
    "Training complete! Prepare yourself for the next one, {user}!",
    "Excellent work, {user}! Rest a moment, then go again!",
    "Tick tock, {user}, the clock has reached its end!",
    "{user}, your uma has been calling. Get back to her soon!",
    "{user}-san, the training has been completed. Please get back to your uma soon.",
    "The Chairwoman declares {user}'s run complete! Splendid work!",
    "Tazuna-san reports that {user}'s trainee is waiting by the track!",
    "Time's up, {user}! Don't keep a future champion waiting!",
    "{user}, your trainee just crossed the line. Go see how she did!",
    "Ding! Independent Training complete. On to the next, {user}!",
    "There goes the bell! {user}, your trainee awaits!",
    "Run finished, {user}. Your uma is cooling down; check in when you can.",
    "That's another run logged, {user}. Whenever you're ready.",
    "The stopwatch did its job, {user}. Now do yours.",
    "{user}'s trainee is on the bench, swinging her legs and very obviously waiting.",
    "Session over, {user}. Check her condition before the next one.",
    "{user}, your uma came back and is pretending she wasn't waiting for you.",
    "{user}, your uma is stretching very loudly in your general direction.",
];

/**
 * A boost a special gives the trainer who gets it: for the next `runs`
 * pings, an extra `chance` (on top of the usual special chance) of a
 * special from the same set carrying `tag`. Getting it again adds `runs`
 * more to what is left (the runs stack; the chance does not).
 */
export interface SpecialBoost {
    tag: string;
    chance: number;
    runs: number;
}

/**
 * A boost an outcome grants (`SpecialOutcome.boost`): for the next `runs`
 * pings, an extra `chance` of either one special (`special`) or any line of
 * the set `set` (its extras left out). Stored per trainer by `key`; getting
 * the same outcome again adds `runs` more to what is left, as set boosts do.
 */
export interface OutcomeBoost {
    /** Stable storage key; never change one in use. */
    key: string;
    /** The set it draws from (a paused, locked or turned-off set gives nothing). */
    set: string;
    /** One special, by id, instead of the whole set. */
    special?: string;
    chance: number;
    runs: number;
    /** One-time: ends as soon as its target comes up, by any route. */
    endsOnHit?: boolean;
    /** The Boosts view label; `{runs}` becomes "25 runs left". Ends with punctuation. */
    label: string;
}

/**
 * One outcome a special can roll each time it is a ping's opener
 * (`Special.outcomes`): its footer goes under the line in the ping and its
 * DM copy (never in the read view), and its effect applies once.
 */
export interface SpecialOutcome {
    /** Stable id within the special. */
    id: string;
    /** Relative weight: 3 and 1 are 75% and 25%. */
    weight: number;
    /** "-# " line(s) under the line; `{user}` is the trainer's mention. */
    footer?: string;
    /**
     * A loss's mishaps: one is chosen evenly among those not yet used in the
     * trainer's current losing streak, and its footer is shown.
     */
    mishaps?: readonly { id: string; footer: string }[];
    boost?: OutcomeBoost;
    /**
     * Schedules `special` on a run picked at random from the next `within`
     * runs (1 = the very next one): that ping is forced to be it, and it
     * comes up no other way. Not while one is already pending (scheduled, or
     * guaranteed by a loss): it does not stack.
     */
    schedule?: { special: string; within: number };
    /**
     * Guarantees the trainer's next run is a guest (`Special.guest`) unlocked
     * for them (`unlockedGuests`) they have not met, at random; once they have
     * met those, any unlocked guest. Never the special that rolled it (no
     * chaining into itself); nothing when no other guest is unlocked. Only
     * when no other guarantee is pending; a lesson (`schedule`) always wins.
     */
    guaranteeGuest?: boolean;
    /** A win: the losing streak goes back to 0. */
    win?: boolean;
    /** A loss: adds its mishap to the streak and guarantees the trainer's next ping is this special again. */
    lose?: boolean;
    /**
     * Grounded (owner, 2026-12-23): for this many runs, no Tracen After Dark
     * lines (`AFTER_DARK_SETS`), and +2% chance of a special from everything
     * else. A repeat starts it over.
     */
    grounded?: number;
    /**
     * The trainer's next this-many pings get a rainbow box border, one colour
     * per ping (owner, 2026-12-07: Tachyon's failed experiment, 15). A repeat
     * starts it over; it does not stack.
     */
    rainbow?: number;
}

/**
 * After `after` losses in a row, the special's next showing is a forced
 * success instead of a roll: the line, then `text` (a paragraph, not a "-#"
 * line), then a footer for the role it gives (`TimerSettings.secondLoveRoleId`).
 */
export interface ForcedSuccess {
    after: number;
    text: string;
    /** `{role}` becomes the role's mention. */
    roleFooter: string;
    /** When the trainer already had the role. */
    stillFooter: string;
}

/** One special line. `{user}` is the trainer's mention; `{set_name}` is its set's name. */
export interface Special {
    /**
     * Stable id, `<set>.<slug>`, stored with every find. Never change or reuse
     * one in use: finds, locks and set prerequisites follow it. The text and
     * name can be reworded freely.
     */
    id: string;
    /** Shown in the Specials lists once found. */
    name: string;
    text: string;
    /** Labels a boost can draw on, e.g. `collab`. */
    tags?: readonly string[];
    boost?: SpecialBoost;
    /**
     * Specials (by id) a trainer must have found before this one can come up,
     * e.g. the seven Mejiro after Grandmother's welcome, the Family
     * Photograph after all of them. Until then a roll on it redirects to the
     * first of those still unfound (`redirectOpener`), so Grandmother takes
     * the whole set's share until she is found. Nothing on the Specials page
     * says so: it just shows "???".
     */
    after?: readonly string[];
    /**
     * Once open (every `after` found) and not yet found, it takes every roll
     * on its set's lines (not the extras): base pool, set-wide boosts and
     * buffs, a single line's buff (`claimOpener`, through `trainerPool`). The
     * Family Photograph (owner, 2026-11-18): with all eight found, the next
     * Estate roll is the photo. Once found, nothing changes.
     */
    claimsSet?: boolean;
    /**
     * A file in `src/assets/specials/` (a video or GIF) posted with the line:
     * on the ping, its DM copy, and when the special is read in full.
     */
    media?: string;
    /**
     * Where the media comes from, shown as small text right under it, e.g.
     * "Video: <https://...>" (angle brackets: no second link preview).
     */
    credit?: string;
    /** Rolled each time this line is a ping's opener; see `SpecialOutcome`. */
    outcomes?: readonly SpecialOutcome[];
    forcedSuccess?: ForcedSuccess;
    /**
     * Out of every pool (base and boosts) while the trainer owes this special
     * (by id): it is scheduled or guaranteed for them, or a losing streak on
     * it runs. Back once they pass it (a win or a forced success). Ramonu:
     * no Ramonu until her Remedial Rehearsal is passed (owner, 2026-11-15).
     */
    heldUntilPassed?: string;
    /**
     * An extra: never in the base pool (`rarePoolFor`) or a set-wide boost,
     * only reachable through its own boost or a guarantee (a guest: the guest
     * slice, `guestSlice`). It does not count
     * toward its set's completion (the "N of 9" counts, the set's points),
     * but scores normal find points. Its Specials page lists it after the set's lines.
     */
    extra?: boolean;
    /**
     * A guest (The Mejiro Estate's visitors): always an extra too (`extra:
     * true`), so out of every pool, boost, count and completion an extra is
     * out of. Its only route is the guest slice (`guestSlice`). Listed after
     * the set's lines and other extras as "Guest.".
     */
    guest?: boolean;
    /**
     * Not before this time: out of every pool (base and boosts) until then
     * (owner, 2026-11-15: Matikanefukukitaru opens with the Fortune Tent).
     */
    opensAt?: Date;
}

/**
 * When Fuku-chan's Fortune Tent opens (owner, 2026-11-15): the weekly reset,
 * Monday 00:00 JST. Before it, no Matikanefukukitaru, no unlock, no Fortune.
 */
export const TENT_OPENS = new Date('2026-11-22T15:00:00Z');
/** Set 5.1, Tracen After Dark part 1, opens (owner, 2026-12-07): 22:00 JST, with its notice. */
export const AFTER_DARK_OPENS = new Date('2026-12-07T13:00:00Z');
/** Set 5.2, Tracen After Dark part 2, and Set 5.1's Victory Club line open (owner, 2026-12-23): 22:00 JST. */
export const AFTER_DARK_2_OPENS = new Date('2026-12-23T13:00:00Z');
/** Set 5.3, Tracen After Dark part 3 (The Tireless), opens (owner, 2026-12-24): Monday 2026-12-28, 22:00 JST. */
export const AFTER_DARK_3_OPENS = new Date('2026-12-28T13:00:00Z');

/** One special set: a group of special lines that can be turned on or off. */
export interface SpecialSet {
    /** Stable id, stored in trainers' settings; never rename one in use. */
    id: string;
    /** Shown in Settings. */
    name: string;
    /**
     * The id of a special in another set. Until a trainer has found it, this
     * set is locked for them: its lines never come up and its toggle is
     * greyed out.
     */
    requires?: string;
    /**
     * For a locked set: once a trainer has unlocked it, this much extra
     * special chance on every ping, drawn only from this set's lines. A boost
     * like the others (Boosts off turns it off; not while the set is off).
     */
    unlockBonus?: number;
    /** Shown in the Boosts view after the unlock bonus, e.g. "+1% <label>". */
    unlockBonusLabel?: string;
    /** When the unlock bonus ends (owner, 2026-11-15: no bonus is permanent). None: it never ends. */
    unlockBonusUntil?: Date;
    /**
     * Paused: no new finds. Its lines never come up, in the base roll or any
     * boost, and finding its prerequisite does not announce it. Its page and
     * the finds already made stay as they are. Remove the flag to resume.
     */
    paused?: boolean;
    /** Its number on the Specials pages ("1", "1.2"); default its place in `SPECIAL_SETS`. */
    number?: string;
    /**
     * A growing set (owner, 2026-11-22: Set 1.2) counts as a set only once it
     * has this many open lines: until then no completion (notice, auto-off),
     * no set points, and not in the set count. Its finds still score.
     */
    countsFrom?: number;
    /**
     * A story set (owner, 2026-12-24: Set 5.3): its lines are chapters, told
     * in list order. They are never in a pool or a boost. Once the set is
     * unlocked (`requires`), on and open, a trainer's next pings are its
     * chapters, one per run, until the last (forced.ts, the `story` source).
     * A chapter never repeats; it can be read again in Specials.
     */
    story?: boolean;
    openers: readonly Special[];
}

/** A set's number on the Specials pages. */
export function setNumber(set: SpecialSet): string {
    return set.number ?? String(SPECIAL_SETS.indexOf(set) + 1);
}

/** True when a set counts as a set at `now` (see `SpecialSet.countsFrom`). */
export function countsAsSet(set: SpecialSet, now: Date = new Date()): boolean {
    const open = set.openers.filter((o) => !o.extra && isOpenAt(o, now)).length;
    // A set with no line open yet is not a set yet: nothing to complete (no free +100).
    if (open === 0) return false;
    if (!set.countsFrom) return true;
    return open >= set.countsFrom;
}

/**
 * Mejiro Ramonu's outcomes (owner, 2026-11-15): 75% she wants another
 * lesson (the Remedial Rehearsal is scheduled on a run picked at random
 * from the next 25; the only way to get it), 25% your footwork passed (+5%
 * any Mejiro line for 50 runs).
 * The odds are never shown to trainers.
 */
const RAMONU_OUTCOMES: readonly SpecialOutcome[] = [
    {
        id: 'lesson',
        weight: 3,
        footer: "-# Ramonu is still not quite satisfied with how distracted you were, and has insisted you join her next dance practice. She will summon you for a lesson sometime in the next 25 runs.",
        schedule: { special: 'mejiro.rehearsal', within: 25 },
    },
    {
        id: 'footwork',
        weight: 1,
        footer: "-# Ramonu remains unimpressed... but your footwork convinced her your attention was where it belonged. For the next 50 runs, gain a 5% chance of meeting another Mejiro.",
        boost: { key: 'mejiro.ramonu:footwork', set: 'mejiro-estate', chance: 0.05, runs: 50, label: 'The Mejiro Estate: any Mejiro line, {runs}.' },
    },
];

/**
 * Ramonu's Remedial Rehearsal, 50/50: a win (+3% any Mejiro line for 25
 * runs, the losing streak back to 0) or a loss (one of three mishaps not yet
 * used in the streak; the trainer's next ping is the Rehearsal again). After
 * three losses in a row the next one is a forced success, with the role
 * Ramonu's Second Love.
 */
const REHEARSAL_OUTCOMES: readonly SpecialOutcome[] = [
    {
        id: 'win',
        weight: 1,
        footer: "-# Your practice paid off. As a pair, your steps flow a little smoother now. For the next 25 runs, gain a 3% chance of meeting another Mejiro.",
        win: true,
        boost: { key: 'mejiro.rehearsal:win', set: 'mejiro-estate', chance: 0.03, runs: 25, label: 'The Mejiro Estate: any Mejiro line, {runs}, after a lesson well learned.' },
    },
    {
        id: 'lose',
        weight: 1,
        lose: true,
        mishaps: [
            { id: 'tail', footer: "-# You tried. Admittedly. You still stepped on her tail, and she was *displeased*. She has cleared your schedule: your next run ends in another lesson." },
            { id: 'dress', footer: "-# You tried. Admittedly. You still caught the hem of her dress, and she was *displeased*. She has cleared your schedule: your next run ends in another lesson." },
            { id: 'feet', footer: "-# You tried. Admittedly. You still trod on her toes, and she was *displeased*. She has cleared your schedule: your next run ends in another lesson." },
        ],
    },
];

/**
 * Daitaku Helios's after-party (owner, 2026-11-15): every time, Palmer is
 * talked into introducing the trainer to another guest, so their next run
 * is an unlocked guest they have not met (any unlocked guest, once they
 * have met those; never Helios; nothing if no other guest is unlocked).
 */
const HELIOS_OUTCOMES: readonly SpecialOutcome[] = [
    {
        id: 'introductions',
        weight: 1,
        footer: "-# Despite being initially confused by both Helios's more... special taste in music and her slang, the Mejiros warmed up and had a good time. Helios even convinced Palmer to introduce you to the other guests in the house!",
        guaranteeGuest: true,
    },
];

/** The Symboli visit (owner, 2026-11-15): a punchline footer, no effect. */
const SYMBOLI_OUTCOMES: readonly SpecialOutcome[] = [
    {
        id: 'daggers',
        weight: 1,
        footer: "-# Ramonu kept staring daggers at you for a week afterwards. It didn't help that Helios told her it was a Massive☆Skill♪Issue... jokingly, of course. Helios is still scared of Ramonu to this day. Welp... that makes two.",
    },
];

/** Tokai Teio's visit (owner, 2026-11-15): a punchline footer, no effect. */
const TEIO_OUTCOMES: readonly SpecialOutcome[] = [
    {
        id: 'pose',
        weight: 1,
        footer: "-# To make matters worse, Teio did the #HalloweenStupid pose, and McQueen, shockingly, recognized it immediately. Well, at least neither of them broke their legs. What a chaotic kid. Still, it's nice to see McQueen... happy? I guess?",
    },
];

const REHEARSAL_FORCED: ForcedSuccess = {
    after: 3,
    text: "Finally, {user} succeeded in not failing. Ramonu couldn't help but crack a tiny smile, amused by how pleased you were with yourself... and, secretly, already missing your clumsiness.",
    roleFooter: '-# You obtained {role}.',
    stillFooter: "-# Ramonu's Second Love, still.",
};

/**
 * "...Get Off the Gate!" (owner, 2026-12-23): Hishi Amazon grounds you.
 * For 30 runs, no Tracen After Dark lines (both sets), and +2% chance of a
 * special from everything else. The footer is in the line itself; a repeat
 * starts the 30 over.
 */
const GROUNDED_OUTCOMES: readonly SpecialOutcome[] = [{ id: 'grounded', weight: 1, grounded: 30 }];

/**
 * The Tireless (owner, 2026-12-24): what finishing Set 5.3 gives, for good.
 * Between 22:00 and 06:00 JST (`isNightShift`), an extra `chance` of a
 * special from the trainer's usual pool. Held by whoever has found
 * `special`, the last chapter; nothing is stored.
 */
export const TIRELESS_BUFF = { special: 'after-dark-3.signatures', chance: 0.03, label: 'The Tireless: the night stays a little brighter for you. 22:00 to 06:00 JST, for good.' } as const;

/** Signatures, the last chapter of Set 5.3: one outcome, only for its footer (on the ping, never in the read view). */
const TIRELESS_OUTCOMES: readonly SpecialOutcome[] = [
    { id: 'tireless', weight: 1, footer: `-# The Tireless: from now on, +${TIRELESS_BUFF.chance * 100}% special chance between 22:00 and 06:00 JST. For good.` },
];

/**
 * Tachyon's 3 AM experiment (owner, 2026-12-07): a coin flip, never shown.
 * Success: +2% on After Dark lines for 20 runs. Failure: you glow (her
 * own voice line: "if your body glows, that's proof it's working"), and
 * your next 15 pings have a rainbow box border.
 */
const EXPERIMENT_OUTCOMES: readonly SpecialOutcome[] = [
    {
        id: 'success',
        weight: 1,
        footer: "-# The results were splendid! Tachyon's prototype has your legs humming. For the next 20 runs, gain a 2% chance of a Tracen After Dark line.",
        boost: { key: 'after-dark.experiment:success', set: 'after-dark', chance: 0.02, runs: 20, label: 'Tracen After Dark: any line, {runs}, after a splendid experiment.' },
    },
    {
        id: 'failure',
        weight: 1,
        footer: "-# Unfortunately, the results were not as expected. At least you're now half-translucent and glowing. Is that a good thing? Tachyon says it's proof it's working. Your next 15 pings shine in every colour.",
        rainbow: 15,
    },
];

/**
 * The special sets, in order: rare openers that together come up
 * `RARE_OPENER_CHANCE` of the time. A new set of umas is a new entry here,
 * with its own id. Trainers can turn sets off in the panel's Settings. A
 * special's `name` is what the Specials lists show once it is found, so
 * they never give the lines away.
 */
export const SPECIAL_SETS: readonly SpecialSet[] = [
    {
        id: 'set1',
        number: '1.1',
        name: 'Lobby Loungers 1',
        openers: [
        { id: 'set1.overslept', name: 'Overslept?!', text: '{user} zzzzzzzzz- OOOH AEUHHHH! Oh, right. Trainer, trainer, the timer!' },
        { id: 'set1.tachyon', name: 'Agnes Tachyon', text: '{user} Hayaku, はやく! Tachyon is hungry, so get to finishing the training and cook her some food! And then some guinea pigging activities too...' },
        { id: 'set1.bourbon', name: 'Mihono Bourbon', text: "{user} Master-san, I have been provided intel of your underling's completion. Please proceed at haste. I will provide chocolate afterwards." },
        { id: 'set1.rulership', name: 'Rulership', text: "{user} Yada yada yadaaaaaaaaaaa! Why are you ignoring me?! Didn't you promise you'd game with me after finishing the run?! Where are you at HAEH? Get back here, you gotta play with 「dominare」! YADAAAAAA! >.<" },
        { id: 'set1.machan', name: 'Aston Machan', text: '{user} *tugs at shirt* Machan wants your attention...  can we hang out after you finish the run...' },
        { id: 'set1.taiki', name: 'Taiki Shuttle', text: "Torena-san, there's a new burger place in town! I'll ask El and Grass to come too, so come with me, okay {user}? We can host a party afterwards too! I can't wait..." },
        { id: 'set1.mejiro', name: 'Mejiro Family', text: 'The Mejiro Estate welcomes your return, {user}. Please attend to your trainee as soon as possible. We have provided detailed updates on her development.' },
        { id: 'set1.rice', name: 'Rice Shower', text: "{user} Onii-samaaa~ I don't want to cause much trouble, but the independent run has finished! Will you come take a look with me?" },
        { id: 'set1.rudolf', name: 'Symboli Rudolf', text: 'Your trainer has declared her in-dependence from the pack. A mare-velous revolution. ...ehem. Anyways, please look into it, {user}.' },
        { id: 'set1.groove', name: 'Air Groove', text: '...Teio probably heard one of her *horrible* jokes again, so you will have to excuse this da- *meeting*... as I cater to her, {user}. Want to come to my garden later?' },
        { id: 'set1.teio', name: 'Tokai Teio', text: "I don't want to have to wait for my leg! I want to meet your trainee! Teio wants to runnnn >.< Can I meet her, please {user}?" },
        { id: 'set1.curren', name: "Curren Chan", text: "{user}-channnn~! Here you are! Heard you've been handling #Trainee runs, but see, Curren has #DefinitelyAccidentally leaked that you're #TheBestManager that Tracen has so... You're coming with me, #SpecialCollabs full week! #LookAtCurren #ManagerDebut" },
        ],
    },
    {
        id: 'online-sensations',
        number: '2',
        name: '#OnlineSensations',
        requires: 'set1.curren',
        // Owner, 2026-11-09: +1% #OnlineSensations once unlocked.
        unlockBonus: 0.01,
        unlockBonusLabel: '#OnlineSensations: Curren ~~drags~~ invites you for her #SpecialCollabs!',
        // Not permanent (owner, 2026-11-15): ends with Curren and Mejiro week, at the reset of Nov 22.
        unlockBonusUntil: new Date('2026-11-22T15:00:00Z'),
        openers: [
            { id: 'os.celebrate', name: "#Celebrate", text: "{user}, it's time to #Celebrate! It took so much #Preparation but we finally got #ThreeMillionFollowers on release! Thank you for being my #FavoriteManager, and it's time to get a bazillion more! #WorkHard", tags: ['collab'] },
            { id: 'os.eyes-only', name: "#ForYourEyesOnly", text: "{user}, it's such a long dayyyy~ #SoTired It was fun but a #DozenDresses takes so long for the producers... So I just want to *closes door behind* show you something #ForYourEyesOnly~\n...ya like it, m'fated #BelovedManager? shh, it's only for you now... and maybe when we truly #BecomeAPair~", tags: ['collab'] },
            { id: 'os.rickey', name: "#CopanoRickey", text: "Hey {user}, have you seen that #Viral Umastagram photo? The #Rickey☆Buzz one? She wanted to raise 15 million #ChristmasOrnies... Either way, that's why we're streaming with her to garner more support! Here comes the #FengShui train! #CurrenxRickey #RickeyLuckyHappy", tags: ['collab'] },
            { id: 'os.loves', name: "#LovesOnlyYou", text: "#Woah #Surprised Loves? What are you doing here?! I'm surprised you'd be #WalkingAround- oh my god you're #LiveStreaming! {user}, get in here! Introducing to everyone, #TheBestManager that Tracen can ask for! And also mine~ #CurrensManager #CurrenxLoves\n-# {user} became so famous that even Montjeu #L'ArcChampion requested a collaboration! For the next 50 runs, gain a 4% chance of getting an entry in {set_name}.", tags: ['collab'], boost: { tag: 'collab', chance: 0.04, runs: 50 } },
            { id: 'os.tosen', name: "#TosenJordan", text: "You know Tosen right? Yeah, her #FancyNails are amazing! Look how that fits her #CircusCostume though! We *have* to make one- yes {user}-chan... #ComeOn have you not seen Gojo-kun?! You can do the same! #CurrenxTosen #IWantGojoKun #MakeMeMarin", tags: ['collab'] },
            { id: 'os.gold-city', name: "#GoldCity", text: "Ugh, I want to actually do a #RealCollab with Gold City but she's always busy... Last time she even asked if you'd be her #UmastaCameraman; when are you doing *my* photos huh {user}-chan? Come onnn, at least act like a #RealMan~ #CityWaitingRoom #SpoilYourPrincess", tags: ['collab'] },
            { id: 'os.transcend', name: "#Transcend", text: "Transcend said thanks for the collab, {user}-chan! Her followers went #Explosive overnight, and she called Curren a total #Charisma~ Now she's offering a whole jar of #Hachimi for intel on #TheBestManager... sorry Trans-chan, that scoop is #NotForSale! #CurrenxTranscend", tags: ['collab'] },
            { id: 'os.falcon', name: "#SmartFalcon", text: "#TwoTrillionFans has become so popular #OhMyFreakinGod! Smart Falcon is so #UmadolFamoussss it's insane! {user}, we have to come support one of her #GrandLive concerts, please please-please#PWEASE! I will even do #ProperTraining this time! #FalconConcertIncoming #MoodBoost", tags: ['collab'] },
            { id: 'os.akebono', name: "#HishiAkebono", text: "{user}-chan, have you thought of #VarietyPosting? Yeah, Akebono is soooo good at it #Exasperated (It's a #FancyWord I just learned!) Yes {user}, we must do something #NewAndCool today- What do you mean we have #StaminaTraining?! Nooooo! #ReleaseCurren", tags: ['collab'] },
            { id: 'os.taiki', name: "#TaikiShuttle", text: "Ugh, Taiki just doesn't #NoticeMyRivalry at all! She's so #PartyFun and her Texan burgers are so #Deliciousss... That's right! {user}, time to make some noise in UmaTube! Surely we can get a collab out of her! #MakeCurrenNoticeableAgain", tags: ['collab'] },
            { id: 'os.biko', name: "#BikoPegasus", text: "Biko's got a new #UmaTokPost? Oh my GAWDDD I love Biko! Have you seen her animations? Her #PowerRanger series is also soooo cool... wait... You got me a #RangerCollab?! No weiii! (#PalmerHelios taught me that!) Thank you shooo much {user}! Time to get my #DressUp ready! #CurrenxBiko #PinkRanger", tags: ['collab'] },
            { id: 'os.helios', name: "#DaitakuHelios", text: "Wei weeeiiii! {user}, I've heard of how gyatdamnnn vibey you are! So here's the thing Torepiii *wink*: Gold City and I have been doing a pretty s'mexy looksmaxxing Zombie☆Makeover, and I think Curren be such a cutieee, frfr! I'll be looking for six or seven- HAHAH SIX SEVENNN- more ladies, so hook me up... and also ||teach me how to bag Daiichi-ojou too pweaseee!|| See ya, Helios☆Out! #LookAtHelios #ScaryCurren #DoveyVibey", tags: ['collab'] },
            { id: 'os.chu', name: "#ChuChuChallenge", text: "{user}-chan! Everyone on UmaTok is doing the #ChuChuChallenge, so obviously Curren does it the #Kawaiiest~ Got the #FancyCam ready? Here we go! Chu♡ Chu♡ Chu♡... wait, why are you smiling at me like that?! S-stop, Curren’s supposed to be #Unshakeable! Curren is NOT ドキドキ #Flustered right now! ...Ugh, my face is so warm.. Cut, CUT! Another take! バカ！ #CurrenxTrainer #ChuChuChallenge #DummyTrainer #IHateTrainer\n-# As #Revenge, Curren Chan vows to #TireYouOut with more #SpecialCollabs. For the next 50 runs, gain a 4% chance of getting an entry in {set_name}.", tags: ['collab'], boost: { tag: 'collab', chance: 0.04, runs: 50 }, media: 'chu-chu-challenge.mp4', credit: 'Video: <https://youtu.be/hJ78i-6uwGM>' },
        ],
    },
    {
        id: 'mejiro-estate',
        number: '3',
        name: 'The Mejiro Estate',
        requires: 'set1.mejiro',
        // Paused 2026-11-10 for the redesign; resumed 2026-11-15 (owner), with the new lines,
        // Ramonu's Remedial Rehearsal and the guests.
        openers: [
            { id: 'mejiro.grandmother', name: "Grandmother", text: "Ah, so you are {user}, the trainer the girls cannot stop writing home about. Do come in; you are very welcome here.\nYou see, this family has chased one dream for a very long time, and I am told you have been helping the girls carry it. They are all rather fond of you.\nTea is at three in the east garden, and I should be glad of your company. Do mind the pond, dear, and do keep McQueen away from the dessert cart until after dinner; I am told she has a plan. Not that she is being terribly discreet about it, hoho." },
            { id: 'mejiro.mcqueen', name: "Mejiro McQueen", text: "ごきげんよう, {user}-san. Welcome to the Mejiro Estate. I shall be your guide this afternoon, desu wa. The garden, the pond, the trophy room where the Tenno Sho shield shall one day hang... and the patisserie cart, which simply happens to lie on our route. *Ahem.* You know me, Trainer-san, one parfait is perfectly reasonable.\n...Gold Ship? ...Why the h- why would she be in the hedge? I refuse to dignify it. Shall we?", after: ['mejiro.grandmother'] },
            { id: 'mejiro.ryan', name: "Mejiro Ryan", text: "{user}-san, glad to see you here! *waves* Grandmother made me wear a dress tonight, for you, and... it's frilly. Very frilly... I told myself it's fine: shoulders back, chin up, it's basically posture training. Let's Muscle!\n...It's not working. *sigh* Everyone keeps saying it looks nice, but they're just being polite, right? Kuu~... this is exactly the chapter where the heroine flees to the balcony...\n...Oh, did I say that out loud? W-well, we do have a batting cage out back. Want to come with me? ...McQueen insists it's for guests.", after: ['mejiro.grandmother'] },
            { id: 'mejiro.dober', name: "Mejiro Dober", text: "{user}. ...You came. I'd rather you didn't wander off now. ...Look, I know the Mejiros have appearances to keep up, but having the Satonos over tonight is a bit much for me. Men in suits, and everyone looks so poised... I just feel small next to them.\nYou always say I'm enough, just the way I am. ...F-forget I said that. And what do you mean my ears are twitching? 別に... Just shut up and have this ginger tea that definitely wasn't premade.\n\"Bell-chan~?\" Oh, my dad? ...I'll go pummel him real quick. And *you* too, if you ever *tattle*.", after: ['mejiro.grandmother'] },
            { id: 'mejiro.palmer', name: "Mejiro Palmer", text: "{user}! Okay, so I, Palmer-san, complimented Grandmother's gown last Christmas, and she made me dance. Tonight it's your turn, I already told her. Sorry not sorry~\nTwo rules: don't step on her feet, and do NOT bolt halfway through. Running away at full speed is Palmer-san's move, ssho~?\nOh, Helios? It's for a surprise, okay? Besties gotta protect 'em #SweetieSecrecies! Sounds just like her, eh?", after: ['mejiro.grandmother'] },
            { id: 'mejiro.ardan', name: "Mejiro Ardan", text: "Good evening, {user}-san. ...My my, you look tired. Business talk with the Satonos, I take it? No overdoing it, Trainer-san... めっ！ Fufu, Creek-san taught me that one.\nI had the kitchen brew a pot of herbal tea. Oh yes, Baaya's recipe; she swears by it. I added a few notes of my own. And yes, before any dancing. ...You're fine, you say? Fufu. Hush, and drink. The moon is lovely tonight, isn't it?\nOh dear, your shoulders are up by your ears again. Nervous, are we? I've watched you practise; you are far better than you think, and \"I can't dance\" is not an answer I accept tonight. 参りましょう。", after: ['mejiro.grandmother'] },
            { id: 'mejiro.bright', name: "Mejiro Bright", text: "...zzz... oh? Ah~ {user}-sama, good evening~ I dozed off while sewing, desu wa~ Look: a tiny suit for Maki-chan, just like yours~ Now she can come to the party with you too. Ufufu~\nYou came to fetch me for... the party? Oh, right. I'll be down in a moment~ But hold still first... Yes, the length is perfect~ Oh, what was I measuring? It gets rather cold here in winter, so I'm knitting you a scarf. Well, the beginnings of one anyway. It will be ready by winter... next winter, perhaps. Good things take their time, after all~", after: ['mejiro.grandmother'] },
            { id: 'mejiro.ramonu', name: "Mejiro Ramonu", text: "Ah, {user}. Your arrival is appreciated. Offer me your arm. Mmm... you're warm.\n...Still thinking about our training analysis? How... boorish of you. First the Symbolis, and now this. Eyes here, if you please. ...There we go. Good. Look all you want; I did *not* dress like this for no one, after all.\nArdan is dancing tonight, you see. Isn't her stubbornness lovely? You had better keep up too. The track can wait until tomorrow... tonight, it's just you and me.", after: ['mejiro.grandmother'], outcomes: RAMONU_OUTCOMES, heldUntilPassed: 'mejiro.rehearsal' },
            { id: 'mejiro.photo', name: "The Family Photograph", text: "Everyone, gather round. No, {user}, I shall take this one myself. I have taken plenty of these with them, after all.\nRamonu, in the centre; yes, just like that. You look radiant, dear. McQueen, the cake can wait. ...Hoho, am I wrong? Ryan, it looks lovely, stop tugging the hem. Dober, eyes up; nobody is looking at anyone but you, and that is the point. Palmer, wake Bright. Brighttt, eyes here... yes, good. Ardan, beside your sister, please.\nVery well... there. One for the album. Now then, {user}: how does it feel, knowing that every road these girls ever ran somehow led them to you?\nThey are all smiling at you, you know. I would say that settles it. Welcome to the Mejiro Family, {user}.", after: ['mejiro.grandmother', 'mejiro.mcqueen', 'mejiro.ryan', 'mejiro.dober', 'mejiro.palmer', 'mejiro.ardan', 'mejiro.bright', 'mejiro.ramonu'], claimsSet: true, media: 'mejiro-family-photograph.jpg', credit: 'Art: <https://x.com/mokumoku_warabi/status/1783425000428757341>' },
            // An extra (owner, 2026-11-15): only through Ramonu's lesson boost or a lost lesson's guarantee.
            { id: 'mejiro.rehearsal', name: "Ramonu's Remedial Rehearsal", text: "Ah, {user}. Welcome back. We both know why you are here: your footwork has become... rather insufficient. Eyes on me, not on your feet. Now, shall we begin?", after: ['mejiro.ramonu'], extra: true, outcomes: REHEARSAL_OUTCOMES, forcedSuccess: REHEARSAL_FORCED },
            // Guests (owner, 2026-11-15): extras of their own, only through the guest slice (`guestSlice`).
            // Each unlocks with its counterpart Mejiro (owner, 2026-11-18): Helios with Palmer, the Symbolis with Ramonu, the rest with McQueen.
            { id: "guest.helios", name: "#MejiroAfterParty", text: "Weeei, Tore-pippi! SURPRIIISE~☆ ...Huh? You didn't expect me?! ぴえん... #DJHelios is literally everywhere, no cap! Okok, so why am I here? Pama-chin was like \"I wanna party\", and also like \"my テンアゲ playlist deserves to be heard by ALL the Meji-uwus!\", and I was like, say less! So I made her smuggle my decks into the ballroom, and Grandmother said \"one hour\". ONE HOUR?! よいちょまる, that's basically a #MusicalEternity, frfr! The whole Estate's gonna be shook, ya know! Oh, it's timeeeee! {user}, get on the floor, Pama-chin's already mega age-age! #MejiroAfterParty #ZuttomoDJ #BakunigeBPM", after: ['mejiro.palmer'], extra: true, guest: true, outcomes: HELIOS_OUTCOMES, heldUntilPassed: 'mejiro.rehearsal' },
            { id: "guest.satono", name: "Satono & Kita", text: "Diamond: \"Good evening, {user}-san. McQueen-san invited the Satono house to dinner, along with some... discussions. Ah, you have informed McQueen-san... how thoughtful of you. Speaking of which, I may have brought a plus-one... fufu.\"\nKitasan: \"Wasshoi, Trainer-san! Dia-chan, this place is HUGE! Can we have a festival in the east garden? Just a little one? ドドン!\"\nDiamond: \"Kita-chan, it's a dinner party. ...ふむふむ. Then again, nobody has ever tried. A jinx worth breaking, perhaps? Trainer-san, would you mind letting McQueen-san know of our little plan?~\"\nMcQueen: \"Ah, right on time! Welcome to the Mejiro Estate. A festival? ...We shall see, desu wa. Thank you for greeting them for me, Trainer-san. Please, come in!\"", after: ['mejiro.mcqueen'], extra: true, guest: true },
            { id: "guest.goldship", name: "Golshi's Crashdown", text: "Gorushi-chan, out of the hedge and into the ballroom! Target: McQueen! GORUSHI DROPKIIICK~!! ...She dodged?! Kkaa! {user}, you saw that, right? Missed her again. I always miss her... Not like THAT. Oi, I *said* don't look at me like that.\nAnyways. Here, hold this: a KFC bucket, family size. And yes, a parfait for McQueen... what? Don't ask where I got it. I'm so nice, you know?☆\nNow listen up: I may have failed this time, but next time, I'll come in through the chandelier with my water gun! ...What do you mean you don't want to get involved? You're on rope duty, end of story. Yes, you have to! Gorushi-sama has spoken~ じゃあね, gotta prepare my next escapade!", after: ['mejiro.mcqueen'], extra: true, guest: true },
            { id: "guest.symboli", name: "The Symboli-cs", text: "Rudolf: \"Good evening, {user}-kun. I suppose you're aware already, but we come at Ramonu's invitation in particular. After all, she once called our lunches *boring*, so tonight I intend to prove otherwise. Our two houses at one table... rather Symboli-c, wouldn't you say?\"\nSirius: \"...And that's why she calls them boring. Unbelievable. Evening, Trainer. Hmm... must say you look pretty good tonight, puppy~ Either way, I came to watch the Emperor squirm. Now be a good puppy and fetch me a drink while she does~\"\nRamonu: \"*Excuse me*, Sirius? Fawn over your own. Good evening, Symbolis; we have things to discuss. And Trainer... you had *better* not have enjoyed that.\"", after: ['mejiro.ramonu'], extra: true, guest: true, outcomes: SYMBOLI_OUTCOMES },
            { id: "guest.teio", name: "Teio's Tag-along", text: "Hey hey, {user}! Kaichou brought me as her plus-one, so Teio-sama is officially Symboli-house company tonight! Did you see McQueen's face when I walked in? Priceless~\nWell yeaaa, I'm still her rival, of course! Like, look at this pose I made to tease her! Like it?~\n...But hey, realsies. Don't tell her I said this, but she looks really happy tonight. Guess that's your fault, huh? Hehe~\nNow come on, Trainer. One Teio Step with me, then we're raiding the kitchen for はちみー. Muteki!", after: ['mejiro.mcqueen'], extra: true, guest: true, media: 'halloween-pose.mp4', credit: 'Video: <https://youtube.com/shorts/l-8i2u6T4CM>', outcomes: TEIO_OUTCOMES },
        ],
    },
    // Owner, 2026-11-22: Set 1.2, the Matikanes' set (and a home for new lobby lines):
    // Machitan and Matikanefukukitaru, moved from Set 1 (now Set 1.1). Counts as a set from 12 lines.
    {
        id: 'set1-2',
        number: '1.2',
        name: 'Lobby Loungers 2',
        countsFrom: 12,
        openers: [
        // Owner, 2026-11-22: Machitan moved here from Set 1 (id kept: finds are stored by it).
        { id: 'set1.matikane', name: 'Matikanetannhauser', text: "Wasshoi~ *trips* Oooooow!... ooh- *tears up, sniffles*, I'm okay, {user}! You're here now! Please come take a look at your trainee!" },
        // Owner, 2026-11-15: with Machitan, she opens Fuku-chan's Fortune Tent (see fortune.ts). From TENT_OPENS only.
        { id: 'set1-2.fukukitaru', name: 'Matikanefukukitaru', text: "Mumu...! {user}-san, Shiraoki-sama's oracle was right, you came! The run is done, and my crystal ball says the results are lucky. ...It also says something about a tent, and Machitan. I'm sure it's nothing! Namu, namu!", opensAt: TENT_OPENS },
        ],
    },
    // Owner, 2026-12-07: Tracen After Dark, part 1 (docs/special-sets/after-dark.md).
    // Dorm life after lights-out; part 2 (the Enforcers) comes later as its own set.
    {
        id: 'after-dark',
        number: '5.1',
        name: 'Tracen After Dark: Rule-breakers',
        openers: [
        { id: 'after-dark.cafeteria', name: "Cafeteria Stash", text: "Oh, hi {user}-san. Your trainee is back at rest? Good.\nWhy am I here? The head lady of the cafeteria always leaves some snacks for me at night. Well... yeah, she knew I'd have a run tonight. Even without a race soon, gotta get prepared, right?\nDon't tell anyone about this stash, okay? I need to get back soon, or Fuji will be scolding...", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.frontview', name: "Late-Night Front View", text: "Ah, evening {user}-san. It's pretty cool tonight, yes? How did the preparations go? ...Ah, good to hear.\nOh, you heard about my request to Groove? Yeah, I mean... would you not want to run some more with such great views? Alone, with cool air running through my body, the front view all to myself... I think it's pretty nice.\nThanks for worrying about me. I understand rest is also important, so I'll head back. Well, after one more lap. Of the entire school. You can join me if you want.", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.tagalong', name: "Tired Tagalong", text: "Oh, {user}-san... Hah, one moment... Hi, Trainer...-san... Suzuka-san runs s-so fast, hah...\nYeah, she asked me to come along on one of her late-night runs, and who am I to say no to a run *with* a friend? But I'm namara tired now, and... what time is it... OH CARROTS, IT'S PAST CURFEW?! I–hah–I have to tell Suzuka-san and rush back to the dorm! Sorry, gotta go!", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.flightsim', name: "Flight Simulator", text: "Teio: Oh, Trainer! Hi! We're playing this flight shooting game, and Teio-sama's on a winning streak, so don't tell Kaichou we're still up!\nMaya: Oh hey, {user}-chan~ Maya's been locked in on ConflictCat for a while... You should see Maya's F-22! Pew pew, everyone's down! Maya's taking off for one more round!\nTeio: Yay! One more! ...Orrr maybe... five more.\nUrara: Ooooh, can Urara's plane be a carrot? Waaah~!", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.mahjong', name: "Mahjong Mafia", text: "Rulership: So you've arrived, {user}. Come in. We have some special guests tonight. Oh, and this stays a secret.\nSirius: Well, if it isn't the puppy. You look ready for all of us... especially me~\nFesta: Pfft. Pipe down and draw your tile. Alright, my turn. Trainer, if you will, wait a bit, we're almost done. Well... once Gimlet and Vodka are done, that is.\nGimlet: Hmm. Chii. ...Even this tile shall be intoxicated by me.\nVodka: Pon! Hah, kakkee! Gimu-senpai, watch this, I'm going full thr–\nDaiwa: VODKAAAA! It's past lights-out and you're not in our room! ...Mahjong?! MAHJONG?! And you're *losing*?!\nVodka: H-HEY! Pipe down! How did you get in here?! And how would you know I'm losing anyway?!–\nSirius: Heh. Thanks for the discard, Vodka. Ron. That 8 bam was very nice. Like it, puppy?\nVodka: Wha– that's so dasse!!\nRulership: Nice! Next hand's mi– *rings* ...Hm. Air Groove-san just sent a LANE. It says \"I know.\" ...Everyone. Scatter.\nGimlet: Oh. Oh sh–\nDaiwa: Hey! This is PG-13!", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.movienight', name: "Horror Movie Night", text: "Heart: Ah, {user}, you're just in time! Welcome to our late-night show, featuring... wait for it... a horror double feature: sharks, then ghosts! Be bold, be brave!\nTranscend: Fun fact, the shark one was shot in eleven days. Low budget, high vibes.\nPandora: Wait, why am I here then?! Heart, you tricked me! It's alright, I'm a genius, I'm not scared. It's fine. It's fine...\nPrincess: I'm not scared of sharks! Sharks can be punched! ...It's the second one I'm worried about.\nFlash: As long as there are no zombies, that's all. A rotting body could not possibly move like that.\nHeart: Oooh, the lights have dimmed out! Get comfy, Trainer!", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.fangs', name: "Fangs & Footnotes", text: "Duramente: Oh... oh my. She... she did that?! Does he even have blood?! But– but I thought the Cullens– why would he cut himself–......\nRob Roy: Oh, hello, Duramente-san! Enjoying a read at this hour?\nDuramente: W-WHA–?! ZENNO?! {user} TOO?!\nRob Roy: Yes! We're closing up now, since it's almost curfew. I'm surprised you didn't notice the lights dimming... it's fine, I tend to go unnoticed anyway. Fufu.\nDuramente: ...Ah. Yes. I've just been... hooked on this vampire thing. Dracula, for now. Have you noticed how different every interpretation of vampires is? And sunlight being their weakness? Tachyon once told me it must be the UV, and that makes no sense at all!\nRob Roy: Mhm... you seem very interested in this topic! How about this: I'll check the book out for you, after hours, just this once... but return it on time, okay?", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.evilplan', name: "Windy-chan's Evil Plan", text: "Windy: にししっ！ {user}, you're just in time, noda! Welcome to Windy-chan's evil plan: a pitfall right outside the dorm gate! When the night patrol walks by... gabu!\nTurbo: Hey Trainer! Turbo dug the whole thing at full blast! Vroom vroom! ...Turbo's arms are dead now though, haiii...\nRoyce: Fascinating. The nighttime \"villain\" character has excellent time performance. If we can have you use this for races, you'll be dominating in no time. Taking notes for Royce-chan's next persona.\nBiko: Stop right there, Windy! Justice Biko won't let you trap the patrol! The patrol is an ally of justice too!\nWindy: Then you're on lookout, hero! Unless you're scared of the dark, noda?\nBiko: I-I'm not scared! ...It's just, um. Very dark. Trainer, get over here. There. Stand next to me.", opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.experiment', name: "3 AM Experiment", text: "Tachyon: Ahaha, {user}-kun, perfect timing! I've been waiting for my favourite guinea pig-kun, and as you can see, my 3 AM experiment needs a subject. Hold out your arm.\nDantsu: Ehehe... Tachyon-chan asked me for a late-night snack, so I made cheese toast! ...And somehow I'm the lab assistant now?\nPocket: TACHYON! FOR GOD'S SAKE, IT'S SO LATE! Turn that light off, I can't sleep! ...Wait, you're experimenting on my partner?! Wash your neck and wait!\nCafe: ...Tachyon-san. I can see the light under your door. Again.\nPocket: GAH! Cafe! Don't sneak up– and stop smiling at whatever's behind me!!\nTachyon: ククッ... I can never sneak anything past you lot, can I. Anyway, guinea pig, I hope the results go well! Gotta go, アーッハッハッハ~", outcomes: EXPERIMENT_OUTCOMES, opensAt: AFTER_DARK_OPENS },
        { id: 'after-dark.getinthecar', name: "...Get in the Car!", text: "Stay Gold: Wahoo, {user}. Surprised you're out here. The gate's locked, so the journey starts over the wall. ...Well, you're here now. Coming?\n*A red supercar rolls up, headlights off.*\nMaru: Evening, night owls~ Just saw y'all standing there. Going somewhere? Onee-san's out for a midnight drive, and Tacchan's all warmed up. ...Get in the car.\nStay Gold: ...Huh. Didn't expect to have an outing that easily. Oh well, a good journey has detours. Alright, let me just hop over the wall...", media: 'stay-gold-get-in-the-car.mp4', credit: 'Video: <https://x.com/TheSafeAnnaAnon/status/2053956931832926545>', opensAt: AFTER_DARK_OPENS },
        // Owner, 2026-12-23: the Victory Club joins Set 5.1 with the Set 5.2 launch (full 5.1 sets reopen).
        { id: 'after-dark.victoryclub', name: "Victory Club After Hours", text: "Bakushin: {user}-san! Welcome to the Victory Club's top-secret midnight meeting! Agenda item one: sakura mochi! Which I ran an entire 1,450 meters to get! Practically a Mile! Bakushiiin!\nChiyono: Shh, Bakushin-san! ...Ah, Trainer-san! I made the anko myself. Chiyonote, entry forty: \"A good snack at midnight beats a good carrot at noon\"!\nLaurel: Fufu, and I brought financiers from home. Se-no... Victory!\nChitose: Food is medicine. Even at this hour... in moderation.\nLaurel: ...Fufu. Did anyone else hear footsteps?", opensAt: AFTER_DARK_2_OPENS },
        ],
    },
    // Owner, 2026-12-23: Tracen After Dark, part 2 (docs/special-sets/after-dark.md).
    // Each catch opens once its Set 5.1 scene is found (`after`); the finale once everything else is.
    {
        id: 'after-dark-2',
        number: '5.2',
        name: 'Tracen After Dark: Enforcers',
        openers: [
        { id: 'after-dark-2.hole', name: "Officer Down (a Hole)", text: "Fenomeno: Night patrol, reporting in, {user}-Boss! Honkan has spotted a light in the lobby at this hour: your run has finished, de arimasu! Proceeding along the dorm gate– *WHUMP*\nFenomeno: ...Boss. Honkan is in a hole. A very deep hole. ...It is not a ghost hole. It is NOT a ghost hole.\nWindy (from the bushes): にししっ！ Gabu!\nTurbo: Haha! Turbo dug that at full blast! ...Wait. Turbo didn't say that. Turbo was asleep the whole time!\nRoyce: Fascinating. \"Officer in a pit\": excellent reaction data. Switching to Royce-chan's \"innocent bystander\" character... now.\nBiko: Officer! Hang on! My dad's a police officer, so Justice Biko never leaves one behind! ...It's really dark down there. Trainer, hold my hand.", after: ['after-dark.evilplan'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.door', name: "Curfew at the Door", text: "Fuji: Fufu, welcome back, pony-chans. A little late, aren't we, Spe-chan? ...And Oguri, is that a rice cooker under your arm?\nSpe: W-w-we were just... t-training! Y-yes! N-night training! R-right, {user}-san?! It's n-namara important for... for... s-stamina!\nOguri: ...Mu. It was empty when I found it.\nSuzuka: ...Good evening, Fuji. Sorry, I did one more lap. Of the entire school.\nFuji: Fufu. Then the rice cooker goes back to the cafeteria, and the three of you go to bed. I'll let the rest slide. Just this once. A small kiseki, for tonight.\nOguri: ...Mu. But I'm still hungry...", after: ['after-dark.cafeteria', 'after-dark.tagalong', 'after-dark.frontview'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.queen', name: "The Queen's Checkmate", text: "Groove: Kisama, {user}. Out at this hour... the run, I suppose. Fine. Now. Rulership. Where do you think you're going with that box under your arm?\nRulership: ...Air Groove-san. This is... a lunchbox.\nGroove: It is rattling.\nVodka: R-run, Gimu-senpai!\nGimlet: Hah! Let the night be intoxicated by our esc– *thud* ...A wall.\nGroove: Kiseki. I can see the light under your door. Just because I wasn't on time to catch the Mahjong Mafia–\nMahjong Mafia (from down the hall): HEY!\nGroove: –doesn't mean you can fiddle with your pen. Bed, now. ...And you, Rulership. My room.\nRulership: Fine. Checkmate, then. A queen's move I didn't read. ...Your room? Then at least let me bring the board. Best of three. ...No? Trainer, did you see this?! Yadaaaaaa~ All of creation is a trash game!!", after: ['after-dark.mahjong'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.garlic', name: "Garlic & Guru-nee", text: "Groove: Evening, Zenno. I see we're closing; do you mind if I return– Duramente?! At this hour??\nDuramente: G-Guru-nee?! This is– it's Dracula. For research. On... the strongest.\nRob Roy: She's checking it out properly! After hours, but properly!\nGroove: ...Hmph. Then read it in bed, under a proper lamp. Your eyes matter for racing too. {user} will tell you the same.\nDuramente: ......Yes, Guru-nee. ...You won't tell anyone?\nGroove: Kisama. Bed.", after: ['after-dark.fangs'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.confiscated', name: "Confiscated-ssu", text: "Bamboo: OSU! {user}-san, Disciplinary Committee night round-ssu! What's all this noise after lights-out-ssu?!\nBakushin: Ah! Bamboo-san! As class president, I was... um... inspecting the kitchen! Thoroughly! With my mouth!\nChiyono: Chiyonote, entry forty-one: \"When the committee comes, hide the mochi\"...!\nLaurel: Fufu... Bamboo-san, would you like a financier with that? Se-no... bribery?\nBamboo: ...Is that sakura mochi-ssu? ...Confiscated-ssu. *munch* ...Okay, that's really good-ssu.", after: ['after-dark.victoryclub'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.luna', name: "Luna's Wingman", text: "Rudolf: Teio, Teio! Look, the carrot plane can do a barrel roll!\nTeio: Kaichou, you're doing the Luna face again... Not that I'm complaining.\nMaya: Luna-chan's on Maya's wing! Do you copy?\nRudolf: I copy~! Fufu...\nUrara: Waaah! The carrot is flying!\nRudolf: ...Ah. {user}-kun. Good evening. This is, of course... purely for council review.\nTeio: She's been here for an hour.\nRudolf: ...Fufu. Then come in. Take a controller, Trainer-kun. Luna could use a wingman. One more round, and then everyone goes to sleep. ...Probably.", after: ['after-dark.flightsim'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.jumpscare', name: "Jump Scare of Fate", text: "Epiphaneia: {user}! The Voice of Fate says it's LIGHTS OUT! *slams the door open*\nEveryone: AAAAAAAAHHH!!\nPandora: I-I wasn't scared! I'm a genius! It's fine! It's... it's fine...\nPrincess: I almost punched her! ...Wait, she *can* be punched. That's a relief.\nHeart: Be bold, be brave... b-but knock first!\nFlash: ...Statistically, that was the scariest part of the film.\nEpiphaneia: ...Wait. Did I just scare everyone? ...That's fate too! Now, BED!\nFuku (poking her head in): Ooh, who mentioned fate? Mumu... my crystal ball says an early night will help everyone run well tomorrow! Namu, namu!", after: ['after-dark.movienight'], opensAt: AFTER_DARK_2_OPENS },
        { id: 'after-dark-2.gate', name: "...Get Off the Gate!", text: "Hishiama: Oi oi oi... Stay Gold?! What're you doing up on the gate?!\nStay Gold: ...Hanging around. Ma, a good journey has detours. This one's just... pointier.\nMaru (from the car, engine running): Ste-chan~? Onee-san's still idling here! Are you still coming, or? Tacchan's getting impatient~\nHishiama: Hold still, I'm getting the ladder! ...And you, {user}! You were about to get in that car, weren't you?!\nStay Gold: Mm. Let's get caught quietly.\n-# Hishi Amazon was mad. *Very* mad. Not necessarily at you, but still. Somehow Stego and Maru-chan still went on their trip that night (Maruzensky really knows her way around, with her *maturity* and all), but now you're all grounded. Well, the school bell is still pretty fun. Maybe Curren can drag you around. Maybe. She's pretty mad you can't have parfait dates though... who taught her that?!\n-# Tracen After Dark is off for you for the next 30 runs, but you gain a 2% chance of a special for those runs.", after: ['after-dark.getinthecar'], opensAt: AFTER_DARK_2_OPENS, outcomes: GROUNDED_OUTCOMES },
        // The finale: only once every other line of Sets 5.1 and 5.2 is found (owner, 2026-12-23).
        { id: 'after-dark-2.finale', name: "Night Check Report", text: "Hishiama: Alright, night check! Report in. Who caught what?\nFenomeno: Honkan reports... one pit, one villain, one hero, de arimasu. Honkan is still a little muddy.\nFuji: Two late pony-chans and one rice cooker, returned. Fufu.\nBamboo: One Victory Club meeting-ssu! Mochi confiscated-ssu! ...The evidence was eaten-ssu.\nGroove: The Mahjong Mafia. Partially. And one manga artist. ...Kaichou, where were *you*?\nRudolf: Reviewing... aviation. For the council. Thoroughly.\nEpiphaneia: And I woke up the whole east wing! Fate!\nHishiama: ...Plus one on the gate. Yes, *on*. So everyone's accounted for– wait. Oi, {user}. You've been out all night too, haven't you? Get to bed, now. You still have us to look after, remember?\nFuji: Fufu. Indeed. Good night, Trainer. Lights out, everyone.\n---\nAs you are about to head to bed, you feel a tug from... a paw?! \"Hey... you free to talk to Kaichou?\"\n-# (To be continued.)", after: ['after-dark.cafeteria', 'after-dark.frontview', 'after-dark.tagalong', 'after-dark.flightsim', 'after-dark.mahjong', 'after-dark.movienight', 'after-dark.fangs', 'after-dark.evilplan', 'after-dark.experiment', 'after-dark.getinthecar', 'after-dark.victoryclub', 'after-dark-2.hole', 'after-dark-2.door', 'after-dark-2.queen', 'after-dark-2.garlic', 'after-dark-2.confiscated', 'after-dark-2.luna', 'after-dark-2.jumpscare', 'after-dark-2.gate'], opensAt: AFTER_DARK_2_OPENS },
        ],
    },
    // Owner, 2026-12-24: Tracen After Dark, part 3 (docs/special-sets/after-dark.md).
    // A story, not a pool: once Night Check Report is found, a trainer's next
    // pings are these, in order, one per run (forced.ts, the `story` source).
    {
        id: 'after-dark-3',
        number: '5.3',
        name: 'Tracen After Dark: The Tireless',
        requires: 'after-dark-2.finale',
        story: true,
        openers: [
        { id: 'after-dark-3.luna', name: "Luna-chan", text: "Rudolf: ...Ah. Excuse the pile of suggestions. Probably Suzuka asking for her morning runs... again... *sighs* This girl sure is persistent. ...Ahem, anyways.\nLuna: Good evening! I'm Luna-chan! I'm Rudolf's friend. Do I sound cute? She insists I'm not her, by the way.\nRudolf: ...She is not me, of course. Good evening, {user}-kun.\n*That's some good ventriloquism. Did Marche Lorraine help her?*\nLuna: Rudolf's been on the same suggestion for an hour... well, before she met everyone outside. But anyways, the harder she tries to sleep, the wider awake she gets. So she does paperwork. Alone. Again.\nRudolf: Well, you see, the students still keep their guard up around me. I'd like them to come closer. I even considered learning magic tricks, like Fuji Kiseki.\nLuna: So she got me instead. I'm much cheaper than a magic kit. And quite versatile! ...Apart from being stuck on her arm.\nRudolf: ...Either way. I was only mooning over these papers, Luna.\nLuna: See? She makes puns when she's lonely. ...That one was bad, Rudolf.\n*Yeah, that's just Maru-chan. She's tried enough to pick up the tricks though, huh...*\nRudolf: ...Shush. Either way, there's something I want to tell you...", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.notkaichou', name: "Not Kaichou,", text: "Rudolf: ...It's about Teio. Which, I presume, you must have known.\n*Ah, the Derby. Of course.*\nLuna: She isn't in her room, {user}. She's sitting out by the track. Race suit and all.\nRudolf: And how would you know that?\nLuna: I'm Luna-chan, I know things! ...That, and, Rudolf checked. Twice.\nRudolf: You see... if I go, she won't see me as a confidant. She'll see Kaichou, probably grin, say \"yoyuu, yoyuu!\", and show me the invincible Teio-sama. Of course she does. She cares. But...\nLuna: That's why you're here, Trainer! Please talk to her. Help her out. ...And after that, Rudolf can go. Just Rudolf.\nRudolf: ...When did you become so wise?\nLuna: I'm you when nobody's watching. ...I mean. I'm Luna-chan!", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.teiostep', name: "Teio Step", text: "Teio: ...Oh. Hey, {user}. Caught me. Couldn't sleep, so I came out here. ...Yeah, I put the race suit on. Don't laugh! I'll actually pout otherwise.\n*With every pause, the air gets heavier.*\nTeio: Tan, tan, ta-tan. Teio Step! With my fingers. The doctor says no hopping for a while. Shucks for me, eh?\nTeio: I won the Derby, you know. Yoyuu. Still undefeated. ...Then my leg went and cracked, and now the Kikuka Sho is a \"we'll see\", and I have to go to the doctor's and I'm scared of needles... I kid. ...Sorta.\n*Something glistens at the edge of her eye.*\nTeio: Maya was flying again tonight. Take off, barrel roll, \"I copy!\" She looks so happy up there. I used to feel like that every time I ran. Like I could just... go up. That's why... I called my best trick Sky-High Teio Step, you know? Just... fly. S-... Sky-High, eh?\nTeio: Everyone says the invincible Teio-sama will be back in no time. Even Kaichou said it, and she never says those things. Have you seen her confronting Oguri? ...I want to believe it too. Yoyuu, yoyuu. It's all going to be fine, right? ...So why does it feel like nothing?\n*You don't have an answer. So you sit down next to her, and tap it out on the bench. Tan, tan, ta-tan.*\nTeio: ...Thanks for being here. Keep it a secret from Kaichou, okay? She'd worry, then she'd make a pun, then I'd have to laugh. Just stay a bit. One more round. Tan, tan, ta-tan. Then I'll sleep. Probably.", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.justrudolf', name: "...Just Rudolf.", text: "*Speak of the devil. How... convenient. Not that Rudolf was discreet about hiding in an open field.*\nTeio: K-Kaichou?! I was just, um– yoyuu! Totally yoyuu!\nRudolf: Wait, Teio. ...Just sit and listen to me. I told you that you'd be back in no time. That was Kaichou talking. I have to. As the Student Council president... that's the least I can tell you.\nTeio: ...So it's not true then, Kaichou?\nRudolf: ...I– I don't know. I have no idea if it's true. Nobody does. That is what I should have said. That, and that I was frightened when I heard the news. I care plenty, you know. You brought up Oguri–\nTeio: HAEH?!\nRudolf: Yes, I know. I looked cool. She's scary. I get it. ...Also, I'm not here as Kaichou tonight. Just Rudolf to you.\nTeio: Ru... Rudo... nope. Can't. Buu... ...Kaichou. But a different Kaichou. That okay?\nRudolf: Fufu. That will do. ...It's alright if it feels empty for a while, Teio. Empty isn't the end, you know. It's room for the next thing. Tach– ahem, either way, I have faith in you, Teio. More than anyone else has given me anything. I promise you that.\n*The sky sure is blurry as fu– freak, right, freak, tonight.*\nTeio: ...Then when it heals, I'll step again. For real. I'll do the Sky-High thing too! Trainer, you gotta see it. But... Kaichou, I want... this Kaichou. Please see me fly.\nRudolf: Then it's a promise. Let me keep watching your future. ...Now, bed. Both of us. {user}-kun... thank you.\nLuna: I said thank you first!\n*Of course it's Maru-chan's techniques...*\nTeio: ...Kaichou. Why is your pocket talking?\nRudolf: ...It is not.\n*As they walk away, another pair of ears stands up in a still-lit Student Council room...*", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.lightlefton', name: "The Light Left On,", text: "*Ah, the... gardening? Groove. Clearly distressed...*\nGroove: Kisama. ...{user}. Ah, this? It's one of my hobbies. I like to see them grow, and the freshmen love it. Either way, I saw Kaichou and Teio walk back together. It seems like you did your job. I would have chastised Teio and forced her to sleep. *Sigh...*\nGroove: Then I saw this light. Kaichou never leaves a light on... not this late anyway. Even for her ventriloquism practice. So I came to check and... 'course she left in a hurry. Her pen isn't even capped.\nGroove: ...What? Don't stare. Someone has to finish these. Suzuka's morning-run request alone is four pages. Mattaku. This girl really needs a stern talking-to, huh.\nGroove: ...You can speak, you know. But anyway... Kaichou smiled tonight. A real one. It's not like I'm jealous, but... I'm quite curious how it would feel to... speak like this. You get on my nerves like this, by the way... but I wouldn't mind it. I just wonder how much it means, being catered to–\n*You cap the pen, and switch off the lamp. Shh. Bed.*\nGroove: ...Eei. That is MY line. I'm the one who sends you to bed, tawake. Just... let me...\n*And yet in the darkness, you can still see her eyes waver.*\nGroove: ...Just for a moment, then. Just, stay with me and listen. ...And you will tell no one about this. ...Thank you.\n[*Why waste time, say lot word when few word do trick?*](<https://www.youtube.com/watch?v=_K-L9uhsBLM>)", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.at3am', name: "...at 3 AM,", text: "*A crash from the lab wing. Then shouting.*\nGroove: ...Tachyon's up to something again. Go get her. I guess I've... oh, my. It's been an hour. ...Thank you, {user}. I suppose I shall walk you there.", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.again', name: "...Again.", text: "Pokke (through the door): TACHYOOON! You said you'd take my challenge! Don't you dare win and run!\nGroove: ...Turns out Kaichou was pretty smart to have left the lab a ways away.\nTachyon (through the door): Fuun, a challenge at this hour? Do come in, Pokke-kun! Mind the beakers!\nGroove: ...Of course. Those two.\nCafe: You two, shush it down! Or I will get my *friend* to deal with both of you...\n*That gulp was audible... and lasted half a second. These kids.*\nGroove: You know... her hiatus form came across my desk. Every box filled in. With perfect handwriting. From Tachyon. Who has never once filled in a form properly. She doesn't even hold her pen right in class... That's how I knew she meant it.\nGroove: And Pokke has been outside that door every night since. Well, not when it's race day anyway. I forced her. Had to. ...I missed a race once. Not by choice. I'd be shouting too.\nGroove: Kisama. {user}, you go in. This one isn't a matter for the council. ...I'll deal with Suzuka's four pages in the morning. Yes, in the morning. You win. Tawake, who taught you that stare?\nGroove: And do not drink anything she hands you. Remember that.", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.afterglow', name: "Afterglow", text: "Tachyon: Ah, {user}-kun, perfect timing. I've been observing from the window: you've been tending to Uma Musume all night, haven't you? Then drink this. It suppresses next-morning grogginess. ...Mostly. If your body glows a little, it's proof it's working. It should fade by the time you next wake up. Should.\n*Of course you drank it. Of course. At least she looks happy. Maniacally happy. Hard to blame her, given what happened.*\nPokke: Partner, tell her! She said she'd take my challenge! Then she wins the Satsuki Sho and just stops?! I ain't lettin' her win and run!\nTachyon: That matter was settled at the Satsuki Sho. Tell me, Pokke-kun. What did you think, when you saw my run?\nPokke: ...That I'm gonna beat it.\nTachyon: Fuun. I merely moved to Plan B. I'll observe the limit through others. Through you.\nPokke: Then observe this. I ain't waitin' around. I'm goin' on ahead. So catch up, or I keep comin' to this door. Every night.\nTachyon: ...Every night?\nPokke: EVERY night!\nTachyon: Kuku... aaahahaha! Fascinating! She won't even let me stop in peace! ...Someone else's view of the summit is– ...No. Never mind.\nTachyon: ...Plan A is not yet discarded. That is all I'll say.\nPokke: Heh. Wash your neck and wait, Tachyon.\nTachyon: Alright, I get it. Scurry to bed. I'll be here... Ah, and Trainer-kun, it worked! You'll be as shiny as the sun tomorrow! ...Maybe that's bad. But... I got something for you...\n*Her voice is somehow soft as sugar dissolving in her tea.*\nTachyon: A trainer like you... needs to take care of yourself. Okay? Don't stop shining... an afterglow ought to linger. For all our namesakes.\n*And her wicked eyes are back to mania again. How fascinating.*\nTachyon: How fantastic. Cafeeee~ Cafffffeeeeeeeeee!", opensAt: AFTER_DARK_3_OPENS, media: 'tachyon-cafe.mp4', credit: 'Video: <https://youtu.be/NJgILK00LH0>' },
        { id: 'after-dark-3.nightwatch', name: "The Night Watch", text: "Fenomeno: Halt! Wh-who goes... n-not a ghost, not a ghost... Boss?! Why are you glowing, de arimasu?!\nHishiama: Ttaku. Tore-kou's a lighthouse now. Tachyon, huh? Should subside soon, I think. She did it once for me after all.\nFuji: Fufu. Those potions surprise me every time. It suits you, Trainer-san. Did my Pokke finally go to bed? ...Good. She'll be back at that door tomorrow. She should be.\nBamboo: Osu! I should've been asleep at nine-ssu! But somebody has to count the walls-ssu.\n*You sit with them by the gate. For a while, nobody says anything.*\nHishiama: ...They call me \"Mum\", y'know. I hate it. And nobody ever asks Mum how her night was.\nFenomeno: Honkan patrols so that... no. I patrol so nobody else has to be scared of the dark. I'd rather it be me.\nBamboo: Discipline isn't about catching people-ssu. It's about everyone getting home-ssu. Even the ones on the gate-ssu.\nFuji: And I can't let anyone down. I never could. My mother never once missed a curtain, and I'm her daughter. So I stand at the door every night, so no pony-chan comes home to an empty hallway. I wish someone would do that for me sometimes. Fufu. Don't tell my ponies, of course.\nHishiama: ...Hehe. I mean, look at us, Fuji. Spilling everything to a glowing {user}. I suppose you said it for all of us.\nBamboo: Osu. Trustworthy-ssu.\nFuji: The most trustworthy light on campus. Oh, and the vice president thinks nobody saw her come in. We'll keep it that way.\nFenomeno: Boss is trustworthy. But it is very late. Stay-Up-Late Police, de arimasu. Move along to bed.", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.haroharo', name: "Haroharo", text: "Ines: Haroharo~ ...Trainer? You're glowing, nano. Is that a job? Does it pay? ...What do you mean you did this for free?! ...Well, I do know Tachyon for one would do this... Ah, fair enough. She's a scientist through and through, nano.\nInes: Me? Just back from the late shift. Newspapers at two, then practice a little more. Hishiama-san saw me come in past curfew, and looked the other way, nano. She does that. Worst case I ask Tachyon, but I'm scared I'll glow just like you...\nInes: H-hey! Don't make that face! Su-chan and Ru-chan need new shoes, and Ryan-chan's been covering for me in the mornings, and big sis is supposed to look cool, and–\n*You say it back to her: \"At night you have to rest properly, nano.\"*\nInes: ...Ahaha. Haaah... You see, that's my line. ...It's a lot, huh. You always say I can lean on you, and I always say \"I'm fine, nano!\"\nInes: ...Okay. Ten minutes, {user}. I'll sit. Just ten, nano. ...Here, half my Toughness Bar. And don't tell Su-chan and Ru-chan, of course. ...What do you mean you will if I keep this up?! Mou~! That's not fair, nano!", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.rendezvous', name: "Rendezvous", text: "*Hm, a starry lawn. Oh, right, there's like... one person who can do that. She doesn't sleep... or maybe not normal hours. Maybe.*\nNeo: 『Rendezvous』 point, approaching. ...{user}. You're shining. There is 『curious』.\n*You explain. Tachyon. Potion. Grogginess. She nods like that's a normal sentence.*\nNeo: Affirmative. A small star, walking. Neo Universe 『observed』 it all night. From the council room, to the track, to the gate. A long orbit.\n*Huh. Has it been that long? Your legs seem to think so.*\nNeo: Neo Universe is waiting for Saturn. Saturn is a planet with no 『lonely』. Papa taught Neo Universe that, with this necklace.\nNeo: Zenno Rob Roy says Neo Universe talks to the night sky a lot. She gave Neo Universe a globe, so the sky could come indoors. It is a good globe. ...But the sky does not fit.\n*It's quiet out here. Properly quiet. No shouting, no papers. Not even the night-watchers. Just grass. And Neo.*\nNeo: Every year, Neo Universe flies a kite with a message on it. And waits for a 『reply』. It has never come back. The 『cost』 is high. One kite, one year. ...Neo Universe continues the 『mission』.\nNeo: Tonight, many people 『connected』 with you. Neo Universe heard it. Many voices, saying: you're not alone, I'm here.\n*You should tell her it's bedtime. That's the job. ...You tell her it's bedtime.*\nNeo: ...Affirmative. After Saturn. Lying down is 『recommended』. The sky is better from the grass.\nJust for a minute, then. The grass is cold. It's nice.\nNeo: To 『observe』 Saturn, eyes must adjust to the dark. Close them. Neo Universe will count down. ...Ten.\nThat's... probably science.\nNeo: You carried many 『signals』 tonight. There is 『tired』 in you. It is alright. Stars rest too. They only look like they don't. ...Six.\n...Huh. Yeah.\nNeo: Look. Saturn. ...Three.\nOh.\nNeo: ...One. 『Sleeping』, confirmed. 『Mission』 complete.\nNeo: You see, Trainer... A 『reply』 came this year. It is right in front of Neo Universe. A small star, 『sleeping』. Good night, until we face the sun.\n*The last thing you remember is the caress of the night wind. Or a hand. You'll never know.*", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.onemorelap', name: "One More Lap", text: "Suzuka: Fuu... The dawning sky. The morning wind feels nice on my cheeks. I wonder what happened to Groove-san... normally she'd be all over me by now– hmm. Perhaps I know why~\nSuzuka: ...Uso desho. Neo-san? Out here? You're being... ahhh. You're 『curious』, aren't you?\nNeo: Negative. Neo Universe was observing. Until the sun. As– as promised. The small star is 『safe』. ...『Handover』 completed according to plan. Neo Universe leaves it to you.\nSuzuka: Fufu... \"As promised\", she says. Good morning, Neo-san. Or good night. ...She stayed up for you, you know. I wonder what that makes you to her.\nSuzuka: ...Good morning, {user}-san. Not that you can hear me. Fuji-senpai said to follow the glow. You *are* still glowing a little, huh. How funny.\nSuzuka: Hmm... so peaceful. You were up all night, weren't you. Fuji-senpai was smiling at the door this morning. A real one, I think. ...It's somehow calming. You look peaceful too. Not smiling, though. Shame.\nSuzuka: ...I wonder if Kaichou read my request. For the morning runs. I only wrote four pages. ...Was that too short?\nSuzuka: ...\nSuzuka: I've already finished my morning practice, so... it's fine. I'll carry you back. It's just one more lap.\nSuzuka: ...When I close my eyes before sleeping, the views I've run through come back to me. I hope yours are nice ones, Trainer.", opensAt: AFTER_DARK_3_OPENS },
        { id: 'after-dark-3.signatures', name: "Signatures", text: "You wake up in your own bed. You're not glowing anymore. \"Should.\" Huh. There's a note on your desk, covered edge to edge.\n\"{user}-kun. Thank you for last night. Get some sleep: that is an order from the council.\"\nSymboli Rudolf. A real signature, stiff as a ruler... and a scribble? A... *drawing*?! Of Teio?!\nAir Groove's is... legible. She clearly signs forms all day and resents each one. \"The pen is capped. Tell no one.\"\nThen it falls apart. It takes you a while to realise the rest are signatures at all.\nTeio's hops off the edge of the page. \"Tan, tan, ta-tan! You HAVE to come watch me fly!\"\nTachyon's is either a formula or a spill. \"Result: no grogginess. Glow: within tolerance.\" She... scribbled on the page too. Math, ugh.\nPokke's is written on top of Tachyon's, on purpose. \"Still gonna beat her.\"\nFenomeno's is a full certificate of appreciation in lovely brushwork, signed like an earthquake. \"It was not a ghost. It was Boss.\"\nHishiama's went through the paper. \"Ask me how my night was sometime.\"\nBamboo's is one enormous \"SSU\"... and is that a small \"worth it\" next to that? Hah.\nInes's trails off where she fell asleep. \"Su-chan and Ru-chan don't know. Keep it that wa\" This girl, sigh. I'll tell Tachyon to brew her one...\nSuzuka's curls to the left until it becomes a spiral. \"Kaichou approved my request. Not for too long, but thanks.\"\nAnd then there's Fuji's. It's perfect. With a heart. And a smidge of lipstick. \"Next time, you wait at the door for me. Deal?\" This charmer... She knows her ways.\nAt the very bottom: an oddly shaped star. No words.\n...And a tiny round handprint, plush-sized.\n\nP.S. The moment you stood up, the note began to curl at the edges. You saved it. The curtains, not so much. Guess who's sleeping in the grass tonight, after their room caught on fire? *Somehow* the entire campus is mad at you, though. Perhaps you should have accepted one of the hundred-odd offers for a night over, silly.", opensAt: AFTER_DARK_3_OPENS, outcomes: TIRELESS_OUTCOMES },
        ],
    },
];

/** Every special, all sets in order, with its set's id. */
export const RARE_OPENERS: readonly (Special & { set: string })[] = SPECIAL_SETS.flatMap((set) =>
    set.openers.map((o) => ({ ...o, set: set.id })),
);

/** The rare openers' texts, in list order. */
export const RARE_PING_OPENERS: readonly string[] = RARE_OPENERS.map((o) => o.text);

/** Chance, across all of them, that a ping opens with a rare line. */
export const RARE_OPENER_CHANCE = 0.06;

/**
 * Soft caps on a ping's total special chance (base plus every boost), as in
 * Uma's stat soft caps (owner, 2026-11-10). Up to 20% counts in full; the
 * raw chance from 20% to 30% counts at half (reaching 25%); beyond that at a
 * quarter; and the effective chance never passes the 30% hard cap (reached
 * at a raw 50%).
 */
export const SPECIAL_SOFT_CAPS: readonly { from: number; rate: number }[] = [
    { from: 0.2, rate: 1 / 2 },
    { from: 0.3, rate: 1 / 4 },
];
export const SPECIAL_HARD_CAP = 0.3;

/** The effective special chance for a raw total `raw`, after the soft caps and the hard cap. */
export function effectiveChance(raw: number): number {
    let effective = Math.min(raw, SPECIAL_SOFT_CAPS[0]!.from);
    SPECIAL_SOFT_CAPS.forEach((cap, i) => {
        const end = SPECIAL_SOFT_CAPS[i + 1]?.from ?? Infinity;
        if (raw > cap.from) effective += (Math.min(raw, end) - cap.from) * cap.rate;
    });
    return Math.min(effective, SPECIAL_HARD_CAP);
}

/**
 * A seasonal buff: from `from` until `until`, every trainer's ping has an
 * extra `chance` of the special `specialId` (a flat slice that only ever
 * draws that line). It counts as a boost, so Boosts off turns it off, and
 * it never comes up while the special's set is off or locked for them.
 * Old entries can stay; they are ignored once `until` has passed.
 */
export interface SeasonalBuff {
    /** Shown in the Boosts view after its chance, e.g. "+1% <label>". */
    label: string;
    /** One special (`specialId`) or a whole set's lines (`setId`, its extras left out). */
    specialId?: string;
    setId?: string;
    chance: number;
    /**
     * Ends the moment the server's first trainer earns Ramonu's Second Love
     * (`TimerSecondLove`) instead of at a shown time: its Boosts label shows
     * no end (owner, 2026-11-15). `until` is then only a far-off backstop.
     */
    endsOnSecondLove?: boolean;
    from: Date;
    until: Date;
}

export const SEASONAL_BUFFS: readonly SeasonalBuff[] = [
    // Curren Chan week (owner, 2026-11-08): +1% Curren Chan for 7 days. Her
    // line unlocks #OnlineSensations, so it stops for a trainer who has it
    // (see `extraChances`); the set's unlock bonus takes over.
    // Extended (owner, 2026-11-15) through Mejiro week, to the weekly reset (Monday 00:00 JST).
    { label: 'Curren Chan: meet her in the lobby!', specialId: 'set1.curren', chance: 0.01, from: new Date('2026-11-08T11:00:00Z'), until: new Date('2026-11-22T15:00:00Z') },
    // Mejiro week (owner, 2026-11-15), one weekly event from reset to reset:
    // +2% on the invitation (the Mejiro Family line) until the Estate is
    // unlocked, then +2% on the Estate's lines.
    { label: "Mejiro week: the Estate's invitation is waiting in the lobby!", specialId: 'set1.mejiro', chance: 0.02, from: new Date('2026-11-15T15:00:00Z'), until: new Date('2026-11-22T15:00:00Z') },
    { label: 'Mejiro week: Come meet the Mejiros at the Estate!', setId: 'mejiro-estate', chance: 0.02, from: new Date('2026-11-15T15:00:00Z'), until: new Date('2026-11-22T15:00:00Z') },
    // And Ramonu's own +2% for the week (owner, 2026-11-15); none while a Remedial Rehearsal is owed (she is held then).
    // Until the server's first Ramonu's Second Love, not shown (owner, 2026-11-15); the role stays earnable after, just harder.
    { label: 'Mejiro Ramonu: You stayed when it mattered. So come closer, my second love... let me show you what I race for.', specialId: 'mejiro.ramonu', chance: 0.02, from: new Date('2026-11-15T15:00:00Z'), until: new Date('2099-01-01T00:00:00Z'), endsOnSecondLove: true },
];

/** The seasonal buffs (of `buffs`, by default all) running at `now`. */
export function activeSeasonals(now: Date, buffs: readonly SeasonalBuff[] = SEASONAL_BUFFS): SeasonalBuff[] {
    return buffs.filter((b) => b.from.getTime() <= now.getTime() && now.getTime() < b.until.getTime());
}

/**
 * Early start: a trainer who starts their next run within the window after
 * their last ping gets `chance` more special chance on that run's ping. The
 * window is `windowMinutes`, or `earlyRiserWindowMinutes` with Early Riser
 * on: a minute more, to reward the trainer who chose to be on time. It
 * leaves time to finish picking in game.
 */
export const EARLY_START = { chance: 0.01, windowMinutes: 3, earlyRiserWindowMinutes: 4 } as const;

/**
 * Fills an opener for a trainer: every `{user}` becomes their mention, and
 * `{set_name}` the name of the special's set.
 */
export function fillOpener(text: string, discordUserId: string): string {
    const set = SPECIAL_SETS.find((s) => s.id === RARE_OPENERS.find((o) => o.text === text)?.set);
    return text.replaceAll('{user}', `<@${discordUserId}>`).replaceAll('{set_name}', set?.name ?? '');
}

/**
 * Picks an opener from one random number: below `RARE_OPENER_CHANCE` a rare
 * one, else a common one, each evenly within its group.
 */
export function pickOpener(r: number, rarePool: readonly string[] = RARE_PING_OPENERS, commons: readonly string[] = PING_OPENERS, chance: number = RARE_OPENER_CHANCE): string {
    if (r < chance && rarePool.length > 0) {
        return rarePool[Math.min(rarePool.length - 1, Math.floor((r / chance) * rarePool.length))]!;
    }
    // A rare roll with every special set off falls back to a common line.
    const share = r < chance ? r / chance : (r - chance) / (1 - chance);
    return commons[Math.min(commons.length - 1, Math.floor(share * commons.length))]!;
}

/** How many of a trainer's latest reminder lines can't come up again: none repeats within 4 pings in a row. */
export const COMMON_NO_REPEAT = 3;

/** The reminder lines a trainer can get next: all but their last `COMMON_NO_REPEAT` (all, if that left none). */
export function commonsFor(recent: readonly string[]): string[] {
    const left = PING_OPENERS.filter((o) => !recent.includes(o));
    return left.length > 0 ? left : [...PING_OPENERS];
}

/** The ids of the paused sets (`SpecialSet.paused`): no new finds from them. */
export const PAUSED_SETS: readonly string[] = SPECIAL_SETS.filter((s) => s.paused).map((s) => s.id);

/** The ids of the story sets (`SpecialSet.story`): their lines come only through the `story` forced source. */
export const STORY_SETS: readonly string[] = SPECIAL_SETS.filter((s) => s.story).map((s) => s.id);

/** True when `special` is open at `now` (`Special.opensAt`). */
export function isOpenAt(special: Pick<Special, 'opensAt'>, now: Date = new Date()): boolean {
    return !special.opensAt || now.getTime() >= special.opensAt.getTime();
}

/**
 * The special texts in the sets that are neither turned off (`disabledSets`), locked (`lockedSets`) nor paused.
 * Extras (`Special.extra`) are never in it, nor a special not open yet at `now` (`Special.opensAt`),
 * nor a story set's chapters (`SpecialSet.story`).
 */
export function rarePoolFor(disabledSets: readonly string[], lockedSets: readonly string[] = [], now: Date = new Date()): string[] {
    // Guests are in the usual pool too (owner, 2026-11-19: "the pool should hunt
    // for everything, extras included"); `trainerPool` keeps only those unlocked.
    // Other extras (the Rehearsal) come only through their own mechanics.
    return RARE_OPENERS.filter((o) => (!o.extra || o.guest) && isOpenAt(o, now) && !disabledSets.includes(o.set) && !lockedSets.includes(o.set) && !PAUSED_SETS.includes(o.set) && !STORY_SETS.includes(o.set)).map((o) => o.text);
}

/**
 * The guest slice (owner, 2026-11-15; unlocks 2026-11-18): once a trainer
 * has unlocked at least one guest (found its counterpart Mejiro, its
 * `after`), an extra chance of a guest, `chance` x (guests they have not
 * found / all guests), drawn from the guests unlocked for them (repeats can
 * come up while it is open). It is content, not a boost: Boosts off does
 * not pause it, but it gives nothing while the set is paused, off or locked
 * for them.
 */
export const GUEST_SLICE = { set: 'mejiro-estate', chance: 0.04, label: 'The Mejiro Estate: guests are dropping by.' } as const;

/** Every guest (`Special.guest`), in list order. */
export const GUESTS: readonly (Special & { set: string })[] = RARE_OPENERS.filter((o) => o.guest);

/** The guests unlocked for a trainer who has found `foundIds` (each one's `after` all found), found or not, in list order. */
export function unlockedGuests(foundIds: ReadonlySet<string>): (Special & { set: string })[] {
    return GUESTS.filter((g) => !g.after?.some((id) => !foundIds.has(id)));
}

/** The guest slice's chance for a trainer who has found `foundIds`: 0 with no guest unlocked, and once every guest is found. */
export function guestSliceChance(foundIds: ReadonlySet<string>): number {
    if (GUESTS.length === 0 || unlockedGuests(foundIds).length === 0) return 0;
    const unfound = GUESTS.filter((g) => !foundIds.has(g.id)).length;
    return (GUEST_SLICE.chance * unfound) / GUESTS.length;
}

/**
 * A trainer's guest slice, or null when it has no chance or its set is
 * paused (`paused`), turned off or locked for them. Its pool is the guests
 * unlocked for them. `content`: not a boost.
 */
export function guestSlice(
    foundIds: ReadonlySet<string>,
    disabledSets: readonly string[],
    lockedSets: readonly string[],
    paused: readonly string[] = PAUSED_SETS,
): { chance: number; pool: string[]; label: string; content: true } | null {
    const set = GUEST_SLICE.set;
    if (paused.includes(set) || disabledSets.includes(set) || lockedSets.includes(set)) return null;
    const chance = guestSliceChance(foundIds);
    if (chance <= 0) return null;
    return { chance, pool: unlockedGuests(foundIds).map((g) => g.text), label: GUEST_SLICE.label, content: true };
}

/** A set's lines for a set-wide outcome boost ("any Mejiro line"): all but its extras; none while it is paused. */
export function setLinesPool(setId: string, now: Date = new Date()): string[] {
    if (PAUSED_SETS.includes(setId)) return [];
    return RARE_OPENERS.filter((o) => o.set === setId && !o.extra && isOpenAt(o, now)).map((o) => o.text);
}

/** The pool an outcome boost draws on: its one special, or its set's lines; none while its set is paused. */
export function outcomeBoostPool(boost: Pick<OutcomeBoost, 'set' | 'special'>): string[] {
    if (PAUSED_SETS.includes(boost.set)) return [];
    if (boost.special) {
        const special = specialById(boost.special);
        return special ? [special.text] : [];
    }
    return setLinesPool(boost.set);
}

/** The outcome boost stored under `key`, from any special's outcomes, or undefined. */
export function outcomeBoostByKey(key: string): OutcomeBoost | undefined {
    for (const o of RARE_OPENERS) {
        const found = o.outcomes?.find((x) => x.boost?.key === key)?.boost;
        if (found) return found;
    }
    return undefined;
}

/** The special whose current text is `text`, or undefined. */
export function specialByText(text: string): (Special & { set: string }) | undefined {
    return RARE_OPENERS.find((o) => o.text === text);
}

/** What a special rolled when it came up: see `rollOutcome`. */
export interface RolledOutcome {
    /** The special's id. */
    special: string;
    /** The outcome's id; 'forced' for a forced success. */
    outcome: string;
    /** The mishap chosen, for a loss. */
    mishap?: string;
    /** A forced success (`Special.forcedSuccess`). */
    forced: boolean;
    /** The footer to show, a "-#" template (empty for a forced success: see `outcomeLines`). */
    footer: string;
    boost?: OutcomeBoost;
    schedule?: { special: string; within: number };
    guaranteeGuest?: boolean;
    rainbow?: number;
    grounded?: number;
    win: boolean;
    lose: boolean;
}

/**
 * Rolls `special`'s outcome from one random number `r` in [0, 1), for a
 * trainer whose current losing streak is `streak` (the mishaps used so far,
 * in order). Null for a special without outcomes.
 *
 *   - With `forcedSuccess`, a streak of `after` or more is a forced success,
 *     whatever `r`.
 *   - Otherwise the outcomes cut [0, 1) in order by weight; the share of `r`
 *     within its outcome picks a mishap evenly among those not in `streak`
 *     (all of them, if every one was used).
 */
export function rollOutcome(special: Special, r: number, streak: readonly string[] = []): RolledOutcome | null {
    if (!special.outcomes || special.outcomes.length === 0) return null;
    if (special.forcedSuccess && streak.length >= special.forcedSuccess.after) {
        return { special: special.id, outcome: 'forced', forced: true, footer: '', win: true, lose: false };
    }
    const total = special.outcomes.reduce((sum, o) => sum + o.weight, 0);
    const x = Math.min(Math.max(r, 0), 1 - 1e-12) * total;
    let start = 0;
    let picked = special.outcomes[special.outcomes.length - 1]!;
    for (const o of special.outcomes) {
        if (x < start + o.weight) {
            picked = o;
            break;
        }
        start += o.weight;
    }
    const share = Math.min(Math.max((x - start) / picked.weight, 0), 1 - 1e-12);
    let mishap: { id: string; footer: string } | undefined;
    if (picked.mishaps && picked.mishaps.length > 0) {
        const left = picked.mishaps.filter((m) => !streak.includes(m.id));
        const from = left.length > 0 ? left : picked.mishaps;
        mishap = from[Math.min(from.length - 1, Math.floor(share * from.length))]!;
    }
    return {
        special: special.id,
        outcome: picked.id,
        ...(mishap ? { mishap: mishap.id } : {}),
        forced: false,
        footer: mishap?.footer ?? picked.footer ?? '',
        ...(picked.boost ? { boost: picked.boost } : {}),
        ...(picked.schedule ? { schedule: picked.schedule } : {}),
        ...(picked.guaranteeGuest ? { guaranteeGuest: true } : {}),
        ...(picked.rainbow ? { rainbow: picked.rainbow } : {}),
        ...(picked.grounded ? { grounded: picked.grounded } : {}),
        win: picked.win ?? false,
        lose: picked.lose ?? false,
    };
}

/**
 * What a rolled outcome adds under the line in the ping (and its DM copy),
 * with `{user}` filled: its footer; for a forced success, the paragraph,
 * then the role footer (`role`: the role given, or `had` when the trainer
 * already had it). With no role (none set, or it could not be given), the
 * role footer is left out.
 */
export function outcomeLines(rolled: RolledOutcome, discordUserId: string, role: { roleId: string; had: boolean } | null = null): string {
    const fill = (t: string) => t.replaceAll('{user}', `<@${discordUserId}>`);
    if (!rolled.forced) return fill(rolled.footer);
    const forced = specialById(rolled.special)?.forcedSuccess;
    if (!forced) return '';
    const footer = role ? (role.had ? forced.stillFooter : forced.roleFooter.replaceAll('{role}', `<@&${role.roleId}>`)) : null;
    // "---" puts a divider between the Rehearsal line and the result in the box (owner, 2026-11-17).
    return ['---', fill(forced.text), ...(footer ? [footer] : [])].join('\n');
}

/** A boost label for the Boosts view: `{runs}` filled as "25 runs left". */
export function outcomeBoostLabel(boost: Pick<OutcomeBoost, 'label'>, runsLeft: number): string {
    return boost.label.replaceAll('{runs}', `${runsLeft} run${runsLeft === 1 ? '' : 's'} left`);
}

/** The special that grants `boost` (by text) and the set it draws from, or undefined. */
export function boostOf(text: string): { set: string; boost: SpecialBoost } | undefined {
    const special = RARE_OPENERS.find((o) => o.text === text);
    return special?.boost ? { set: special.set, boost: special.boost } : undefined;
}

/**
 * The lines a set's boost draws on: that set's specials with the boost's
 * tag. Every #OnlineSensations line is a collab (with the trainer, at
 * least), so its boost covers the whole set, the lines that grant it
 * included; landing on one of those adds another 50 runs.
 */
export function boostPool(setId: string, tag: string): string[] {
    if (PAUSED_SETS.includes(setId)) return [];
    return RARE_OPENERS.filter((o) => o.set === setId && o.tags?.includes(tag) && isOpenAt(o)).map((o) => o.text);
}

/**
 * Specials locked to one trainer until that trainer has found them:
 *
 *   - nobody else can get it: their special share (6%) is spread evenly
 *     over the other specials;
 *   - the owner gets it at `ownerChance` per ping (2%), and the rest of
 *     their special share (the other 2%) is spread evenly over the other
 *     specials. Their total special chance stays 6%.
 *   - an `ownerChance` of 1 or more is a guarantee: the owner's next ping
 *     is that special, whatever the roll.
 *
 * Once the owner has had it, the lock is over and it is a normal special for
 * everyone (the finds say so), so an entry can stay here harmlessly or be
 * removed.
 */
export const SPECIAL_LOCKS: readonly { id: string; owner: string; ownerChance: number }[] = [
    // Machitan's lock for Tylina (2026-11-08) is removed (owner, 2026-11-22): she found it, so it was over.
];

/**
 * Personal boosts: extra special chance on every ping for one trainer, drawn
 * from their usual special pool. A boost like the others: Boosts off pauses
 * it, and it counts toward the soft caps.
 */
export const PERSONAL_BOOSTS: readonly { owner: string; chance: number; label: string }[] = [
    // Owner, 2026-11-11: Machitan answers her biggest fan's cheers (Tannhauser, voice 91020).
    // Owner, 2026-11-18: raised to 4%, and a second 4% from the other Matikane
    // (Fukukitaru, the fortune-teller): 8% in all, 19% with the Abusers tier.
    { owner: '457773317739380738', chance: 0.04, label: 'Ei, Ei, Mun!: Machitan cheers on her Leading Mambologist!' },
    { owner: '457773317739380738', chance: 0.04, label: "Fuku-chan's Forecast: Fukukitaru peers into her crystal ball and sees a great Mambologist in your future!" },
    // Owner, 2026-11-12: two at +1.5% each (3% in all). Tachyon hums "fuun", calls the
    // trainer Guinea Pig-kun, and aims 更にその先 ("even beyond that": past faster-than-light,
    // voice 91001); Win Variation dreams of the principal role (ballet).
    { owner: '340238209147600897', chance: 0.015, label: "Faster Than Light: Fuun... for once, Tachyon's experiment takes Guinea Pig-kun 更にその先!" },
    { owner: '340238209147600897', chance: 0.015, label: "Principal's Pirouette: Win Variation cheers you up with a heartfelt valse!" },
];

/** The special with id `id`, or undefined. */
export function specialById(id: string): (Special & { set: string }) | undefined {
    return RARE_OPENERS.find((o) => o.id === id);
}

/**
 * The sets that `opener` unlocks for a trainer whose locked sets are
 * `lockedSets`: those still locked whose prerequisite is this special. Empty
 * for a common line, or when the trainer already had it.
 */
export function setsUnlockedBy(opener: string, lockedSets: readonly string[], now: Date = new Date()): SpecialSet[] {
    const id = specialIdOf(opener);
    // A set with no line open yet (Set 5.3 before its launch) is not announced.
    return id ? SPECIAL_SETS.filter((s) => s.requires === id && lockedSets.includes(s.id) && !s.paused && s.openers.some((o) => isOpenAt(o, now))) : [];
}

/** The id of the special whose current text is `text`, or undefined. */
export function specialIdOf(text: string): string | undefined {
    return RARE_OPENERS.find((o) => o.text === text)?.id;
}

/** Where special media files live: `src/assets/specials` in development, `dist/assets/specials` when built. */
export const SPECIAL_MEDIA_DIR = path.join(__dirname, '..', '..', 'assets', 'specials');

/** The media file posted with `opener` (a special's text), as a full path, or null. */
export function specialMediaPath(opener: string): string | null {
    const media = RARE_OPENERS.find((o) => o.text === opener)?.media;
    return media ? path.join(SPECIAL_MEDIA_DIR, media) : null;
}

/**
 * The specials still closed to a trainer who has found `foundIds`: those
 * with an `after` they have not all found.
 */
export function closedSpecials(foundIds: ReadonlySet<string>): string[] {
    return RARE_OPENERS.filter((o) => o.after?.some((id) => !foundIds.has(id))).map((o) => o.text);
}

/**
 * What a roll on `text` gives a trainer who has found `foundIds`: the line
 * itself if it is open, else (following `after`) the first special it waits
 * on that they have not found, itself redirected the same way.
 */
export function redirectOpener(text: string, foundIds: ReadonlySet<string>): string {
    let special = RARE_OPENERS.find((o) => o.text === text);
    for (let hops = 0; special?.after && hops < RARE_OPENERS.length; hops += 1) {
        const missing = special.after.find((id) => !foundIds.has(id));
        if (!missing) break;
        special = specialById(missing);
    }
    return special?.text ?? text;
}

/**
 * What a roll on `text` gives once staging is done (`redirectOpener`): a
 * set's line (not an extra) becomes the set's claiming special
 * (`Special.claimsSet`) while that is open and unfound for the trainer;
 * anything else stays as it is.
 */
export function claimOpener(text: string, foundIds: ReadonlySet<string>): string {
    const special = RARE_OPENERS.find((o) => o.text === text);
    if (!special || special.extra) return text;
    const claimer = RARE_OPENERS.find((o) => o.claimsSet && o.set === special.set && !foundIds.has(o.id) && !o.after?.some((id) => !foundIds.has(id)));
    return claimer?.text ?? text;
}

/** The credit shown under `opener`'s media, or null. */
export function specialCredit(opener: string): string | null {
    return RARE_OPENERS.find((o) => o.text === opener)?.credit ?? null;
}

/**
 * The Tracen After Dark sets: the night shift favours them (owner, 2026-12-07; 5.2 too, 2026-12-23), and grounding takes them away.
 * Set 5.3 is a story (never in a pool), so the night shift does nothing to it; grounding makes its next chapter wait.
 */
export const AFTER_DARK_SETS: readonly string[] = ['after-dark', 'after-dark-2', 'after-dark-3'];
/** @deprecated kept for imports; see `AFTER_DARK_SETS`. */
export const NIGHT_SET = 'after-dark';
/** The extra special chance while grounded (owner, 2026-12-23). */
export const GROUNDED_CHANCE = 0.02;

/** How many times each After Dark line counts in the pool on the night shift (owner: 2 on 2026-12-07, 3 on 2026-12-28). */
export const NIGHT_SHIFT_WEIGHT = 3;

/** True from 22:00 to 06:00 JST: the night shift, when After Dark lines come up `NIGHT_SHIFT_WEIGHT` times as often. */
export function isNightShift(now: Date = new Date()): boolean {
    const jstHour = (now.getUTCHours() + 9) % 24;
    return jstHour >= 22 || jstHour < 6;
}

/**
 * A trainer's usual pool with the night shift applied: at night, each
 * Tracen After Dark line in it counts `NIGHT_SHIFT_WEIGHT` times, so those
 * lines come up that many times as often and every other special less (the
 * total chance of a special is unchanged). By day the pool is returned as it is.
 */
export function nightWeighted(pool: readonly string[], now: Date = new Date()): string[] {
    if (!isNightShift(now)) return [...pool];
    const night = new Set(RARE_OPENERS.filter((o) => AFTER_DARK_SETS.includes(o.set)).map((o) => o.text));
    return pool.flatMap((t) => (night.has(t) ? new Array<string>(NIGHT_SHIFT_WEIGHT).fill(t) : [t]));
}

import {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
    AutocompleteInteraction,
    GuildMember,
    AttachmentBuilder,
    CheckboxGroupBuilder,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    StringSelectMenuBuilder,
    ChannelSelectMenuBuilder,
    RoleSelectMenuBuilder,
    ChannelType,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import { prisma } from '../db/prisma';
import { canManageClubStats, isOfficer } from "../lib/permissions";
import { guildClubs, listToStore, matchedStaffRoleIds, staffRolesOf, type LinkableGuild, type Links } from '../lib/clubLinks';
import { ALL_CLUBS, autoCompleteClubName } from "../lib/clubAutocomplete";
import { successEmbed, errorEmbed, infoEmbed } from "../lib/embeds";
import { renderClubList, type ClubSummary } from "../lib/image/renderClubList";
import { renderClubView } from "../lib/image/renderClubView";
import type { AlertFrequency, TrackedCircle, ClubMember, ClubRank, ClubMemberRole, QuotaPeriod } from '@prisma/client';
import { buildCircleReport } from '../lib/fans/scheduler';
import { DEFAULT_PALETTE, PALETTES, paletteOf } from '../lib/image/theme';
import { FAN_REPORT_LAYOUTS, layoutsOf, type FanReportLayout } from '../lib/image/renderFanReport';
import { backfillOnce, currentGameMonth, recordQuotaChange, syncCircle } from '../lib/fans/ingest';
import { PERIOD_CHOICES, RANK_CHOICES, clubQuotaText, formatRank, clubDailyRequirement } from '../lib/clubFormat';
import { cutoffDetail, cutoffForRank, cutoffLine, cutoffReadings } from '../lib/fans/cutoff';
import { buildCutoffTrend } from '../lib/fans/trend';
import { renderCutoffTrend } from '../lib/image/renderCutoffTrend';
import { toSafeNumber } from '../lib/fans/metrics';
import { clubHeadcount, posterClubs, rankGroup, publishDirectory, refreshDirectory, type DirectoryChannel, type DirectoryGuild } from '../lib/clubDirectory';
import { buildProfileModal } from './clubProfile';
import { renderClubPoster } from '../lib/image/renderClubPoster';
import { JP_SECTION } from '../lib/jpClubs';
import {
    COMMON_ZONES,
    JAPAN_TIME_ZONE,
    describeZone,
    formatTimeOfDay,
    hasOwnReportTime,
    isTimeZone,
    nextReportAt,
    parseTimeOfDay,
    reportTimeOf,
    utcOffsetLabel,
} from '../lib/fans/reportTime';

/**
 * A club is a `TrackedCircle` row: clubs and tracked uma.moe circles were
 * merged on 2026-10-04. `circleId` is set when the club's fans are tracked.
 */
type Club = TrackedCircle;

// ================================================================================

const MEMBER_ROLE_CHOICES: {name: string; value: ClubMemberRole }[] = [
    { name: 'Trainer', value: 'TRAINER' },
    { name: 'Assistant', value: 'ASSISTANT' }
];

const MAX_HEADCOUNT = 30;

// ================================================================================

function formatMemberRole(role: ClubMemberRole): string {
    return MEMBER_ROLE_CHOICES.find((r) => r.value === role)?.name ?? role;
}

/**
 * Headcount is not typed in: for a tracked club it is uma.moe's current
 * members, by the same rule the fan reports use (so it matches their member
 * count). Null for a club without a uma.moe circle, or before any data.
 */

/** What the club directory and club card show for a club. */
async function clubSummary(club: Club): Promise<ClubSummary> {
    return { id: club.id, name: club.name, rank: club.rank, headcount: await clubHeadcount(club), quotaText: clubQuotaText(club), dailyRequirement: clubDailyRequirement(club) };
}

/**
 * The club an option names: its ID when picked from the suggestions, or its
 * name when typed and sent as is (exact name first, ignoring case, then a
 * single partial match). Null when nothing, or more than one club, matches.
 */
export async function findClubByIdOrName(guildId: string, value: string): Promise<Club | null> {
    const byId = await prisma.trackedCircle.findFirst({ where: { id: value, guildId } });
    if (byId) return byId;
    const typed = value.trim();
    if (!typed) return null;
    const exact = await prisma.trackedCircle.findMany({ where: { guildId, name: { equals: typed, mode: 'insensitive' } }, take: 2 });
    if (exact.length === 1) return exact[0]!;
    if (exact.length > 1) return null;
    const partial = await prisma.trackedCircle.findMany({ where: { guildId, name: { contains: typed, mode: 'insensitive' } }, take: 2 });
    return partial.length === 1 ? partial[0]! : null;
}

async function findClubOrReply(interaction: ChatInputCommandInteraction, clubId: string): Promise<Club | null> {
    const club = await findClubByIdOrName(interaction.guildId!, clubId);
    if (!club) {
        await interaction.reply({ embeds: [errorEmbed('That club could not be found.')]});
        return null;
    }
    return club;
}

// ================================================================================

/** The `theme` choice that clears a club's theme back to the default. */
const DEFAULT_THEME_CHOICE = 'default';

/** Report theme choices in the `/club reports` form: the default, then every palette. Discord allows 25. */
const THEME_CHOICES = [
    { name: `Default (${PALETTES[DEFAULT_PALETTE]!.label})`, value: DEFAULT_THEME_CHOICE },
    ...Object.values(PALETTES)
        .filter((p) => !p.hidden)
        .map((p) => ({ name: `${p.label}${p.light ? ' (light)' : ''}`, value: p.id })),
].slice(0, 25);

/** Report layout choices in the `/club reports` form; at least one is ticked. */
const LAYOUT_CHOICES: Record<FanReportLayout, { label: string; description: string }> = {
    tall: { label: 'Tall', description: 'One column. Reads best on a phone.' },
    wide: { label: 'Wide', description: 'Three panels side by side. Reads best on a computer.' },
};

export const data = new SlashCommandBuilder()
    .setName('club')
    .setDescription('Manage clubs.')
    .addSubcommand((sub) =>
        sub
            .setName('create')
            .setDescription('Create a new club. Club Managers only.')
            .addStringOption((opt) => opt.setName('name').setDescription('Club name').setRequired(true))
            .addStringOption((opt) => opt.setName('rank').setDescription('Expected rank').setRequired(true).setChoices(...RANK_CHOICES))
            .addStringOption((opt) => opt.setName('circle_id').setDescription('uma.moe circle ID, to track its fans (from uma.moe/circles)'))
    )
    .addSubcommand((sub) =>
        sub
            .setName('admin')
            .setDescription("Set a club's name or home channels, staff roles, and report channels. Club Managers only.")
            .addStringOption((opt) => opt.setName('club').setDescription('Club to edit').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) => 
        sub
            .setName('delete')
            .setDescription('Delete a club and its fan history. Club Managers only.')
            .addStringOption((opt) => opt.setName('club').setDescription('Club to delete').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) =>
        sub
            .setName('view')
            .setDescription("View a club's info.")
            .addStringOption((opt) => opt.setName('club').setDescription('Club to view').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List all clubs.'))
    .addSubcommand((sub) => sub.setName('links').setDescription("Show each club's staff roles, and which were matched by name."))
    .addSubcommand((sub) =>
        sub
            .setName('profile')
            .setDescription("Edit a club's bio, rules and banner (its staff; Club Managers also set its tier).")
            .addStringOption((opt) => opt.setName('club').setDescription('Club').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) =>
        sub
            .setName('poster')
            .setDescription('Every club with a tier on one picture, as it stands now. The directory posts it too.')
    )
    .addSubcommand((sub) =>
        sub
            .setName('directory')
            .setDescription('Post or refresh the club directory. Club Managers only.')
            .addChannelOption((opt) =>
                opt
                    .setName('channel')
                    .setDescription('Where to post it. Leave empty to refresh it where it is.')
                    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            )
    )
    .addSubcommand((sub) =>
        sub
            .setName('fancount')
            .setDescription("Set a club's quota per member in a form (its staff or Club Managers).")
            .addStringOption((opt) => opt.setName('club').setDescription('Club to update').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) =>
        sub
            .setName('reports')
            .setDescription("Set a club's report time, theme and layout (its staff or Club Managers).")
            .addStringOption((opt) => opt.setName('club').setDescription('Club').setRequired(true).setAutocomplete(true))
    )
    .addSubcommand((sub) =>
        sub
            .setName('trend')
            .setDescription('The T30 to T3000 cutoff points this month, day by day.')
            .addStringOption((opt) => opt.setName('club').setDescription('Show how far this club, or all clubs, is from each cutoff').setAutocomplete(true))
    )

    .addSubcommandGroup((group) =>
        group
            .setName('member')
            .setDescription("Manage a club's trainer and assistants. Club Managers only.")
            .addSubcommand((sub) =>
                sub
                    .setName('add')
                    .setDescription('Add a trainer or assistant to a club.')
                    .addStringOption((opt) => opt.setName('club').setDescription('Club').setRequired(true).setAutocomplete(true))
                    .addUserOption((opt) => opt.setName('member').setDescription('Member to add').setRequired(true))
                    .addStringOption((opt) => opt.setName('role').setDescription('Role in the club').setRequired(true).addChoices(...MEMBER_ROLE_CHOICES))
            )
            .addSubcommand((sub) =>
                sub
                    .setName('edit')
                    .setDescription('Change the role between club members (Trainers > Assistants or vice versa).')
                    .addStringOption((opt) => opt.setName('club').setDescription('Club').setRequired(true).setAutocomplete(true))
                    .addUserOption((opt) => opt.setName('member').setDescription('Member to edit').setRequired(true))
                    .addStringOption((opt) => opt.setName('role').setDescription('New role in the club').setRequired(true).addChoices(...MEMBER_ROLE_CHOICES))
            )
            .addSubcommand((sub) =>
                sub
                    .setName('remove')
                    .setDescription('Remove a trainer or assistant from a club.')
                    .addStringOption((opt) => opt.setName('club').setDescription('Club').setRequired(true).setAutocomplete(true))
                    .addUserOption((opt) => opt.setName('member').setDescription('Member to remove').setRequired(true))
            )
            .addSubcommand((sub) =>
                sub
                    .setName('list')
                    .setDescription("List a club's trainers and assistants")
                    .addStringOption((opt) => opt.setName('club').setDescription('Club').setRequired(true).setAutocomplete(true))
            )
    );


export async function autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name === 'club') await autoCompleteClubName(interaction, interaction.options.getSubcommand(false) === 'trend');
}

// ================================================================================

export async function execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inGuild()) return;

    const member = interaction.member as GuildMember;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    if (group === 'member') {
        await handleMemberSubcommand(interaction, member, sub);
        // Staff are listed on the directory cards.
        if (sub !== 'list') void refreshDirectory(interaction.guild as unknown as DirectoryGuild | null);
        return;
    }

    switch (sub) {
        case 'create':
            await handleCreate(interaction, member);
            break;
        case 'admin':
            await handleAdmin(interaction, member);
            break;
        case 'delete':
            await handleDelete(interaction, member);
            break;
        case 'view':
            await handleView(interaction);
            break;
        case 'list':
            await handleList(interaction);
            break;
        case 'links':
            await handleLinks(interaction);
            break;
        case 'profile':
            await handleProfile(interaction, member);
            break;
        case 'directory':
            await handleDirectory(interaction, member);
            break;
        case 'poster':
            await handlePoster(interaction);
            break;
        case 'fancount':
            await handleFancount(interaction, member);
            break;
        case 'trend':
            await handleTrend(interaction);
            break;
        case 'reports':
            await handleReports(interaction, member);

            break;
    }
    // A club's card shows its name, rank and quota; create and delete change the list.
    if (['create', 'delete', 'fancount'].includes(sub)) void refreshDirectory(interaction.guild as unknown as DirectoryGuild | null);
}

// ================================================================================

async function handleCreate(interaction: ChatInputCommandInteraction, member: GuildMember) {
    if (!isOfficer(member)) {
        await interaction.reply({ embeds: [errorEmbed('Only Club Managers can create clubs.')] });
        return;
    }

    const guildId = interaction.guildId!;
    const name = interaction.options.getString('name', true).trim();
    const rank = interaction.options.getString('rank', true) as ClubRank;
    const rawCircleId = interaction.options.getString('circle_id')?.trim() ?? null;

    if (await prisma.trackedCircle.findFirst({ where: { guildId, name: { equals: name, mode: 'insensitive' } } })) {
        await interaction.reply({ embeds: [errorEmbed(`A club named **${name}** already exists.`)] });
        return;
    }
    if (rawCircleId !== null && !/^\d+$/.test(rawCircleId)) {
        await interaction.reply({ embeds: [errorEmbed('A uma.moe circle ID is a number. Find it at uma.moe/circles.')] });
        return;
    }
    const circleId = rawCircleId === null ? null : BigInt(rawCircleId);
    if (circleId !== null) {
        const tracked = await prisma.trackedCircle.findFirst({ where: { guildId, circleId } });
        if (tracked) {
            await interaction.reply({ embeds: [errorEmbed(`That uma.moe circle is already **${tracked.name}**.`)] });
            return;
        }
    }

    // Tracking needs a uma.moe round trip, which can outlast the 3-second reply window.
    await interaction.deferReply();
    const club = await prisma.trackedCircle.create({ data: { guildId, name, rank, circleId } });
    if (circleId === null) {
        await interaction.editReply({ embeds: [successEmbed('Club created', `**${club.name}** was created at expected rank **${formatRank(club.rank)}**.`)] });
        return;
    }

    try {
        const result = await syncCircle(club);
        // Past months import in the background, as with /fans circle add.
        void backfillOnce(club);
        await interaction.editReply({
            embeds: [
                successEmbed(
                    'Club created',
                    `**${result.name}** was created at expected rank **${formatRank(club.rank)}** and its fans are tracked ` +
                        `(${result.membersSeen} members). Set its quota with \`/fans circle config\`.` +
                        (result.name !== name ? ` Its name comes from uma.moe, so it is **${result.name}** rather than **${name}**.` : ''),
                ),
            ],
        });
    } catch (e) {
        // A bad circle ID must not leave a half-made club behind.
        await prisma.trackedCircle.delete({ where: { id: club.id } });
        await interaction.editReply({ embeds: [errorEmbed(`Could not track that circle: ${e instanceof Error ? e.message : String(e)}`)] });
    }
}

// ─── Forms ────────────────────────────────────────────────────────────────────

/**
 * A club's settings live in four forms, split by who may
 * change them and by Discord's limit of five fields per form:
 *
 *   /club fancount the club's staff and Club Managers: the quota and its
 *                  period.
 *   /club reports  the same people, tracked clubs only: report time, time
 *                  zone, theme, layouts (tall, wide or both), and whether
 *                  each report also pings the staff roles with who is
 *                  behind. A new look is answered with a preview.
 *   /club profile  the club's staff (Club Managers also set the tier): bio,
 *                  rules, banner. See `clubProfile.ts`.
 *   /club admin    Club Managers only: who and where. The name (a club
 *                  without uma.moe tracking; a tracked club's name comes from
 *                  uma.moe) or the home channels (a tracked club), the staff
 *                  roles, and for a tracked club the report and alert channels.
 *
 * Headcount is not a field: it is worked out from uma.moe. The quota is the
 * same one `/fans` measures against (clubs and circles are one row). A form's
 * custom ID carries the club, and the submit checks permission again.
 */
const REPORTS_MODAL_PREFIX = 'club:reports:';
const ADMIN_MODAL_PREFIX = 'club:admin:';
const FANCOUNT_MODAL_PREFIX = 'club:fancount:';
const FIELD = {
    name: 'club:name',
    rank: 'club:rank',
    quota: 'club:quota',
    period: 'club:period',
    quotaFrom: 'club:quota-from',
    time: 'club:report-time',
    zone: 'club:report-zone',
    home: 'club:home',
    roles: 'club:roles',
    reportChannel: 'club:report-channel',
    alerts: 'club:alerts',
    theme: 'club:theme',
    layouts: 'club:layouts',
} as const;

/** The `/club reports` tick for the behind-quota alert; unticked, the report is the picture only. */
const ALERT_ON = 'on';
/** Home channels a club may list. Threads inside them count without listing. */
const MAX_HOME_CHANNELS = 10;
/** Staff roles a club may list. */
const MAX_STAFF_ROLES = 10;

/** A club's home channels and staff roles as the form shows them. */
export interface ClubFormLinks {
    home: string[];
    roles: string[];
}

/**
 * The home channels and staff roles the form should show: the stored home
 * channels, and the stored staff roles or, when none are stored, the roles
 * matching the club's name, so the form shows what the bot actually uses.
 */
async function formLinks(club: Club, guild: LinkableGuild | null): Promise<ClubFormLinks> {
    if (!guild) return { home: club.homeChannelIds, roles: club.staffRoleIds };
    const clubs = await guildClubs(club.guildId);
    // A role deleted since it was stored cannot be pre-selected.
    const roleIds = new Set([...guild.roles.cache.values()].map((r) => r.id));
    return { home: club.homeChannelIds, roles: staffRolesOf(club, clubs, guild).ids.filter((id) => roleIds.has(id)) };
}

/** True for a modal this module owns. */
export function isClubModal(customId: string): boolean {
    return [REPORTS_MODAL_PREFIX, ADMIN_MODAL_PREFIX, FANCOUNT_MODAL_PREFIX].some((prefix) => customId.startsWith(prefix));
}

/** Handles a submitted `/club reports`, `/club fancount` or `/club admin` form. */
export async function handleClubModal(interaction: ModalSubmitInteraction) {
    if (interaction.customId.startsWith(ADMIN_MODAL_PREFIX)) return handleAdminModal(interaction);
    if (interaction.customId.startsWith(FANCOUNT_MODAL_PREFIX)) return handleFancountModal(interaction);
    return handleReportsModal(interaction);
}

/**
 * A text field for a report or alert channel, pre-filled with its ID.
 * Text, not a channel picker: Discord's picker does not list threads, and
 * reports often go to one.
 */
function reportChannelInput(id: string, current: string | null): TextInputBuilder {
    const input = new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(120).setPlaceholder('Channel or thread ID, #mention or link');
    if (current) input.setValue(current);
    return input;
}

/**
 * The channel or thread ID in what was typed: a bare ID, a `<#id>` mention,
 * or a link (`discord.com/channels/<server>/<channel>`, message links too).
 * Null when there is none.
 */
export function parseChannelRef(text: string): string | null {
    const t = text.trim();
    const link = /channels\/[\w@-]+\/([\w-]{1,32})/.exec(t);
    if (link) return link[1]!;
    const mention = /^<#([\w-]{1,32})>$/.exec(t);
    if (mention) return mention[1]!;
    // A bare ID; the lookup that follows rejects anything that is not one.
    return /^[\w-]{1,32}$/.test(t) ? t : null;
}

/**
 * Resolves a typed report or alert channel: null for empty, the ID for a
 * channel or thread in this server that messages can be sent to, or an error
 * to show.
 */
async function resolveReportChannel(interaction: ModalSubmitInteraction, field: string, label: string): Promise<{ id: string | null } | { error: string }> {
    const typed = interaction.fields.getTextInputValue(field).trim();
    if (!typed) return { id: null };
    const id = parseChannelRef(typed);
    if (!id) return { error: `${label}: **${typed.slice(0, 80)}** is not a channel. Paste its ID, #mention or link.` };
    const channel = await interaction.client.channels.fetch(id).catch(() => null);
    if (!channel || !('guildId' in channel) || channel.guildId !== interaction.guildId || !channel.isTextBased()) {
        return { error: `${label}: no channel or thread with ID ${id} in this server that I can see. Check the ID, and that I can view it.` };
    }
    return { id };
}

// ─── /club reports ────────────────────────────────────────────────────────────

/**
 * The expected-rank picker, in the `/club admin` form. Each rank carries its
 * cutoff's figures beneath it, because a form cannot change as it is filled
 * in.
 */
function rankField(club: Club): LabelBuilder {
    return new LabelBuilder().setLabel('Expected rank').setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
            .setCustomId(FIELD.rank)
            .setPlaceholder('Not set')
            .addOptions(
                RANK_CHOICES.map((r) => ({
                    label: r.name,
                    value: r.value,
                    default: r.value === club.rank,
                    ...(cutoffLine(cutoffForRank(r.value)) ? { description: cutoffLine(cutoffForRank(r.value))! } : {}),
                })),
            ),
    );
}

/**
 * Builds the `/club reports` form for a tracked club: when the daily report
 * posts (time and time zone), how it looks (theme and layouts), and whether
 * it comes with the behind-quota alert. The same
 * form for the club's staff and Club Managers. The quota is set with
 * `/club fancount`, the expected rank in `/club admin`.
 */
export function buildReportsModal(club: Club, now = new Date()): ModalBuilder {
    const own = hasOwnReportTime(club);
    const time = new TextInputBuilder().setCustomId(FIELD.time).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(10).setPlaceholder('21:00');
    if (own) time.setValue(formatTimeOfDay(club.reportMinute!));
    const current = own ? club.reportTimeZone! : JAPAN_TIME_ZONE;
    const zones = COMMON_ZONES.some((z) => z.zone === current) ? COMMON_ZONES : [...COMMON_ZONES, { label: current, zone: current }];
    const layouts = layoutsOf(club.reportLayouts);
    return new ModalBuilder()
        .setCustomId(`${REPORTS_MODAL_PREFIX}${club.id}`)
        .setTitle(`${club.name} reports`.slice(0, 45))
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Report time')
                .setDescription('When the daily report posts, e.g. 21:00 or 9pm. Empty: the daily reset, 00:00 JST.')
                .setTextInputComponent(time),
            new LabelBuilder().setLabel('Time zone').setStringSelectMenuComponent(
                new StringSelectMenuBuilder()
                    .setCustomId(FIELD.zone)
                    .addOptions(
                        zones.map((z) => ({
                            label: z.label.slice(0, 100),
                            description: `${z.zone} · now ${utcOffsetLabel(z.zone, now)}`.slice(0, 100),
                            value: z.zone,
                            default: z.zone === current,
                        })),
                    ),
            ),
            new LabelBuilder()
                .setLabel('Report theme')
                .setDescription('Colours and style of the report image. Changing the look shows a preview.')
                .setStringSelectMenuComponent(
                    new StringSelectMenuBuilder().setCustomId(FIELD.theme).addOptions(
                        THEME_CHOICES.map((t) => ({
                            label: t.name,
                            value: t.value,
                            default: t.value === (club.reportTheme && PALETTES[club.reportTheme] ? club.reportTheme : DEFAULT_THEME_CHOICE),
                        })),
                    ),
                ),
            new LabelBuilder()
                .setLabel('Layout')
                .setDescription('Tick one or both. Both posts two images with each report.')
                .setCheckboxGroupComponent(
                    new CheckboxGroupBuilder()
                        .setCustomId(FIELD.layouts)
                        .setRequired(true)
                        .setMinValues(1)
                        .setMaxValues(FAN_REPORT_LAYOUTS.length)
                        .setOptions(FAN_REPORT_LAYOUTS.map((l) => ({ value: l, ...LAYOUT_CHOICES[l], default: layouts.includes(l) }))),
                ),
            new LabelBuilder()
                .setLabel('Behind-quota alert')
                .setDescription('Posts with each report when anyone is behind. Untick for the picture only: no pings, no list.')
                .setCheckboxGroupComponent(
                    new CheckboxGroupBuilder()
                        .setCustomId(FIELD.alerts)
                        .setRequired(false)
                        .setMinValues(0)
                        .setMaxValues(1)
                        .setOptions([
                            {
                                value: ALERT_ON,
                                label: 'Ping staff and list who is behind',
                                description: "Pings the club's staff roles with each trainer behind and what they need a day.",
                                default: club.alertFrequency !== 'NONE',
                            },
                        ]),
                ),
        );
}

/** `/club reports`: opens the form for the club's staff or a Club Manager. */
async function handleReports(interaction: ChatInputCommandInteraction, member: GuildMember) {
    const club = await findClubOrReply(interaction, interaction.options.getString('club', true));
    if (!club) return;
    if (!(await canManageClubStats(member, club))) {
        await interaction.reply({ embeds: [errorEmbed(`You must be a trainer or assistant of **${club.name}** or a Club Manager to do that.`)] });
        return;
    }
    if (club.circleId === null) {
        await interaction.reply({
            embeds: [errorEmbed(`**${club.name}** is not tracked on uma.moe, so it has no fan report. Set its quota with \`/club fancount\`.`)],
        });
        return;
    }
    await interaction.showModal(buildReportsModal(club));
}

/**
 * Handles a submitted `/club reports` form. A new theme or layout is
 * answered with today's report in it, so the club sees what it picked.
 */
async function handleReportsModal(interaction: ModalSubmitInteraction) {
    const clubId = interaction.customId.slice(REPORTS_MODAL_PREFIX.length);
    const refuse = (text: string) => interaction.reply({ embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral });

    const club = clubId ? await prisma.trackedCircle.findFirst({ where: { id: clubId, guildId: interaction.guildId ?? '' } }) : null;
    if (!club) return void (await refuse('That club no longer exists.'));
    if (!(await canManageClubStats(interaction.member as GuildMember, club))) {
        return void (await refuse(`You must be a trainer or assistant of **${club.name}** or a Club Manager to do that.`));
    }

    const data: {
        reportMinute: number | null;
        reportTimeZone: string | null;
        reportTheme?: string | null;
        reportLayouts?: FanReportLayout[];
        alertFrequency: AlertFrequency;
    } = { reportMinute: null, reportTimeZone: null, alertFrequency: 'NONE' };

    const rawTime = interaction.fields.getTextInputValue(FIELD.time).trim();
    if (rawTime) {
        const minute = parseTimeOfDay(rawTime);
        if (minute === null) return void (await refuse(`**${rawTime}** is not a time. Try 21:00, 9pm or 9:30 pm.`));
        const zone = interaction.fields.getStringSelectValues(FIELD.zone)[0] ?? JAPAN_TIME_ZONE;
        if (!isTimeZone(zone)) return void (await refuse('That time zone is not available. Pick another.'));
        data.reportMinute = minute;
        data.reportTimeZone = zone;
    }
    // Not picking leaves the theme as it was.
    const theme = interaction.fields.getStringSelectValues(FIELD.theme)[0];
    if (theme === DEFAULT_THEME_CHOICE) data.reportTheme = null;
    else if (theme && PALETTES[theme]) data.reportTheme = theme;
    // Discord requires a tick; an empty or unknown answer keeps the stored layouts.
    const ticked = FAN_REPORT_LAYOUTS.filter((l) => interaction.fields.getCheckboxGroup(FIELD.layouts).includes(l));
    if (ticked.length > 0) data.reportLayouts = ticked;
    // The alert goes with every report, or not at all.
    data.alertFrequency = interaction.fields.getCheckboxGroup(FIELD.alerts).includes(ALERT_ON) ? 'DAILY' : 'NONE';

    const before = layoutsOf(club.reportLayouts).join(',');
    const lookChanged =
        (data.reportTheme !== undefined && data.reportTheme !== club.reportTheme) ||
        (data.reportLayouts !== undefined && data.reportLayouts.join(',') !== before);
    // Rendering the preview can take a moment.
    if (lookChanged) await interaction.deferReply();

    const updated = await prisma.trackedCircle.update({ where: { id: club.id }, data });
    const lines = [`**${updated.name}**`, '', reportSummary(updated)];
    if (lookChanged) {
        const report = await buildCircleReport(updated);
        lines.push('', report ? "Here is today's report in the new look." : 'There is no fan data this month yet, so there is no preview.');
        await interaction.editReply({ embeds: [successEmbed('Reports updated', lines.join('\n'))], files: report ? report.images : [] });
    } else {
        await interaction.reply({ embeds: [successEmbed('Reports updated', lines.join('\n'))] });
    }
}

/**
 * A club's report settings as text. The next report is a Discord timestamp,
 * which every reader sees in their own local time.
 */
export function reportSummary(club: Club, now = new Date()): string {
    const time = reportTimeOf(club);
    const next = Math.floor(nextReportAt(time, now).getTime() / 1000);
    const theme = paletteOf(club.reportTheme);
    const lines = [
        `Fan report: daily at **${formatTimeOfDay(time.minute)} ${describeZone(time.zone, now)}**${hasOwnReportTime(club) ? '' : ' (the default: the daily reset)'}`,
        `Report theme: **${theme.label}**${club.reportTheme && PALETTES[club.reportTheme] ? '' : ' (the default)'} · layout: **${layoutsOf(club.reportLayouts).map((l) => LAYOUT_CHOICES[l].label).join(' and ')}**`,
        `Next: <t:${next}:F> (<t:${next}:R>), shown in your own time.`,
        club.alertFrequency === 'NONE'
            ? 'Behind-quota alert: **off**, so each report is the picture only.'
            : 'Behind-quota alert: **with each report** when anyone is behind, pinging the staff roles.',
    ];
    if (!club.reportChannelId) lines.push('No report channel yet, so nothing posts; a Club Manager sets one with `/club admin`.');
    if (!club.active) lines.push('Syncing is paused, so nothing posts until it is resumed.');
    return lines.join('\n');
}

// ─── /club admin ──────────────────────────────────────────────────────────────

/**
 * Builds the `/club admin` form, for Club Managers: the name (untracked club)
 * or home channels (tracked club), the staff roles, and for a tracked club
 * its report and alert channels. `links` pre-fills the home channels and
 * staff roles; it defaults to the stored lists.
 */
export function buildAdminModal(club: Club, links: ClubFormLinks = { home: club.homeChannelIds, roles: club.staffRoleIds }): ModalBuilder {
    const labels: LabelBuilder[] = [];
    if (club.circleId === null) {
        labels.push(
            new LabelBuilder()
                .setLabel('Name')
                .setTextInputComponent(new TextInputBuilder().setCustomId(FIELD.name).setStyle(TextInputStyle.Short).setValue(club.name).setMaxLength(100)),
            rankField(club),
        );
    } else {
        labels.push(rankField(club));
        const home = new ChannelSelectMenuBuilder()
            .setCustomId(FIELD.home)
            .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum)
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(MAX_HOME_CHANNELS);
        if (links.home.length > 0) home.setDefaultChannels(...links.home.slice(0, MAX_HOME_CHANNELS));
        labels.push(
            new LabelBuilder()
                .setLabel('Home channels')
                .setDescription("The club's own channels. Threads inside them count too.")
                .setChannelSelectMenuComponent(home),
        );
    }
    const roles = new RoleSelectMenuBuilder().setCustomId(FIELD.roles).setRequired(false).setMinValues(0).setMaxValues(MAX_STAFF_ROLES);
    if (links.roles.length > 0) roles.setDefaultRoles(...links.roles.slice(0, MAX_STAFF_ROLES));
    labels.push(
        new LabelBuilder()
            .setLabel('Staff roles')
            .setDescription(`Holders count as ${club.name}'s staff. Empty: its Trainer and Assistant roles by name.`.slice(0, 100))
            .setRoleSelectMenuComponent(roles),
    );
    if (club.circleId !== null) {
        labels.push(
            new LabelBuilder()
                .setLabel('Report channel')
                .setDescription('Daily report and behind-quota pings post here: ID, #mention or link. Empty: none.')
                .setTextInputComponent(reportChannelInput(FIELD.reportChannel, club.reportChannelId)),
        );
    }
    return new ModalBuilder()
        .setCustomId(`${ADMIN_MODAL_PREFIX}${club.id}`)
        .setTitle(`${club.name} admin`.slice(0, 45))
        .addLabelComponents(...labels);
}

/** `/club admin`: opens the Club Manager form. */
async function handleAdmin(interaction: ChatInputCommandInteraction, member: GuildMember) {
    if (!isOfficer(member)) {
        await interaction.reply({ embeds: [errorEmbed("Only Club Managers can change a club's expected rank, name, channels or staff roles.")] });
        return;
    }
    const club = await findClubOrReply(interaction, interaction.options.getString('club', true));
    if (!club) return;
    // A modal must answer within 3 seconds; this is two quick reads.
    await interaction.showModal(buildAdminModal(club, await formLinks(club, interaction.guild as LinkableGuild | null)));
}

/** Handles a submitted `/club admin` form. */
async function handleAdminModal(interaction: ModalSubmitInteraction) {
    const clubId = interaction.customId.slice(ADMIN_MODAL_PREFIX.length);
    const refuse = (text: string) => interaction.reply({ embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral });

    const club = clubId ? await prisma.trackedCircle.findFirst({ where: { id: clubId, guildId: interaction.guildId ?? '' } }) : null;
    if (!club) return void (await refuse('That club no longer exists.'));
    if (!isOfficer(interaction.member as GuildMember)) return void (await refuse("Only Club Managers can change a club's expected rank, name, channels or staff roles."));

    const data: {
        name?: string;
        homeChannelIds?: string[];
        staffRoleIds: string[];
        reportChannelId?: string | null;
        alertChannelId?: string | null;
        rank?: ClubRank | null;
    } = { staffRoleIds: [] };
    const rank = interaction.fields.getStringSelectValues(FIELD.rank)[0];
    const rankChoice = RANK_CHOICES.find((r) => r.value === rank);
    if (rankChoice) data.rank = rankChoice.value as ClubRank;
    if (club.circleId === null) {
        const name = interaction.fields.getTextInputValue(FIELD.name).trim();
        if (!name) return void (await refuse('The club needs a name.'));
        const taken = await prisma.trackedCircle.findFirst({
            where: { guildId: club.guildId, name: { equals: name, mode: 'insensitive' }, NOT: { id: club.id } },
        });
        if (taken) return void (await refuse(`A club named **${name}** already exists.`));
        data.name = name;
    } else {
        const picked = interaction.fields.getSelectedChannels(FIELD.home, false);
        data.homeChannelIds = picked ? [...picked.keys()] : [];
        const report = await resolveReportChannel(interaction, FIELD.reportChannel, 'Report channel');
        if ('error' in report) return void (await refuse(report.error));
        data.reportChannelId = report.id;
        // Alerts follow the report channel (stored as no alert channel). A
        // separate one set with `/fans circle config` or the dashboard stays.
        if (club.alertChannelId === null || club.alertChannelId === club.reportChannelId) data.alertChannelId = null;
    }
    // A role list equal to the name matches is stored empty, so the club keeps
    // following its name (a role made later is picked up).
    const guild = interaction.guild as LinkableGuild | null;
    const clubs = guild ? await guildClubs(club.guildId) : [];
    const pickedRoles = interaction.fields.getSelectedRoles(FIELD.roles, false);
    const matched = guild ? matchedStaffRoleIds(club, clubs, guild.roles.cache.values()) : [];
    data.staffRoleIds = listToStore(pickedRoles ? [...pickedRoles.keys()] : [], matched);

    const updated = await prisma.trackedCircle.update({ where: { id: club.id }, data });
    const after = guild ? await guildClubs(club.guildId) : [];
    const home: Links = { ids: updated.homeChannelIds, matched: false };
    const roles: Links = guild ? staffRolesOf(updated, after, guild) : { ids: updated.staffRoleIds, matched: false };
    const lines = [
        `**${updated.name}** · expected rank **${formatRank(updated.rank)}**`,
        ...(cutoffDetail(cutoffForRank(updated.rank)) ? [cutoffDetail(cutoffForRank(updated.rank))!] : []),
        ...(updated.circleId !== null ? [`Home channels: ${linksText(home, (id) => `<#${id}>`)}`] : []),
        `Staff roles: ${linksText(roles, (id) => `<@&${id}>`)}`,
        ...(updated.circleId !== null
            ? [
                  `Report channel: ${updated.reportChannelId ? `<#${updated.reportChannelId}>` : 'none, so no report or alert posts'}`,
                  ...(updated.alertChannelId ? [`Alerts: <#${updated.alertChannelId}> (set separately)`] : []),
              ]
            : []),
    ];
    await interaction.reply({ embeds: [successEmbed('Club updated', lines.join('\n'))] });
    void refreshDirectory(interaction.guild as unknown as DirectoryGuild | null);
}

/** A list of roles or channels as text, saying when it was matched by name. */
function linksText(links: Links, mention: (id: string) => string): string {
    if (links.ids.length === 0) return links.matched ? 'none found by name' : 'none';
    return `${links.ids.map(mention).join(' ')}${links.matched ? ' (matched by name)' : ''}`;
}

/**
 * `/club links`: each club's staff roles, as the bot reads them from the
 * server, so a Club Manager can see which were matched by name and fix them
 * with `/club admin`. Role and channel mentions in an embed do not
 * ping anyone.
 */
async function handleLinks(interaction: ChatInputCommandInteraction) {
    const guild = interaction.guild as LinkableGuild | null;
    const clubs = await prisma.trackedCircle.findMany({ where: { guildId: interaction.guildId! }, orderBy: { name: 'asc' } });
    if (clubs.length === 0) {
        await interaction.reply({ embeds: [infoEmbed('Club links', 'No clubs yet.')], flags: MessageFlags.Ephemeral });
        return;
    }
    const lines = clubs.map((club) => {
        const roles = guild ? staffRolesOf(club, clubs, guild) : { ids: club.staffRoleIds, matched: false };
        return `**${club.name}**${club.circleId === null ? ' (no uma.moe circle)' : ''}\nStaff roles: ${linksText(roles, (id) => `<@&${id}>`)}`;
    });
    // An embed description holds 4096 characters; split across embeds if needed.
    const embeds = [];
    let chunk = '';
    for (const line of lines) {
        if (chunk && chunk.length + line.length + 2 > 4000) {
            embeds.push(infoEmbed(embeds.length === 0 ? 'Club links' : 'Club links (cont.)', chunk));
            chunk = '';
        }
        chunk = chunk ? `${chunk}\n\n${line}` : line;
    }
    if (chunk) embeds.push(infoEmbed(embeds.length === 0 ? 'Club links' : 'Club links (cont.)', chunk));
    await interaction.reply({ embeds: embeds.slice(0, 10), flags: MessageFlags.Ephemeral });
}

/**
 * `/club profile`: opens the profile form for the club's staff and Club
 * Managers (see `clubProfile.ts`).
 */
async function handleProfile(interaction: ChatInputCommandInteraction, member: GuildMember) {
    const club = await findClubOrReply(interaction, interaction.options.getString('club', true));
    if (!club) return;
    const full = isOfficer(member);
    if (!full && !(await canManageClubStats(member, club))) {
        await interaction.reply({ embeds: [errorEmbed(`You must be a trainer or assistant of **${club.name}** or a Club Manager to do that.`)], flags: MessageFlags.Ephemeral });
        return;
    }
    const hasBanner = (await prisma.clubBanner.count({ where: { clubId: club.id } })) > 0;
    await interaction.showModal(buildProfileModal(club, full, hasBanner));
}

/**
 * `/club directory`: posts the club directory in a channel, or refreshes it
 * where it is. Club Managers only. After this, club changes refresh it on
 * their own.
 */
async function handleDirectory(interaction: ChatInputCommandInteraction, member: GuildMember) {
    if (!isOfficer(member)) {
        await interaction.reply({ embeds: [errorEmbed('Only Club Managers can post the club directory.')], flags: MessageFlags.Ephemeral });
        return;
    }
    const existing = await prisma.clubDirectory.findUnique({ where: { guildId: interaction.guildId! } });
    const channelId = interaction.options.getChannel('channel')?.id ?? existing?.channelId ?? null;
    if (!channelId) {
        await interaction.reply({ embeds: [errorEmbed('Pick a channel to post the directory in.')], flags: MessageFlags.Ephemeral });
        return;
    }

    // Posting a card per club takes longer than Discord's 3-second reply window.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const fetchChannel = async (id: string) => {
        const channel = await interaction.client.channels.fetch(id).catch(() => null);
        return channel && 'send' in channel && 'messages' in channel ? (channel as unknown as DirectoryChannel) : null;
    };
    const channel = await fetchChannel(channelId);
    if (!channel) {
        await interaction.editReply({ embeds: [errorEmbed(`Akikawa cannot post in <#${channelId}>.`)] });
        return;
    }
    try {
        // Every message is rewritten, which also finds any deleted by hand.
        const result = await publishDirectory(interaction.guild as unknown as DirectoryGuild, channel, fetchChannel, { force: true });
        const lines = [
            `${result.mode === 'edited' ? 'Updated' : 'Posted'} the directory in <#${channel.id}> with ${result.listed} club${result.listed === 1 ? '' : 's'}.`,
            ...(result.untiered.length > 0
                ? [`Not listed, with no expected rank: ${result.untiered.map((n) => `**${n}**`).join(', ')}. Set one with \`/club admin\`.`]
                : []),
            'It updates itself when a club changes.',
        ];
        await interaction.editReply({ embeds: [successEmbed('Club directory', lines.join('\n'))] });
    } catch (e) {
        await interaction.editReply({
            embeds: [errorEmbed(`Could not post the directory in <#${channel.id}>: ${e instanceof Error ? e.message : String(e)}. Check Akikawa can send messages, embed links and attach files there.`)],
        });
    }
}

/**
 * `/club poster`: every club with a tier on one picture (see
 * `renderClubPoster`), shown here. The club directory posts the same picture
 * as its last message and keeps it up to date, so there is no channel option.
 */
async function handlePoster(interaction: ChatInputCommandInteraction) {
    await interaction.deferReply();
    const clubs = await prisma.trackedCircle.findMany({ where: { guildId: interaction.guildId! }, orderBy: { name: 'asc' } });
    const untiered = clubs.filter((c) => rankGroup(c.rank) === null).map((c) => `**${c.name}**`);
    const file = new AttachmentBuilder(await renderClubPoster(await posterClubs(clubs), { extra: [JP_SECTION] }), { name: 'clubs.jpg' });
    const skipped = untiered.length > 0 ? `Not on it, with no expected rank: ${untiered.join(', ')}. Set one with \`/club admin\`.` : null;
    await interaction.editReply({ ...(skipped ? { content: skipped } : {}), files: [file] });
}

async function handleDelete(interaction: ChatInputCommandInteraction, member: GuildMember) {
    if (!isOfficer(member)) {
        await interaction.reply({ embeds: [errorEmbed('Only Club Managers can delete clubs.')] });
        return;
    }

    const clubId = interaction.options.getString('club', true);
    const club = await findClubOrReply(interaction, clubId);
    if (!club) return;

    // Fan snapshots and staff go with it (cascade); the old Club backup table is untouched.
    await prisma.trackedCircle.delete({ where: { id: club.id } });
    await interaction.reply({ embeds: [successEmbed('Club deleted', `**${club.name}**, its staff and its fan history were removed.`)] });
}

async function handleView(interaction: ChatInputCommandInteraction) {
    const clubId = interaction.options.getString('club', true);
    const club = await findClubOrReply(interaction, clubId);
    if (!club) return;

    await interaction.deferReply();

    const members: ClubMember[] = await prisma.clubMember.findMany({ where: { clubId: club.id } });
    // await interaction.reply({ embeds: [clubEmbed(club, members)] });

    const staffNames = new Map<string, string>();
    for (const m of members) {
        try {
            const guildMember = await interaction.guild!.members.fetch(m.discordUserId);
            staffNames.set(m.discordUserId, guildMember.displayName);
        } catch {
            staffNames.set(m.discordUserId, 'Unknown Member');
        }
    }
    
    const buffer = await renderClubView({ ...(await clubSummary(club)), members }, staffNames);
    const attachment = new AttachmentBuilder(buffer, { name: `club-view-${club.name}.png` });
    await interaction.editReply({ files: [attachment] });
}

async function handleList(interaction: ChatInputCommandInteraction) {
    // const clubs = await prisma.club.findMany({ orderBy: { name: 'asc' } });

    // const embed = infoEmbed(`Clubs (${clubs.length})`).addFields(
    //     clubs.map((c: Club) => ({
    //         name: c.name,
    //         value: `Rank: **${formatRank(c.rank)}** | Headcount: **${c.headcount}/${MAX_HEADCOUNT}** | Fans: **${formatFanCount(c.fanCountAmount, c.fanCountPeriod)}**`,
    //     })),
    // );

    // await interaction.reply({ embeds: [embed] });

    await interaction.deferReply();
    
    const clubs = await prisma.trackedCircle.findMany({ where: { guildId: interaction.guildId! }, orderBy: { name: 'asc' } });
    // The JP clubs, written by hand (uma.moe does not track them), come last.
    const jp = JP_SECTION.clubs.map((c) => ({ id: c.id, name: c.name, rank: c.rank, headcount: c.headcount, quotaText: c.quotaText, dailyRequirement: c.dailyRequirement }));
    const buffer = await renderClubList(await Promise.all(clubs.map(clubSummary)), { extra: [{ label: JP_SECTION.title, clubs: jp }] });
    const attachment = new AttachmentBuilder(buffer, { name: 'club-directory.png' });
    await interaction.editReply({ files: [attachment] });
}

/**
 * Parses a club fan count into millions, the unit it is stored and shown in.
 *
 * The option says "in millions", so a bare number is millions ("50" is 50M).
 * K, M and B are also accepted, in either case and with or without a space,
 * as are thousands separators ("1,500M"). Only "50M" with no space used to
 * pass, which rejected ordinary input like "50" or "50 m".
 *
 * @returns The amount in millions, or null when it is not a positive amount.
 */
export function parseClubFanAmount(input: string): number | null {
    const cleaned = /^\s*\d{1,3}(,\d{3})+(\.\d+)?\s*[kmb]?\s*$/i.test(input) ? input.replace(/,/g, '') : input;
    const match = /^\s*(\d+(?:\.\d+)?)\s*([kmb])?\s*$/i.exec(cleaned);
    if (!match) return null;
    const value = Number(match[1]);
    const perMillion = { k: 0.001, m: 1, b: 1000 }[match[2]?.toLowerCase() ?? ''] ?? 1;
    const amount = value * perMillion;
    return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/**
 * The quota as the form's text field shows it, exactly, so saving the form
 * unchanged keeps the same number: 90000000 is "90M", 2500000 is "2500K". A
 * bare number in the field means millions, so an odd amount is written in M.
 * An old club fan count (in millions) stands in when no quota was set.
 */
function quotaInputValue(club: Club): string {
    const quota = toSafeNumber(club.quota);
    if (quota === 0) return club.fanCountAmount === null ? '' : `${club.fanCountAmount}M`;
    if (quota % 1_000_000_000 === 0) return `${quota / 1_000_000_000}B`;
    if (quota % 1_000_000 === 0) return `${quota / 1_000_000}M`;
    if (quota % 1_000 === 0) return `${quota / 1_000}K`;
    return `${quota / 1_000_000}M`;
}

/** Builds the `/club fancount` form: the quota per member and its period. */
export function buildFancountModal(club: Club): ModalBuilder {
    const quota = new TextInputBuilder().setCustomId(FIELD.quota).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(20).setPlaceholder('90M');
    const value = quotaInputValue(club);
    if (value) quota.setValue(value);
    return new ModalBuilder()
        .setCustomId(`${FANCOUNT_MODAL_PREFIX}${club.id}`)
        .setTitle(`${club.name} quota`.slice(0, 45))
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Quota per member')
                .setDescription('Fans each member owes per period, e.g. 90M, 500K or 1.2B; a bare number is millions. Empty to clear.')
                .setTextInputComponent(quota),
            new LabelBuilder().setLabel('Quota period').setStringSelectMenuComponent(
                new StringSelectMenuBuilder()
                    .setCustomId(FIELD.period)
                    .addOptions(PERIOD_CHOICES.map((p) => ({ label: p.name, value: p.value, default: p.value === club.quotaPeriod }))),
            ),
            new LabelBuilder()
                .setLabel('Starts')
                .setDescription('Days already played keep the old quota unless it covers the whole month.')
                .setStringSelectMenuComponent(
                    new StringSelectMenuBuilder()
                        .setCustomId(FIELD.quotaFrom)
                        .addOptions(
                            { label: 'From today', value: QUOTA_FROM_TODAY, description: 'Earlier days this month keep the old quota.', default: true },
                            { label: 'From the start of the month', value: QUOTA_FROM_MONTH, description: 'Every day this month owes the new quota.' },
                        ),
                ),
        );
}

/** The fancount form's "Starts" choices. */
const QUOTA_FROM_TODAY = 'today';
const QUOTA_FROM_MONTH = 'month';

/**
 * `/club trend`: the rank cutoffs' points this month, day by day, and how
 * far a named club, or every tracked club, is from each. Anyone may run it.
 */
async function handleTrend(interaction: ChatInputCommandInteraction) {
    const value = interaction.options.getString('club');
    // "All clubs" from the list, or typed as "all" (or "all clubs") without picking.
    const all = value !== null && [ALL_CLUBS, 'all', 'all clubs'].includes(value.trim().toLowerCase());
    const named = all ? null : value;
    const club = named ? await findClubOrReply(interaction, named) : null;
    if (named && !club) return;
    await interaction.deferReply();
    // Every active club with a uma.moe circle: the others have no points.
    const clubs = all
        ? await prisma.trackedCircle.findMany({ where: { guildId: interaction.guildId!, active: true, circleId: { not: null } } })
        : club
          ? [club]
          : [];

    const { year, month, day } = currentGameMonth();
    const monthLabel = new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const trend = buildCutoffTrend(await cutoffReadings(year, month), {
        monthLabel,
        today: day,
        clubs: clubs.map((c) => ({ name: c.name, points: c.monthlyPoints === null ? null : toSafeNumber(c.monthlyPoints), rank: c.monthlyRank })),
    });
    await interaction.editReply({ files: [new AttachmentBuilder(await renderCutoffTrend(trend), { name: 'cutoff-trend.png' })] });
}

/** `/club fancount`: opens the quota form for the club's staff or a Club Manager. */
async function handleFancount(interaction: ChatInputCommandInteraction, member: GuildMember) {
    const club = await findClubOrReply(interaction, interaction.options.getString('club', true));
    if (!club) return;
    if (!(await canManageClubStats(member, club))) {
        await interaction.reply({ embeds: [errorEmbed(`You must be a trainer or assistant of **${club.name}** or a Club Manager to do that.`)] });
        return;
    }
    await interaction.showModal(buildFancountModal(club));
}

/** Handles a submitted `/club fancount` form. */
async function handleFancountModal(interaction: ModalSubmitInteraction) {
    const clubId = interaction.customId.slice(FANCOUNT_MODAL_PREFIX.length);
    const refuse = (text: string) => interaction.reply({ embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral });

    const club = clubId ? await prisma.trackedCircle.findFirst({ where: { id: clubId, guildId: interaction.guildId ?? '' } }) : null;
    if (!club) return void (await refuse('That club no longer exists.'));
    if (!(await canManageClubStats(interaction.member as GuildMember, club))) {
        return void (await refuse(`You must be a trainer or assistant of **${club.name}** or a Club Manager to do that.`));
    }

    // Empty clears the quota. Amounts are in millions unless they say K or B.
    const raw = interaction.fields.getTextInputValue(FIELD.quota).trim();
    const millions = raw ? parseClubFanAmount(raw) : 0;
    if (millions === null) return void (await refuse('Quota must be an amount like 90M, 500K, 1.2B or 90 (millions), or empty.'));
    const period = interaction.fields.getStringSelectValues(FIELD.period)[0];
    const wholeMonth = interaction.fields.getStringSelectValues(FIELD.quotaFrom)[0] === QUOTA_FROM_MONTH;
    const quota = BigInt(Math.round(millions * 1_000_000));
    const quotaPeriod = PERIOD_CHOICES.some((p) => p.value === period) ? (period as QuotaPeriod) : club.quotaPeriod;

    // From the day in progress, so the days already played keep the quota
    // they were played under; or the whole month, when chosen.
    const today = currentGameMonth().day;
    const fromDay = wholeMonth ? 1 : today;
    const changed = quota !== club.quota || quotaPeriod !== club.quotaPeriod;
    if (changed || wholeMonth) {
        await recordQuotaChange(club.id, { quota: club.quota, period: club.quotaPeriod }, { quota, period: quotaPeriod }, fromDay);
    }
    // The old club fan count is cleared so it never shows as a second, stale number.
    const updated = await prisma.trackedCircle.update({
        where: { id: club.id },
        data: { quota, quotaPeriod, fanCountAmount: null, fanCountPeriod: null },
    });
    // What the expected rank is up against, next to the quota it informs.
    const detail = cutoffDetail(cutoffForRank(updated.rank));
    const from = !changed && !wholeMonth
        ? null
        : fromDay === 1
          ? 'It applies to every day this month.'
          : `It applies from day ${fromDay}; days 1–${fromDay - 1} keep **${clubQuotaText(club)}**.`;
    const lines = [`**${updated.name}** quota is now **${clubQuotaText(updated)}** per member.`, ...(from ? [from] : []), ...(detail ? [detail] : [])];
    await interaction.reply({ embeds: [successEmbed('Quota updated', lines.join('\n'))] });
    void refreshDirectory(interaction.guild as unknown as DirectoryGuild | null);
}

async function handleMemberSubcommand(interaction: ChatInputCommandInteraction, member: GuildMember, sub: string) {
    if (!isOfficer(member)) {
        await interaction.reply({ embeds: [errorEmbed('Only Club Managers can manage club trainers/assistants.')] });
        return;
    }

    const clubId = interaction.options.getString('club', true);
    const club = await findClubOrReply(interaction, clubId);
    if (!club) return;

    switch(sub) {
        case 'add': {
            const target = interaction.options.getUser('member', true);
            const role = interaction.options.getString('role', true) as ClubMemberRole;

            const existing = await prisma.clubMember.findUnique({ where: { clubId_discordUserId: { clubId: club.id, discordUserId: target.id } } });
            if (existing) {
                await interaction.reply({ embeds: [errorEmbed(`<@${target.id}> is already **${formatMemberRole(existing.role).toLowerCase()}** of **${club.name}**. Use \`/club member edit\` to change their role.`)] });
                return;
            }

            await prisma.clubMember.create({ data: { clubId: club.id, discordUserId: target.id, role } });
            await interaction.reply({ embeds: [successEmbed('Club Staff Added', `<@${target.id}> is now a **${formatMemberRole(role)}** of **${club.name}**.`)] });
            break;
        }
        case 'edit': {
            const target = interaction.options.getUser('member', true);
            const role = interaction.options.getString('role', true) as ClubMemberRole;

            const existing = await prisma.clubMember.findUnique({ where: { clubId_discordUserId: { clubId: club.id, discordUserId: target.id } } });
            if (!existing) {
                await interaction.reply({ embeds: [errorEmbed(`<@${target.id}> is not staff of **${club.name}**.`)] });
                return;
            }

            await prisma.clubMember.update({ where: { clubId_discordUserId: { clubId: club.id, discordUserId: target.id } }, data: { role } });
            await interaction.reply({ embeds: [successEmbed('Club Staff Updated', `<@${target.id}> is now a **${formatMemberRole(role)}** of **${club.name}**.`)]});
            break;
        }
        case 'remove': {
            const target = interaction.options.getUser('member', true);

            const existing = await prisma.clubMember.findUnique({ where: { clubId_discordUserId: { clubId: club.id, discordUserId: target.id } } });
            if (!existing) {
                await interaction.reply({ embeds: [errorEmbed(`<@${target.id}> is not staff of **${club.name}**.`)] });
                return;
            }

            await prisma.clubMember.delete({ where: { clubId_discordUserId: { clubId: club.id, discordUserId: target.id } } });
            await interaction.reply({ embeds: [successEmbed('Club Staff Removed', `<@${target.id}> is no longer staff of **${club.name}**.`)] });
            break;
        }
        case 'list': {
            const members: ClubMember[] = await prisma.clubMember.findMany({ where: { clubId: club.id } });
            const trainers = members.filter((m) => m.role === 'TRAINER');
            const assistants = members.filter((m) => m.role === 'ASSISTANT');

            const embed = infoEmbed(`${club.name} - Staff`).addFields(
                { name: `Trainers`, value: trainers.length ? trainers.map((m) => `<@${m.discordUserId}>`).join('\n') : 'None assigned' },
                { name: `Assistants (${assistants.length})`, value: assistants.length ? assistants.map((m) => `<@${m.discordUserId}>`).join('\n') : 'None assigned'},
            );

            await interaction.reply({ embeds: [embed] });
            break;
        }
    }
}
import { AutocompleteInteraction } from "discord.js";
import { prisma } from '../db/prisma';

/** The `club:` value meaning every club, where a command offers it. */
export const ALL_CLUBS = '*all';

/**
 * Autocompletes clubs by name. With `offerAll`, "All clubs" comes first
 * while the typed text could still be heading for it (empty, or a start of
 * "all clubs").
 */
export async function autoCompleteClubName(interaction: AutocompleteInteraction, offerAll = false) {
    const focusedValue = interaction.options.getFocused();
    const typed = focusedValue.trim().toLowerCase();
    const all = offerAll && 'all clubs'.startsWith(typed) ? [{ name: 'All clubs', value: ALL_CLUBS }] : [];
    // Clubs are TrackedCircle rows (with or without uma.moe tracking).
    const clubs = await prisma.trackedCircle.findMany({
        where: { guildId: interaction.guildId ?? '', name: { contains: focusedValue, mode: 'insensitive' } },
        take: 25 - all.length,
        orderBy: { name: 'asc' },
    });
    await interaction.respond([...all, ...clubs.map((c: { name: any; id: any; }) => ({ name: c.name, value: c.id}))]);
}
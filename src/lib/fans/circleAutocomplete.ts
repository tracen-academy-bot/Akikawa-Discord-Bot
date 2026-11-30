import type { AutocompleteInteraction } from 'discord.js';
import { prisma } from '../../db/prisma';
import { TRACKED } from './ingest';

/** Autocompletes tracked circles (clubs with a uma.moe circle) for this guild by name. */
export async function autocompleteTrackedCircle(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused().toLowerCase();

    const circles = await prisma.trackedCircle.findMany({
        // Fan commands only make sense for clubs with a uma.moe circle.
        where: { guildId: interaction.guildId ?? '', ...TRACKED },
        orderBy: { name: 'asc' },
        take: 25,
    });

    // Filtered in memory: a guild tracks a handful of circles, so this avoids a
    // case-insensitive LIKE for no benefit.
    const matches = circles
        .filter((c) => c.name.toLowerCase().includes(focused))
        .slice(0, 25)
        .map((c) => ({ name: `${c.name}${c.active ? '' : ' (paused)'}`, value: c.id }));

    await interaction.respond(matches);
}

/**
 * The circle a `circle:` option means, from `pool`. The option normally holds
 * the circle's ID, picked from the autocomplete list; a name typed and sent
 * without picking arrives as plain text instead. So: the ID, else the one
 * circle whose name matches ignoring case, else the one whose name contains
 * it ignoring case. Null when nothing, or more than one, matches.
 */
export function matchCircleOption<T extends { id: string; name: string }>(pool: readonly T[], value: string): T | null {
    const byId = pool.find((c) => c.id === value);
    if (byId) return byId;
    const typed = value.trim().toLowerCase();
    if (!typed) return null;
    const exact = pool.filter((c) => c.name.toLowerCase() === typed);
    if (exact.length > 0) return exact.length === 1 ? exact[0]! : null;
    const partial = pool.filter((c) => c.name.toLowerCase().includes(typed));
    return partial.length === 1 ? partial[0]! : null;
}

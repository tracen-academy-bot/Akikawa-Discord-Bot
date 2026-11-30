/**
 * Rebuilds the rank cutoffs' past days for `/club trend`, this month and
 * last, from the whole top 3,900, and stores them, keeping readings already
 * stored. The bot itself only fills the last 7 days, from the circles around
 * each cutoff; this is for the rest, by hand.
 *
 *     npm run cutoff-history            # rebuild and store
 *     npm run cutoff-history -- --dry   # rebuild and print only
 *
 * Needs EXTERNAL_API_KEY and DATABASE_URL, like the bot. About 7,000 uma.moe
 * requests, one every two seconds to stay inside uma.moe's rate limit: about
 * four hours. It shares the rate limit with the bot's own syncs.
 */
import { prisma } from '../src/db/prisma';
import { rebuildCutoffHistory, storeRebuild } from '../src/lib/fans/cutoffHistory';

async function main() {
    const dry = process.argv.includes('--dry');
    const t0 = Date.now();
    const months = await rebuildCutoffHistory({ log: (line) => console.log(`${Math.round((Date.now() - t0) / 1000)}s ${line}`) });
    for (const m of months) {
        console.log(`${m.year}-${String(m.month).padStart(2, '0')}: ${m.circles} circles, ${m.failed} failed, ${m.readings.length} readings`);
        for (const c of m.checks) {
            console.log(`  day ${c.day} T${c.cutoff}: rebuilt ${c.rebuilt.toLocaleString('en-US')}, uma.moe ${c.exact.toLocaleString('en-US')} (${(((c.rebuilt - c.exact) / c.exact) * 100).toFixed(2)}%)`);
        }
    }
    if (!dry) console.log(`Stored ${await storeRebuild(months)} new readings.`);
    await prisma.$disconnect();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});

import { createHash } from 'node:crypto';

import { Actor, log } from 'apify';

import { Collector } from './collect.js';
import { deliver } from './delivery.js';
import type { Ledger } from './delivery.js';
import { InputError, parseInput } from './input.js';
import type { RawInput } from './input.js';
import { OutOfTimeError, readNotices } from './source.js';
import { SOURCE_NAMES } from './types.js';
import type { NoticeRow } from './types.js';

/** Must match the event defined in the Actor's monetisation settings. */
const NOTICE_SAVED = 'notice-saved';
/** Lets a restarted run continue with the same time window and without charging twice. */
const STATE_KEY = 'RUN_STATE';
const REPORT_KEY = 'RUN_REPORT';
const DATASET_PAGE = 5000;
/** Time kept free at the end of a run to save what was found. */
const RESERVE_MS = 60_000;

interface RunState { input: string; startedAt: string; charged: number }

/** With the automatic per-row event switched on, every notice would be billed twice. Better no run than that. */
function refuseDoubleCharging(): void {
    const { isPayPerEvent, perEventPrices } = Actor.getChargingManager().getPricingInfo();
    if (isPayPerEvent && (perEventPrices['apify-default-dataset-item'] ?? 0) > 0) {
        throw new Error('This Actor is not set up correctly: its owner has to remove the "apify-default-dataset-item" event from the pricing. Nothing was charged for notices.');
    }
}

const ledgerFor = (state: RunState): Ledger => ({
    async savedIds() {
        const dataset = await Actor.openDataset<{ noticeId?: string }>();
        const ids: string[] = [];
        for (let offset = 0; ; offset += DATASET_PAGE) {
            const { items } = await dataset.getData({ offset, limit: DATASET_PAGE, fields: ['noticeId'] });
            if (!items.length) return ids;
            for (const { noticeId } of items) if (noticeId) ids.push(noticeId);
        }
    },
    async save(rows: NoticeRow[]) {
        await Actor.pushData(rows as unknown as Record<string, unknown>[]);
    },
    // Apify's own count wins if it is higher.
    recordedCharges: async () => Math.max(state.charged, Actor.getChargingManager().getChargedEventCount(NOTICE_SAVED)),
    async recordCharges(total) {
        state.charged = total;
        await Actor.setValue(STATE_KEY, state);
    },
    budget: () => Actor.getChargingManager().calculateMaxEventChargeCountWithinLimit(NOTICE_SAVED),
    async charge(count) {
        const result = await Actor.charge({ eventName: NOTICE_SAVED, count });
        return result.eventChargeLimitReached;
    },
});

async function run(): Promise<string> {
    refuseDoubleCharging();
    const raw = await Actor.getInput<RawInput>();
    const fingerprint = createHash('sha256').update(JSON.stringify(raw ?? {})).digest('hex');
    const previous = await Actor.getValue<RunState>(STATE_KEY);
    const sameInput = previous?.input === fingerprint;
    const state: RunState = {
        input: fingerprint,
        startedAt: sameInput ? previous.startedAt : new Date().toISOString(),
        charged: previous?.charged ?? 0,
    };
    const startedAt = new Date(state.startedAt);
    const input = parseInput(raw, startedAt);
    await Actor.setValue(STATE_KEY, state);
    if (previous) log.info('Continuing a restarted run. Notices that were already saved are not saved or charged again.');

    const timeoutAt = Actor.configuration.timeoutAt?.getTime();
    const stopAt = timeoutAt ? timeoutAt - RESERVE_MS : Infinity;
    const collector = new Collector(input, startedAt);
    const problems: string[] = [];
    let failures = 0;
    log.info(`Reading notices published from ${input.window.from} to ${input.window.to} (UK time).`);
    for (const source of input.sources) {
        const name = SOURCE_NAMES[source];
        let pages = 0;
        let read = 0;
        try {
            for await (const releases of readNotices(source, input.window, { stopAt, onNote: (note) => log.warning(`${name}: ${note}`) })) {
                for (const release of releases) collector.add(release, source);
                read += releases.length;
                if (++pages % 10 === 0) {
                    log.info(`${name}: ${read} notices read so far, back to ${releases.at(-1)?.date ?? 'unknown'}.`);
                    await Actor.setStatusMessage(`Reading ${name}: ${read} notices so far`);
                }
            }
            log.info(`${name}: finished, ${read} notices read on ${pages} page(s).`);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            if (!(error instanceof OutOfTimeError)) failures++;
            problems.push(`${name} was not read completely (${reason}), older notices in the window are missing`);
            log.error(`${name}: stopped after ${read} notices: ${reason}`);
        }
    }
    if (failures === input.sources.length && collector.stats.noticesRead === 0) throw new Error(`No notices could be read. ${problems.join('. ')}.`);

    const rows = collector.finish();
    const { stats } = collector;
    const result = await deliver(rows, input.maxItems, ledgerFor(state), previous !== null);
    const saved = result.savedBefore + result.savedNow;
    const report = { window: input.window, ...stats, saved, notSaved: Math.max(0, stats.matched - saved), limitReached: result.limitReached, complete: !problems.length, problems };
    await Actor.setValue(REPORT_KEY, report);
    log.info('Run report', report);

    const parts = [`Saved ${saved} of ${stats.matched} matching notices (${stats.noticesRead} read).`];
    if (result.limitReached) parts.push('Stopped early: the maximum cost set for this run was reached.');
    else if (saved < stats.matched) parts.push(`${stats.matched - saved} more matched but were not saved because of maxItems (${input.maxItems}).`);
    if (stats.noUsableValue) parts.push(`${stats.noUsableValue} left out because they give no value in pounds.`);
    if (stats.noContractEnd) parts.push(`${stats.noContractEnd} left out because they give no contract end date.`);
    if (stats.noRegionGiven) parts.push(`${stats.noRegionGiven} left out because they give no region.`);
    if (problems.length) parts.unshift(`INCOMPLETE: ${problems.join('. ')}.`);
    return parts.join(' ');
}

await Actor.init();
try {
    await Actor.exit(await run());
} catch (error) {
    if (!(error instanceof InputError)) log.exception(error as Error, 'The run failed');
    await Actor.fail(error instanceof Error ? error.message : String(error));
}

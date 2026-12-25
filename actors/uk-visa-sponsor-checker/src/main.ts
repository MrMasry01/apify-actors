import { createHash } from 'node:crypto';

import { Actor, log } from 'apify';

import { CompanyChecker } from './checker.js';
import type { CheckProgress, Item } from './checker.js';
import { detectCompanyField, InputError, parseInput, readField } from './input.js';
import type { ActorInput, RawInput } from './input.js';
import { SponsorMatcher } from './matcher.js';
import { normalise } from './normalise.js';
import { browseRow, filterSponsors } from './output.js';
import { downloadRegister } from './register.js';
import type { RegisterFile, Sponsor } from './register.js';

/** These names must match the events defined in the Actor's monetisation settings. */
const COMPANY_CHECKED = 'company-checked';
const SPONSOR_RECORD = 'sponsor-record';
const BATCH_SIZE = 100;
const DATASET_PAGE_SIZE = 1000;
/** Record in the default key-value store that lets a restarted run continue without charging twice. */
const PROGRESS_KEY = 'RUN_PROGRESS';

const budgetFor = (eventName: string): number =>
    Actor.getChargingManager().calculateMaxEventChargeCountWithinLimit(eventName);

const fingerprint = (input: ActorInput): string => createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** Progress of this same run before a migration, reboot or resurrection. Ignored if the input is different. */
async function loadProgress<T extends object>(input: ActorInput): Promise<T | null> {
    const saved = await Actor.getValue<{ input: string; progress: T }>(PROGRESS_KEY);
    if (saved?.input !== fingerprint(input)) return null;
    log.info('Continuing a restarted run. Work that was already charged is not charged again.');
    return saved.progress;
}

/**
 * Saves rows first and charges last, so nobody pays for a row that was not delivered. The progress is
 * recorded before the charge: if the run dies in between, the batch is free instead of charged twice.
 */
async function deliver(input: ActorInput, rows: Item[], eventName: string, units: number, progress: object): Promise<void> {
    if (rows.length) await Actor.pushData(rows);
    await Actor.setValue(PROGRESS_KEY, { input: fingerprint(input), progress });
    if (units > 0) await Actor.charge({ eventName, count: units });
}

async function runCheck(input: ActorInput, sponsors: Sponsor[], file: RegisterFile): Promise<string> {
    const billing = {
        budget: () => budgetFor(COMPANY_CHECKED),
        deliver: async (rows: Item[], units: number, progress: CheckProgress) => deliver(input, rows, COMPANY_CHECKED, units, progress),
    };
    const previous = await loadProgress<CheckProgress>(input);
    const checker = new CompanyChecker(new SponsorMatcher(sponsors), file, input, billing, previous);
    let proceed = true;
    for (const company of input.companies) {
        proceed = await checker.handle(company);
        if (!proceed) break;
    }

    if (proceed && input.datasetId) {
        const dataset = await Actor.openDataset<Item>(input.datasetId);
        let field = input.companyField;
        for (let offset = 0; proceed; offset += DATASET_PAGE_SIZE) {
            const { items } = await dataset.getData({ offset, limit: DATASET_PAGE_SIZE });
            if (!items.length) {
                if (offset === 0) log.warning(`Dataset "${input.datasetId}" is empty.`);
                break;
            }
            if (offset === 0) {
                field ??= detectCompanyField(items);
                const found = field && items.some((item) => readField(item, field!) !== null);
                if (!field || !found) {
                    throw new InputError(
                        `${field ? `No item has a company name in the field "${field}".` : 'Could not tell which field holds the company name.'} ` +
                            `Set "companyField" to one of: ${Object.keys(items[0]!).slice(0, 40).join(', ')}`,
                    );
                }
                log.info(`Reading company names from the dataset field "${field}".`);
            }
            for (const item of items) {
                const name = readField(item, field!);
                if (!name || !normalise(name)) {
                    checker.skip();
                    continue;
                }
                const town = input.townField ? readField(item, input.townField) : null;
                proceed = await checker.handle({ name: name.replace(/\s+/g, ' ').trim(), town }, item);
                if (!proceed) break;
            }
        }
    }
    await checker.flush();

    const { stats } = checker;
    log.info('Check finished', { ...stats });
    const parts = [
        `Checked ${stats.companies} companies: ${stats.licensed} licensed, ${stats.possible} possible, ${stats.notFound} not found.`,
    ];
    if (stats.skippedItems) parts.push(`${stats.skippedItems} dataset items had no company name and were skipped.`);
    if (stats.limitReached) parts.push('Stopped early: the maximum cost set for this run was reached.');
    else if (!proceed) parts.push(`Stopped at maxItems (${input.maxItems}).`);
    return parts.join(' ');
}

async function runBrowse(input: ActorInput, sponsors: Sponsor[], file: RegisterFile): Promise<string> {
    const found = filterSponsors(sponsors, input);
    const wanted = found.slice(0, input.maxItems);
    let saved = (await loadProgress<{ saved: number }>(input))?.saved ?? 0;
    let limitReached = false;
    while (saved < wanted.length) {
        const batch = wanted.slice(saved, saved + Math.min(BATCH_SIZE, budgetFor(SPONSOR_RECORD)));
        if (!batch.length) {
            limitReached = true;
            break;
        }
        saved += batch.length;
        await deliver(input, batch.map((sponsor) => browseRow(sponsor, file)), SPONSOR_RECORD, batch.length, { saved });
    }
    const stopped = limitReached ? ' Stopped early: the maximum cost set for this run was reached.' : '';
    return `Saved ${saved} of ${found.length} matching sponsors.${stopped}`;
}

/** Rows and events would both be billed if the owner leaves the automatic per-row event switched on. */
function warnAboutDoubleCharging(): void {
    const { isPayPerEvent, perEventPrices } = Actor.getChargingManager().getPricingInfo();
    if (isPayPerEvent && (perEventPrices['apify-default-dataset-item'] ?? 0) > 0) {
        log.warning('Pricing problem: remove the "apify-default-dataset-item" event, this Actor charges its own events.');
    }
}

await Actor.init();
try {
    warnAboutDoubleCharging();
    const input = parseInput(await Actor.getInput<RawInput>());
    const { sponsors, rowCount, file } = await downloadRegister({ onRetry: (message) => log.warning(message) });
    log.info(`Loaded the register: ${rowCount} rows, ${sponsors.length} organisations, updated ${file.updatedAt}.`);
    const message = input.mode === 'check' ? await runCheck(input, sponsors, file) : await runBrowse(input, sponsors, file);
    await Actor.exit(message);
} catch (error) {
    if (!(error instanceof InputError)) log.exception(error as Error, 'The run failed');
    await Actor.fail(error instanceof Error ? error.message : String(error));
}

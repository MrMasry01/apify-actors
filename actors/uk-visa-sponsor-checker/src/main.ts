import { Actor, log } from 'apify';

import { detectCompanyField, InputError, parseInput, readField } from './input.js';
import type { ActorInput, CompanyQuery, RawInput } from './input.js';
import { SponsorMatcher } from './matcher.js';
import { nameKeys, normalise } from './normalise.js';
import { browseRow, checkRow, filterSponsors, passesResultFilter } from './output.js';
import type { CheckRow } from './output.js';
import { downloadRegister } from './register.js';
import type { RegisterFile, Sponsor } from './register.js';

/** These names must match the events defined in the Actor's monetisation settings. */
const COMPANY_CHECKED = 'company-checked';
const SPONSOR_RECORD = 'sponsor-record';
const BATCH_SIZE = 100;
const DATASET_PAGE_SIZE = 1000;

type Item = Record<string, unknown>;

const budgetFor = (eventName: string): number =>
    Actor.getChargingManager().calculateMaxEventChargeCountWithinLimit(eventName);

/** Saves rows first and charges afterwards, so nobody pays for a row that was not delivered. */
async function deliver(rows: Item[], eventName: string, units: number): Promise<void> {
    if (rows.length) await Actor.pushData(rows);
    if (units > 0) await Actor.charge({ eventName, count: units });
}

interface CheckStats {
    companies: number;
    licensed: number;
    possible: number;
    notFound: number;
    rows: number;
    skippedItems: number;
    limitReached: boolean;
}

/**
 * Checks each distinct company once. A company that appears again (200 jobs at one employer)
 * reuses the first answer and is not charged again.
 */
class CompanyChecker {
    readonly stats: CheckStats = {
        companies: 0, licensed: 0, possible: 0, notFound: 0, rows: 0, skippedItems: 0, limitReached: false,
    };
    private readonly answers = new Map<string, CheckRow>();
    private rows: Item[] = [];
    private pendingUnits = 0;

    constructor(
        private readonly matcher: SponsorMatcher,
        private readonly file: RegisterFile,
        private readonly input: ActorInput,
    ) {}

    /** Returns false when the run has to stop: spending limit or maxItems reached. */
    async handle(query: CompanyQuery, item?: Item): Promise<boolean> {
        const { core, legalForm } = nameKeys(query.name);
        const key = [core || query.name, legalForm, normalise(query.town ?? '')].join('|');
        let answer = this.answers.get(key);
        if (answer && !item) return true;
        if (!answer) {
            if (this.stats.companies >= this.input.maxItems) return false;
            if (budgetFor(COMPANY_CHECKED) - this.pendingUnits < 1) {
                this.stats.limitReached = true;
                return false;
            }
            const match = this.matcher.match(query.name, query.town);
            answer = checkRow(query, match, this.file);
            this.answers.set(key, answer);
            this.pendingUnits++;
            this.stats.companies++;
            if (match.status === 'licensed') this.stats.licensed++;
            else if (match.status === 'possible') this.stats.possible++;
            else this.stats.notFound++;
        }
        if (passesResultFilter(answer.status, this.input.resultFilter)) {
            this.rows.push(item ? { ...item, ukSponsor: answer } : answer);
            this.stats.rows++;
        }
        if (this.pendingUnits >= BATCH_SIZE || this.rows.length >= DATASET_PAGE_SIZE) await this.flush();
        return true;
    }

    async flush(): Promise<void> {
        const { rows, pendingUnits } = this;
        this.rows = [];
        this.pendingUnits = 0;
        await deliver(rows, COMPANY_CHECKED, pendingUnits);
    }
}

async function runCheck(input: ActorInput, sponsors: Sponsor[], file: RegisterFile): Promise<string> {
    const checker = new CompanyChecker(new SponsorMatcher(sponsors), file, input);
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
                    checker.stats.skippedItems++;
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
    let saved = 0;
    let limitReached = false;
    while (saved < wanted.length) {
        const batch = wanted.slice(saved, saved + Math.min(BATCH_SIZE, budgetFor(SPONSOR_RECORD)));
        if (!batch.length) {
            limitReached = true;
            break;
        }
        await deliver(batch.map((sponsor) => browseRow(sponsor, file)), SPONSOR_RECORD, batch.length);
        saved += batch.length;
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

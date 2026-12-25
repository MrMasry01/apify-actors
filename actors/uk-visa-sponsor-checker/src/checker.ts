import type { ActorInput, CompanyQuery } from './input.js';
import type { SponsorMatcher } from './matcher.js';
import { nameKeys, normalise } from './normalise.js';
import { checkRow, passesResultFilter } from './output.js';
import type { CheckRow } from './output.js';
import type { RegisterFile } from './register.js';

export type Item = Record<string, unknown>;

const BATCH_SIZE = 100;
const MAX_BUFFERED_ROWS = 1000;

export interface CheckStats {
    companies: number;
    licensed: number;
    possible: number;
    notFound: number;
    rows: number;
    skippedItems: number;
    limitReached: boolean;
}

/** How far a run got. The input is always read in the same order, so the position also tells which names were charged. */
export interface CheckProgress {
    position: number;
    stats: CheckStats;
}

export interface Billing {
    /** How many more companies fit in the spending limit. */
    budget(): number;
    /** Saves the rows, records the progress and charges for the companies. */
    deliver(rows: Item[], units: number, progress: CheckProgress): Promise<void>;
}

/**
 * Charges each company name once per run, whatever its town. A name that appears again
 * (200 jobs at one employer) is free, and so is a name that was charged before a restart.
 */
export class CompanyChecker {
    readonly stats: CheckStats = {
        companies: 0, licensed: 0, possible: 0, notFound: 0, rows: 0, skippedItems: 0, limitReached: false,
    };
    private readonly charged = new Set<string>();
    private readonly listed = new Set<string>();
    private readonly answers = new Map<string, CheckRow>();
    private readonly resumeAt: number;
    private position = 0;
    private rows: Item[] = [];
    private pendingUnits = 0;

    constructor(
        private readonly matcher: SponsorMatcher,
        private readonly file: RegisterFile,
        private readonly input: ActorInput,
        private readonly billing: Billing,
        previous: CheckProgress | null = null,
    ) {
        this.resumeAt = previous?.position ?? 0;
        if (previous) this.stats = { ...previous.stats, limitReached: false };
    }

    /** Returns false when the run has to stop: spending limit or maxItems reached. */
    async handle(query: CompanyQuery, item?: Item): Promise<boolean> {
        const { core, legalForm } = nameKeys(query.name);
        const nameKey = `${core || query.name}|${legalForm}`;
        const answerKey = `${nameKey}|${normalise(query.town ?? '')}`;
        const delivered = this.position < this.resumeAt;
        if (delivered) this.charged.add(nameKey);
        if (delivered || (!item && this.listed.has(answerKey))) {
            if (!item) this.listed.add(answerKey);
            this.position++;
            return true;
        }

        const isNew = !this.charged.has(nameKey);
        if (isNew) {
            if (this.stats.companies >= this.input.maxItems) return false;
            if (this.billing.budget() - this.pendingUnits < 1) {
                this.stats.limitReached = true;
                return false;
            }
        }
        let answer = this.answers.get(answerKey);
        if (!answer) {
            answer = checkRow(query, this.matcher.match(query.name, query.town), this.file);
            this.answers.set(answerKey, answer);
        }
        if (isNew) {
            this.charged.add(nameKey);
            this.pendingUnits++;
            this.stats.companies++;
            if (answer.status === 'licensed') this.stats.licensed++;
            else if (answer.status === 'possible') this.stats.possible++;
            else this.stats.notFound++;
        }
        if (!item) this.listed.add(answerKey);
        if (passesResultFilter(answer.status, this.input.resultFilter)) {
            this.rows.push(item ? { ...item, ukSponsor: answer } : answer);
            this.stats.rows++;
        }
        this.position++;
        if (this.pendingUnits >= BATCH_SIZE || this.rows.length >= MAX_BUFFERED_ROWS) await this.flush();
        return true;
    }

    /** Counts a dataset item without a company name. */
    skip(): void {
        if (this.position >= this.resumeAt) this.stats.skippedItems++;
        this.position++;
    }

    async flush(): Promise<void> {
        const { rows, pendingUnits } = this;
        this.rows = [];
        this.pendingUnits = 0;
        // A restarted run can hold fewer items than before only if its input shrank; never move the position back.
        const position = Math.max(this.position, this.resumeAt);
        await this.billing.deliver(rows, pendingUnits, { position, stats: { ...this.stats } });
    }
}

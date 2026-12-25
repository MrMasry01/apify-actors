import type { NoticeRow } from './types.js';

export const BATCH_SIZE = 50;

/** Everything the delivery needs from Apify, so that it can be tested without it. */
export interface Ledger {
    /** Notice ids already in the results of this run. Only read after a restart. */
    savedIds(): Promise<string[]>;
    save(rows: NoticeRow[]): Promise<void>;
    /** Number of notices this run has charged, or was about to charge, as written before the last charge. */
    recordedCharges(): Promise<number>;
    recordCharges(total: number): Promise<void>;
    /** How many more notices fit in the spending limit. */
    budget(): number;
    /** Returns true when the spending limit is reached. */
    charge(count: number): Promise<boolean>;
}

export interface DeliveryResult { savedBefore: number; savedNow: number; charged: number; limitReached: boolean }

/**
 * Saves a batch, writes down the new total, then charges for it. After a restart the saved rows are
 * compared with that total: a row that is saved but not yet written down is charged once and not saved
 * again. If the run dies between writing the total and charging, that batch stays free.
 */
export async function deliver(rows: NoticeRow[], maxItems: number, ledger: Ledger, restarted: boolean): Promise<DeliveryResult> {
    const saved = new Set(restarted ? await ledger.savedIds() : []);
    const savedBefore = saved.size;
    let recorded = restarted ? await ledger.recordedCharges() : 0;
    let limitReached = false;
    const settle = async (): Promise<void> => {
        const due = saved.size - recorded;
        if (due <= 0) return;
        recorded = saved.size;
        await ledger.recordCharges(recorded);
        limitReached = await ledger.charge(due);
    };
    await settle();
    const waiting = rows.filter((row) => !saved.has(row.noticeId));
    while (waiting.length && saved.size < maxItems && !limitReached) {
        const batch = waiting.splice(0, Math.min(BATCH_SIZE, maxItems - saved.size, ledger.budget()));
        if (!batch.length) {
            limitReached = true;
            break;
        }
        await ledger.save(batch);
        for (const row of batch) saved.add(row.noticeId);
        await settle();
    }
    return { savedBefore, savedNow: saved.size - savedBefore, charged: recorded, limitReached: limitReached && waiting.length > 0 && saved.size < maxItems };
}

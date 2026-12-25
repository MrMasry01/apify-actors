import { describe, expect, it } from 'vitest';

import { deliver } from '../src/delivery.js';
import type { Ledger } from '../src/delivery.js';
import type { NoticeRow } from '../src/types.js';

const rows = Array.from({ length: 130 }, (_, index) => ({ noticeId: String(index) }) as NoticeRow);

/** Storage and billing that survive a crash. `crashAt` makes the n-th call of any kind throw before or after it takes effect. */
function platform(limit = Infinity) {
    const store = { saved: [] as string[], recorded: 0, charged: 0 };
    const ledger = (crashAt = Infinity, after = false): Ledger => {
        let calls = 0;
        const step = <T>(effect: () => T): T => {
            const crash = ++calls === crashAt;
            if (crash && !after) throw new Error('crash');
            const result = effect();
            if (crash) throw new Error('crash');
            return result;
        };
        return {
            savedIds: async () => [...store.saved],
            recordedCharges: async () => Math.max(store.recorded, store.charged),
            save: async (batch) => step(() => { store.saved.push(...batch.map((row) => row.noticeId)); }),
            recordCharges: async (total) => step(() => { store.recorded = total; }),
            budget: () => limit - store.charged,
            charge: async (count) => step(() => { store.charged += Math.min(count, limit - store.charged); return store.charged >= limit; }),
        };
    };
    return { store, ledger };
}

describe('delivery', () => {
    it('saves and charges every row once', async () => {
        const { store, ledger } = platform();
        expect(await deliver(rows, 1000, ledger(), false)).toEqual({ savedBefore: 0, savedNow: 130, charged: 130, limitReached: false });
        expect(store.charged).toBe(130);
    });
    it('stops at maxItems and at the spending limit', async () => {
        const capped = platform();
        expect((await deliver(rows, 60, capped.ledger(), false)).savedNow).toBe(60);
        const limited = platform(70);
        expect(await deliver(rows, 1000, limited.ledger(), false)).toMatchObject({ savedNow: 70, charged: 70, limitReached: true });
        expect(limited.store.charged).toBe(70);
        const none = platform(0);
        expect(await deliver(rows, 1000, none.ledger(), false)).toMatchObject({ savedNow: 0, limitReached: true });
    });
    it('charges nothing for no rows', async () => {
        const { store, ledger } = platform();
        await deliver([], 10, ledger(), false);
        expect(store).toEqual({ saved: [], recorded: 0, charged: 0 });
    });
    // 3 batches of save, record, charge: crash before and after each of the 9 steps.
    it.each(Array.from({ length: 18 }, (_, index) => [Math.floor(index / 2) + 1, index % 2 === 1] as const))('recovers from a crash at step %i (after it took effect: %s)', async (crashAt, after) => {
        const { store, ledger } = platform();
        await expect(deliver(rows, 1000, ledger(crashAt, after), false)).rejects.toThrow('crash');
        await deliver(rows, 1000, ledger(), true);
        expect(store.saved).toHaveLength(130);
        expect(new Set(store.saved).size).toBe(130);
        // Dying between the written total and the charge leaves that one batch free. Nothing is ever charged twice.
        const free = (crashAt % 3 === 2 && after) || (crashAt % 3 === 0 && !after);
        expect(store.charged).toBe(free ? 130 - [50, 50, 30][Math.ceil(crashAt / 3) - 1]! : 130);
    });
    it('respects maxItems across a restart', async () => {
        const { store, ledger } = platform();
        await expect(deliver(rows, 60, ledger(4, true), false)).rejects.toThrow('crash');
        await deliver(rows, 60, ledger(), true);
        expect(store).toMatchObject({ recorded: 60, charged: 60 });
        expect(store.saved).toHaveLength(60);
    });
});

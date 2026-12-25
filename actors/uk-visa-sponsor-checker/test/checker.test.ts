import { describe, expect, it } from 'vitest';

import { CompanyChecker } from '../src/checker.js';
import type { CheckProgress, Item } from '../src/checker.js';
import { parseInput } from '../src/input.js';
import type { RawInput } from '../src/input.js';
import { SponsorMatcher } from '../src/matcher.js';
import type { Sponsor } from '../src/register.js';

const sponsor = (organisationName: string, townCity: string): Sponsor => ({
    organisationName, tradingName: null, townCity, county: '', personalNameWithheld: false,
    licences: [{ route: 'Skilled Worker', workerType: 'Worker', rating: 'A' }],
});
const matcher = new SponsorMatcher([
    sponsor('Tesco Stores Ltd', 'Welwyn Garden City'), sponsor('Lighthouse Ltd', 'Leeds'), sponsor('Lighthouse Ltd', 'Bristol'),
]);

/** Stands in for the platform: storage, charges and progress survive when a checker is thrown away. */
class Platform {
    rows: Item[] = [];
    charges = 0;
    progress: CheckProgress | null = null;
    constructor(readonly limit = Infinity) {}

    start(raw: RawInput = {}): CompanyChecker {
        const billing = {
            budget: () => this.limit - this.charges,
            deliver: async (rows: Item[], units: number, progress: CheckProgress) => {
                this.rows.push(...rows);
                this.progress = structuredClone(progress);
                this.charges += units;
            },
        };
        const input = parseInput({ companies: ['x'], ...raw });
        return new CompanyChecker(matcher, { url: '', updatedAt: '' }, input, billing, this.progress);
    }
}
const names = (count: number) => Array.from({ length: count }, (_, i) => `Invented ${i} Widgets Ltd`);

describe('charging', () => {
    it('charges one company once, whatever the town, and returns every item', async () => {
        const platform = new Platform();
        const checker = platform.start();
        for (const town of ['Leeds', 'Bath', 'Hull', 'York', null]) await checker.handle({ name: 'Tesco Stores Ltd', town }, { town });
        await checker.handle({ name: 'TESCO STORES LIMITED', town: 'Ely' }, { town: 'Ely' });
        await checker.flush();
        expect(platform.rows).toHaveLength(6);
        expect(platform.charges).toBe(1);
        expect(checker.stats).toMatchObject({ companies: 1, licensed: 1 });
    });
    it('still uses each town to settle ties', async () => {
        const platform = new Platform();
        const checker = platform.start();
        for (const town of ['Leeds', 'Bristol', 'Leeds']) await checker.handle({ name: 'Lighthouse Ltd', town });
        await checker.flush();
        expect(platform.rows.map((row) => row.townCity)).toEqual(['Leeds', 'Bristol']);
        expect(platform.charges).toBe(1);
    });
    it('counts a name with and without its legal form as two names', async () => {
        const platform = new Platform();
        const checker = platform.start();
        await checker.handle({ name: 'Tesco Stores', town: null });
        await checker.handle({ name: 'Tesco Stores Ltd', town: null });
        await checker.flush();
        expect(platform.charges).toBe(2);
    });
    it('stops at the spending limit and at maxItems, but keeps serving names already paid for', async () => {
        const platform = new Platform(2);
        const checker = platform.start();
        const results = [];
        for (const name of ['A1 Foo Ltd', 'B2 Foo Ltd', 'A1 Foo Ltd', 'C3 Foo Ltd']) results.push(await checker.handle({ name, town: null }, {}));
        await checker.flush();
        expect(results).toEqual([true, true, true, false]);
        expect(platform).toMatchObject({ charges: 2, rows: { length: 3 } });
        expect(checker.stats.limitReached).toBe(true);

        const capped = new Platform().start({ maxItems: 1 });
        expect(await capped.handle({ name: 'A1 Foo Ltd', town: null })).toBe(true);
        expect(await capped.handle({ name: 'B2 Foo Ltd', town: null })).toBe(false);
    });
});

describe('restart', () => {
    const readAll = async (checker: CompanyChecker, list: string[], stopAfter = Infinity) => {
        for (const [index, name] of list.entries()) {
            if (index >= stopAfter) return; // the container dies here, without a flush
            if (name) await checker.handle({ name, town: null }, { index });
            else checker.skip();
        }
        await checker.flush();
    };

    it('does not charge or save again after a migration in the middle of the run', async () => {
        // 250 companies, each on two items, plus blank items.
        const list = [...names(250), '', ...names(250), ''];
        const platform = new Platform();
        await readAll(platform.start(), list, 230);
        expect(platform.charges).toBe(200);

        const second = platform.start();
        await readAll(second, list);
        expect(platform.charges).toBe(250);
        expect(platform.rows.map((row) => row.index)).toEqual(list.flatMap((name, index) => (name ? [index] : [])));
        expect(second.stats).toMatchObject({ companies: 250, notFound: 250, rows: 500, skippedItems: 2 });
    });
    it('does nothing when a finished run is resurrected', async () => {
        const platform = new Platform();
        await readAll(platform.start(), names(30));
        await readAll(platform.start(), names(30));
        expect(platform).toMatchObject({ charges: 30, rows: { length: 30 } });
    });
    it('does not repeat a listed company', async () => {
        const platform = new Platform();
        for (const count of [1, 3]) {
            const checker = platform.start();
            for (const name of ['Tesco Stores Ltd', 'Tesco Stores Ltd', 'Acme Foo Ltd'].slice(0, count)) await checker.handle({ name, town: null });
            await checker.flush();
        }
        expect(platform).toMatchObject({ charges: 2, rows: { length: 2 } });
    });
});

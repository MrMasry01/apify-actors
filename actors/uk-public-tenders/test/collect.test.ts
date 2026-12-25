import { readFileSync } from 'node:fs';

import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import { Collector } from '../src/collect.js';
import { parseInput } from '../src/input.js';
import { normalise } from '../src/normalise.js';
import type { Release, SourceId } from '../src/types.js';
import { cfAward, ftsAward, NOW, tender } from './fixtures.js';

function collect(raw: Record<string, unknown>, ...releases: [Release, SourceId][]) {
    const collector = new Collector(parseInput(raw, NOW), NOW);
    for (const [release, source] of releases) collector.add(release, source);
    return { rows: collector.finish(), stats: collector.stats };
}

describe('normalise', () => {
    it('never outputs the contact person', () => {
        const { row } = normalise(ftsAward(), 'findATender', NOW)!;
        expect(JSON.stringify(row)).not.toMatch(/Jane|Smith|960001|@/);
        expect(row).toMatchObject({
            noticeType: 'award', noticeTypeDetail: 'Contract details notice', status: 'awarded', value: 1000, valueBasis: 'awarded', valueIncludesVat: false,
            regions: ['East of England'], regionSource: 'buyer', awardDate: '2026-08-03', supplierNames: ['Mailing Example Ltd'], supplierCompanyNumbers: ['01234567'],
            url: 'https://www.find-tender.service.gov.uk/Notice/000100-2026',
        });
    });
    it('links Contracts Finder notices without the version number and keeps UK dates', () => {
        const { row } = normalise(cfAward(), 'contractsFinder', NOW)!;
        expect(row.url).toBe('https://www.contractsfinder.service.gov.uk/Notice/d0be86cf-989d-4af9-8898-2e3c266e9bf5');
        expect(row).toMatchObject({ awardDate: '2026-08-03', contractStart: '2026-09-01', contractEnd: '2032-08-31' });
    });
    it('counts withheld people', () => {
        const { row } = normalise(ftsAward({ awards: [{ id: '1', suppliers: [{ id: 'P', name: 'Jane Smith' }, { id: 'S', name: 'Mailing Example Ltd' }] }] }), 'findATender', NOW)!;
        expect(row).toMatchObject({ supplierNames: ['Mailing Example Ltd'], suppliersListed: 2, suppliersWithheld: 1 });
    });
    it('adds lots, but counts a shared framework total once', () => {
        const award = (id: string, lot: string, amount: number) => ({ id, relatedLots: [lot], value: { amount, currency: 'GBP' } });
        const value = (awards: Release['awards']) => normalise(ftsAward({ awards }), 'findATender', NOW)!.row.value;
        expect(value([award('1', '1', 100), award('2', '2', 50)])).toBe(150);
        expect(value([award('1', '1', 100), award('2', '1', 100)])).toBe(100);
        expect(value([award('1', '1', 1)])).toBe(1000); // placeholder ignored, falls back to the contract
    });
    it('works out the status of a tender', () => {
        const status = (extra: Partial<Release>) => normalise(tender(extra), 'findATender', NOW)!.row.status;
        expect(status({})).toBe('open');
        expect(status({ tender: { title: 'x', status: 'active', tenderPeriod: { endDate: '2026-12-01T00:00:00Z' } } })).toBe('closed');
        expect(status({ tender: { title: 'x', status: 'active' } })).toBe('no_deadline_given');
        expect(status({ tag: ['tenderCancellation'] })).toBe('cancelled');
    });
    it('survives a release with almost nothing in it', () => {
        expect(normalise({}, 'findATender', NOW)).toBeNull();
        expect(normalise({ id: '1', date: '2026-01-01T00:00:00Z', tender: { title: 'x' } }, 'findATender', NOW)!.row.buyerName).toBeNull();
    });
});

describe('collector', () => {
    it('merges a notice that is on both services and fills the gaps', () => {
        const { rows, stats } = collect({ noticeTypes: ['award'] }, [ftsAward(), 'findATender'], [cfAward(), 'contractsFinder']);
        expect(rows).toHaveLength(1);
        expect(stats).toMatchObject({ onBothServices: 1, matched: 1 });
        expect(rows[0]).toMatchObject({ source: 'Find a Tender', contractEnd: '2032-08-31', regionSource: 'delivery', smeSuitable: true, alsoPublishedAt: ['https://www.contractsfinder.service.gov.uk/Notice/d0be86cf-989d-4af9-8898-2e3c266e9bf5'] });
    });
    it('does not merge when the pair is not clear or the supplier differs', () => {
        const second = ftsAward({ ocid: 'other', id: '000101-2026' });
        expect(collect({ noticeTypes: ['award'] }, [ftsAward(), 'findATender'], [second, 'findATender'], [cfAward(), 'contractsFinder']).rows).toHaveLength(3);
        const other = cfAward({ awards: [{ id: 'x', suppliers: [{ name: 'Different Example Ltd' }] }] });
        expect(collect({ noticeTypes: ['award'] }, [ftsAward(), 'findATender'], [other, 'contractsFinder']).rows).toHaveLength(2);
    });
    it('keeps only the newest version, also when the newest no longer matches', () => {
        const newer = tender({ id: '000201-2026', tag: ['tenderUpdate'], date: '2026-12-21T10:00:00Z' });
        expect(collect({}, [newer, 'findATender'], [tender(), 'findATender']).rows.map((row) => row.noticeId)).toEqual(['000201-2026']);
        const changed = { ...newer, tender: { ...newer.tender!, title: 'Something else', description: '' } };
        expect(collect({ keywords: ['cleaning'] }, [changed, 'findATender'], [tender(), 'findATender']).rows).toEqual([]);
    });
    it('keeps separate awards of one process', () => {
        const second = ftsAward({ id: '000102-2026', awards: [{ id: '2', suppliers: [{ name: 'Mailing Example Ltd' }] }], contracts: [{ id: '2', awardID: '2' }] });
        expect(collect({ noticeTypes: ['award'] }, [ftsAward(), 'findATender'], [second, 'findATender']).rows).toHaveLength(2);
    });
    it('returns one row when an award is announced as transparency, award and contract details notice', () => {
        const step = (id: string, noticeType: string) => ftsAward({ id, contracts: [], awards: [{ id: '1', documents: [{ noticeType, url: `https://www.find-tender.service.gov.uk/Notice/${id}` }] }] });
        const { rows, stats } = collect({ noticeTypes: ['award'] }, [ftsAward({ id: '000109-2026' }), 'findATender'], [step('000108-2026', 'UK6'), 'findATender'], [step('000107-2026', 'UK5'), 'findATender']);
        expect(rows.map((row) => row.noticeId)).toEqual(['000109-2026']);
        expect(stats.olderVersions).toBe(2);
        expect(collect({ noticeTypes: ['award'] }, [step('000107-2026', 'UK5'), 'findATender']).rows[0]!.status).toBe('award_intended');
    });
    it('keeps every contract change, because each one is an event of its own', () => {
        const change = (id: string) => ftsAward({ id, tag: ['contractAmendment'], awards: [{ id: '1' }] });
        expect(collect({ noticeTypes: ['other'] }, [change('000103-2026'), 'findATender'], [change('000104-2026'), 'findATender']).rows).toHaveLength(2);
    });
    it.each([
        [{ keywords: ['cleaning'] }, 1], [{ keywords: ['vans'] }, 0], [{ excludeKeywords: ['wards'] }, 0], [{ cpvCodes: ['90900000'] }, 1], [{ cpvCodes: ['72'] }, 0],
        [{ buyers: ['nhs'] }, 1], [{ buyers: ['council'] }, 0], [{ regions: ['Yorkshire and the Humber'] }, 1], [{ regions: ['London'] }, 0], [{ openOnly: true }, 1],
        [{ minValue: 50000 }, 1], [{ minValue: 50001 }, 0], [{ maxValue: 49999 }, 0], [{ noticeTypes: ['award'] }, 0], [{ noticeTypes: [] }, 1], [{ contractEndsFrom: '2027-01-01' }, 0],
    ])('filters with %j', (raw, count) => {
        expect(collect(raw, [tender(), 'findATender']).rows).toHaveLength(count);
    });
    it('finds contracts by end date, after the merge', () => {
        const pair: [Release, SourceId][] = [[ftsAward(), 'findATender'], [cfAward(), 'contractsFinder']];
        expect(collect({ noticeTypes: ['award'], contractEndsFrom: '2032-01-01', contractEndsTo: '2032-12-31' }, ...pair).rows).toHaveLength(1);
        expect(collect({ noticeTypes: ['award'], contractEndsTo: '2031-12-31' }, ...pair).rows).toHaveLength(0);
    });
    it('reports notices without a value or in another currency', () => {
        const euros = tender({ tender: { ...tender().tender!, value: { amount: 60000, currency: 'EUR' } } });
        expect(collect({ minValue: 1 }, [euros, 'findATender']).stats).toMatchObject({ matched: 0, noUsableValue: 1 });
        expect(collect({ minValue: 1, includeUnknownValue: true }, [euros, 'findATender']).rows).toHaveLength(1);
    });
    it('writes rows that fit the dataset schema', () => {
        const schema = JSON.parse(readFileSync(new URL('../.actor/dataset_schema.json', import.meta.url), 'utf8'));
        const validate = new Ajv({ strict: false }).compile(schema.fields);
        const { rows } = collect({ noticeTypes: [] }, [ftsAward(), 'findATender'], [tender(), 'findATender']);
        for (const row of rows) {
            expect(validate(row)).toBe(true);
            expect(Object.keys(row).sort()).toEqual(Object.keys(schema.fields.properties).sort());
        }
    });
});

import { describe, expect, it } from 'vitest';

import { detectCompanyField, parseCompanyLine, parseInput, readField } from '../src/input.js';
import { filterSponsors, passesResultFilter } from '../src/output.js';
import type { Sponsor } from '../src/register.js';

describe('parseInput', () => {
    it('applies defaults and drops blank lines', () => {
        const input = parseInput({ companies: [' Acme  Ltd | Leeds ', '', '---'] });
        expect(input.companies).toEqual([{ name: 'Acme Ltd', town: 'Leeds' }]);
        expect(input).toMatchObject({ mode: 'check', resultFilter: 'all', maxItems: 1000 });
    });
    it.each([
        [null, /Nothing to check/],
        [{ companies: ['---'] }, /Nothing to check/],
        [{ mode: 'x' }, /"mode"/],
        [{ companies: 'Acme' }, /"companies" must be a list/],
        [{ companies: ['A'], maxItems: 0 }, /"maxItems"/],
        [{ companies: ['A'], resultFilter: 'none' }, /"resultFilter"/],
    ])('rejects %j', (raw, message) => expect(() => parseInput(raw)).toThrow(message));
    it('lets browse mode run without companies', () => expect(parseInput({ mode: 'browse' }).mode).toBe('browse'));
    it('ignores lines without letters or digits', () => expect(parseCompanyLine(' | London')).toBeNull());
});

describe('dataset fields', () => {
    it('reads plain, nested, slash and object fields', () => {
        expect(readField({ company: { name: 'Acme' } }, 'company.name')).toBe('Acme');
        expect(readField({ company: { name: 'Acme' } }, 'company')).toBe('Acme');
        expect(readField({ 'company/name': 'Acme' }, 'company/name')).toBe('Acme');
        expect(readField({ company: 5 }, 'company')).toBeNull();
        expect(readField({}, 'constructor')).toBeNull();
    });
    it('detects the fullest known field', () => {
        expect(detectCompanyField([{ company: '', employer: 'A' }, { company: 'B', employer: 'C' }])).toBe('employer');
        expect(detectCompanyField([{ foo: 'A' }])).toBeNull();
    });
});

describe('filterSponsors', () => {
    const base = { tradingName: null, personalNameWithheld: false };
    const sponsors: Sponsor[] = [
        { ...base, organisationName: 'Kent Care Ltd', townCity: 'Maidstone', county: 'Kent', licences: [{ route: 'Skilled Worker', workerType: 'Worker', rating: 'B' }, { route: 'Charity Worker', workerType: 'Temporary Worker', rating: 'A' }] },
        { ...base, organisationName: 'Kentish Tech Ltd', townCity: 'London', county: '', licences: [{ route: 'Skilled Worker', workerType: 'Worker', rating: 'A (Premium)' }] },
    ];
    const none = { nameContains: [], towns: [], routes: [], ratings: [] };
    const names = (filters: Partial<typeof none>) => filterSponsors(sponsors, { ...none, ...filters }).map((s) => s.organisationName);
    it('matches whole words and combines filters', () => {
        expect(names({ nameContains: ['kent'] })).toEqual(['Kent Care Ltd']);
        expect(names({ towns: ['kent', 'london'] })).toHaveLength(2);
        expect(names({ routes: ['Skilled Worker'], ratings: ['A'] })).toEqual(['Kentish Tech Ltd']);
        expect(names({})).toHaveLength(2);
    });
    it('applies the result filter', () => {
        expect(passesResultFilter('possible', 'licensed')).toBe(false);
        expect(passesResultFilter('possible', 'licensed_or_possible')).toBe(true);
        expect(passesResultFilter('not_found', 'all')).toBe(true);
    });
});

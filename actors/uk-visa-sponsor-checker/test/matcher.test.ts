import { describe, expect, it } from 'vitest';

import { similarity, SponsorMatcher } from '../src/matcher.js';
import type { Sponsor } from '../src/register.js';

const sponsor = (organisationName: string, townCity = 'London', tradingName: string | null = null): Sponsor => ({
    organisationName, tradingName, townCity, county: '', personalNameWithheld: false,
    licences: [{ route: 'Skilled Worker', workerType: 'Worker', rating: 'A' }],
});

const matcher = new SponsorMatcher([
    sponsor('Google (UK) Limited'),
    sponsor('Monzo Bank Ltd'),
    sponsor('Roofoods Ltd', 'London', 'Deliveroo'),
    sponsor('PricewaterhouseCoopers LLP'),
    sponsor('Franchisee One Ltd', 'Hull', 'Shell'),
    sponsor('Shell International Ltd'),
    sponsor('Lighthouse Ltd', 'Leeds'),
    sponsor('Lighthouse Limited', 'Bristol'),
    sponsor('Brightwater Holdings Ltd'),
    sponsor('Accenture (UK) Limited'),
    sponsor('Unit 12 Bakery Ltd'),
    sponsor('WISE', 'High Wycombe'),
    sponsor('Turner & Townsend Ltd'),
    ...Array.from({ length: 20 }, (_, i) => sponsor(`Premier ${String.fromCharCode(65 + i)}works Ltd`)),
]);

describe('SponsorMatcher', () => {
    it.each([
        ['Monzo Bank Limited', 'licensed', 'exact_name', 'Monzo Bank Ltd'],
        ['MONZO BANK', 'licensed', 'exact_name', 'Monzo Bank Ltd'],
        ['Roofoods Ltd t/a Deliveroo', 'licensed', 'exact_name', 'Roofoods Ltd'],
        ['Deliveroo', 'possible', 'trading_name', 'Roofoods Ltd'],
        ['PwC', 'licensed', 'abbreviation', 'PricewaterhouseCoopers LLP'],
        ['Shell', 'possible', 'related_name', 'Shell International Ltd'],
        ['Google', 'possible', 'name_variant', 'Google (UK) Limited'],
        ['Google Ltd', 'licensed', 'name_variant', 'Google (UK) Limited'],
        ['Wise', 'possible', 'exact_name', 'WISE'],
        ['Wise UK', 'possible', 'name_variant', 'WISE'],
        ['Wise Ltd', 'possible', 'exact_name', 'WISE'],
        ['Unknown Foo Ltd t/a Wise', 'possible', 'exact_name', 'WISE'],
        ['Lighthouse', 'possible', 'exact_name', 'Lighthouse Limited'],
        ['Lighthouse Ltd', 'licensed', 'exact_name', 'Lighthouse Limited'],
        ['Monzo Bank LLP', 'possible', 'exact_name', 'Monzo Bank Ltd'],
        ['Brightwater', 'possible', 'related_name', 'Brightwater Holdings Ltd'],
        ['Monzo', 'possible', 'starts_with', 'Monzo Bank Ltd'],
        ['Turner and Townsend Project Management Limited', 'possible', 'shorter_name', 'Turner & Townsend Ltd'],
        ['Accentrue', 'possible', 'similar_spelling', 'Accenture (UK) Limited'],
    ])('%s -> %s (%s)', (name, status, matchType, organisationName) => {
        const result = matcher.match(name);
        expect(result).toMatchObject({ status, matchType });
        expect(result.sponsor?.organisationName).toBe(organisationName);
    });

    it.each(['Premier', 'Unit 13 Bakery Ltd', 'Goggle Box Rentals', 'Ltd', '???', 'A'])('%s -> not_found', (name) => {
        expect(matcher.match(name)).toMatchObject({ status: 'not_found', sponsor: null, confidence: 0 });
    });

    it('uses the town to settle ties and lists the other entry', () => {
        const result = matcher.match('Lighthouse', 'Bristol');
        expect(result.sponsor?.townCity).toBe('Bristol');
        expect(result.alternativeCount).toBe(1);
        expect(result.alternatives[0]?.townCity).toBe('Leeds');
        expect(matcher.match('Lighthouse', 'Leeds, West Yorkshire').sponsor?.townCity).toBe('Leeds');
    });
});

describe('confidence', () => {
    it('is highest when the legal form agrees and drops when it clashes', () => {
        expect(matcher.match('Monzo Bank Ltd').confidence).toBe(100);
        expect(matcher.match('Monzo Bank').confidence).toBe(95);
        expect(matcher.match('Monzo Bank LLP').confidence).toBe(80);
    });
    it('never calls a shared trading name licensed', () => {
        expect(matcher.match('Shell').alternatives.map((s) => s.organisationName)).toContain('Franchisee One Ltd');
    });
});

describe('similarity', () => {
    it('counts an adjacent swap as one edit', () => {
        expect(similarity('abcd', 'abdc')).toBe(0.75);
        expect(similarity('', '')).toBe(1);
    });
});

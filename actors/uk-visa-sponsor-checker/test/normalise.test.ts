import { describe, expect, it } from 'vitest';

import { isDanglingSoleTrader, looksLikeIndividual, nameKeys, normalise, splitTradingName } from '../src/normalise.js';

describe('normalise', () => {
    it.each([
        ['  Café  Nöir & Sons ', 'cafe noir and sons'],
        ["Sainsbury\u2019s", 'sainsburys'],
        ['B.P. p.l.c.', 'bp plc'],
        ['Google (United Kingdom)', 'google uk'],
        ['Barts Health National Health Service Trust', 'barts health nhs trust'],
        ['!!!', ''],
    ])('%s -> %s', (raw, expected) => expect(normalise(raw)).toBe(expected));
});

describe('nameKeys', () => {
    it('strips legal forms, even repeated ones', () => {
        expect(nameKeys('CAKE GLORY LTD LTD')).toMatchObject({ core: 'cake glory', legalForm: 'ltd' });
        expect(nameKeys('Acme Public Limited Company')).toMatchObject({ core: 'acme', legalForm: 'plc' });
        expect(nameKeys('Deloitte LLP')).toMatchObject({ core: 'deloitte', legalForm: 'llp' });
    });
    it('keeps a name that is only a legal form or a filler word', () => {
        expect(nameKeys('Limited').core).toBe('limited');
        expect(nameKeys('The Group').loose).toBe('group');
    });
    it('separates safe and loose words', () => {
        expect(nameKeys('The Acme Group (UK) Ltd')).toMatchObject({ core: 'the acme group uk', brand: 'acme group', loose: 'acme' });
    });
});

describe('splitTradingName', () => {
    it.each([
        ['Roofoods Ltd t/a Deliveroo', 'Roofoods Ltd', 'Deliveroo'],
        ['HH KITCHENS LTD Trading as Caprinos Pizza', 'HH KITCHENS LTD', 'Caprinos Pizza'],
        ['PINAL DAYA, T/A LONDIS', 'PINAL DAYA', 'LONDIS'],
        ['Acme Ltd (T/A Bravo)', 'Acme Ltd', 'Bravo'],
        ['Acme Ltd', 'Acme Ltd', null],
        ['Nirmalan T/A', 'Nirmalan', null],
        ['Jane Example T/A', 'Jane Example', null],
        ['Acme Ltd trading as', 'Acme Ltd', null],
        ['Tata Steel UK Ltd', 'Tata Steel UK Ltd', null],
    ])('%s', (raw, legal, trading) => expect(splitTradingName(raw)).toEqual({ legal, trading }));
});

describe('looksLikeIndividual', () => {
    it.each([
        ['Mrs Jane Example', false, true],
        ['Dr Martens Airwair Limited', false, false],
        ['Jane Example', true, true],
        ['Jane Example', false, false],
        ['Example Partnership', true, false],
        ['Roofoods Ltd', true, false],
    ])('%s (trading name: %s) -> %s', (name, hasTrading, expected) =>
        expect(looksLikeIndividual(name, hasTrading)).toBe(expected));
});

describe('isDanglingSoleTrader', () => {
    it.each([
        ['Jane Example T/A', true],
        ['Nirmalan T/A', true],
        ['JANE EXAMPLE, T/A', true],
        ['Jane Example trading as', true],
        ['Acme Ltd T/A', false],
        ['Example Care Services T/A', false],
        ['Jane Example T/A Corner Shop', false],
        ['Jane Example', false],
        ['Tata Steel UK Ltd', false],
        ['Unit 4 T/A', false],
    ])('%s -> %s', (raw, expected) => expect(isDanglingSoleTrader(raw)).toBe(expected));
});

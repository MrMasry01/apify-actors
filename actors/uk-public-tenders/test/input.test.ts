import { describe, expect, it } from 'vitest';

import { cpvPrefix, InputError, keywordPattern, parseInput, ukLocal } from '../src/input.js';
import { NOW } from './fixtures.js';

const parse = (raw: Record<string, unknown>) => parseInput(raw, NOW);

describe('input', () => {
    it('has safe defaults', () => {
        expect(parse({})).toMatchObject({ noticeTypes: ['tender'], maxItems: 100, sources: ['findATender', 'contractsFinder'], window: { from: '2026-12-18T06:00:00', to: '2026-12-25T06:00:00' } });
        expect(parseInput(null, NOW).maxItems).toBe(100);
    });
    it('uses UK local time in summer', () => {
        expect(ukLocal(new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02T00:30:00');
        expect(ukLocal(new Date('2026-12-25T00:00:00Z'))).toBe('2026-12-25T00:00:00');
    });
    it('covers whole days up to yesterday', () => {
        expect(parse({ wholeDaysOnly: true, publishedWithinDays: 1 }).window).toEqual({ from: '2026-12-24T00:00:00', to: '2026-12-24T23:59:59' });
    });
    it('includes the last day of a range and stops at the start of the run', () => {
        expect(parse({ publishedFrom: '2026-12-01', publishedTo: '2026-12-02' }).window).toEqual({ from: '2026-12-01T00:00:00', to: '2026-12-02T23:59:59' });
        expect(parse({ publishedFrom: '2026-12-01', publishedTo: '2030-01-01' }).window.to).toBe('2026-12-25T06:00:00');
    });
    it.each([
        [{ publishedFrom: '2026-02-30' }, /real date/], [{ publishedFrom: '01/12/2026' }, /YYYY-MM-DD/], [{ publishedFrom: '2027-01-01' }, /future/],
        [{ publishedFrom: '2026-12-02', publishedTo: '2026-12-01' }, /before/], [{ publishedTo: '2026-12-01' }, /publishedFrom/], [{ publishedFrom: '2025-01-01' }, /92 days/],
        [{ cpvCodes: ['IT'] }, /CPV/], [{ minValue: 5, maxValue: 1 }, /higher/], [{ maxItems: 0 }, /maxItems/], [{ regions: ['Narnia'] }, /Narnia/],
        [{ keywords: 'van' }, /list/], [{ keywords: ['*'] }, /usable/], [{ openOnly: true, noticeTypes: ['award'] }, /openOnly/], [{ contractEndsFrom: '2028-01-01', contractEndsTo: '2027-01-01' }, /contractEndsTo/],
    ])('rejects %j', (raw, message) => {
        expect(() => parse(raw)).toThrow(InputError);
        expect(() => parse(raw)).toThrow(message);
    });
    it('reads CPV codes as branches', () => {
        expect(['72000000', '72000000-5', '722', '45', '80000000', '90910000'].map(cpvPrefix)).toEqual(['72', '72', '722', '45', '80', '9091']);
    });
    it('matches whole words, phrases and word beginnings', () => {
        expect(keywordPattern(['van'])!.test('Vanity unit')).toBe(false);
        expect(keywordPattern(['van'])!.test('A VAN, new')).toBe(true);
        expect(keywordPattern(['clean*'])!.test('Cleaning')).toBe(true);
        expect(keywordPattern(['grounds maintenance'])!.test('grounds\nmaintenance')).toBe(true);
        expect(keywordPattern(['C++ (senior)'])!.test('use C++ (senior)')).toBe(true);
        expect(keywordPattern([])).toBeNull();
    });
});

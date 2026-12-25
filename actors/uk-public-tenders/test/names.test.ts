import { describe, expect, it } from 'vitest';

import { supplierName } from '../src/names.js';

const name = (raw: string): string | null => supplierName(raw).name;

describe('supplier names', () => {
    it.each(['Mailing Example Ltd', 'Example Taxis', 'EXAMPLE PRIVATE HIRE', 'Example Labs', 'Smith & Jones LLP', 'Example S.p.A.', 'Children in Example CIO', 'Example Pty Limted', 'University of Example'])('keeps %s', (raw) => {
        expect(name(raw)).toBe(raw);
    });
    it.each(['Jane Smith', 'JANE SMITH', 'jane smith', 'Dr Jane Smith', 'Mrs J Smith Taxis', 'J S Smith & Son', 'Smith', 'Judy Church', 'jane@example.com', 'Jane Smith t/a Jane Smith'])('withholds %s', (raw) => {
        expect(name(raw)).toBeNull();
    });
    it('shows only the trading name of a sole trader', () => {
        expect(name('Jane Smith T/A VILLAGE TAXIS')).toBe('VILLAGE TAXIS');
        expect(name('Jane Smith trading as Village Example')).toBe('Village Example');
        expect(name("Jane's Cabs (Jane Smith)")).toBe("Jane's Cabs");
        expect(name('Example Farm (West Kirby) Limited')).toBe('Example Farm (West Kirby) Limited');
        expect(name('The Example Web Ltd (t/a exw)')).toBe('The Example Web Ltd (t/a exw)');
    });
    it('accepts a name with a Companies House number, but not a titled person', () => {
        const party = { identifier: { scheme: 'GB-COH', id: '1234567' } };
        expect(supplierName('Exemplar', party)).toEqual({ name: 'Exemplar', companyNumber: '01234567', remark: false });
        expect(supplierName('Mr John Smith', party).name).toBeNull();
        expect(supplierName('Exemplar', { identifier: { scheme: 'GB-PPON', id: 'PABC-1234-ABCD' } }).name).toBeNull();
    });
    it.each(['Withheld Section 94 Supplier', 'See Contracts Finder Notice for full supplier list', 'N/A', 'Various'])('treats "%s" as a remark', (raw) => {
        expect(supplierName(raw).remark).toBe(true);
    });
});

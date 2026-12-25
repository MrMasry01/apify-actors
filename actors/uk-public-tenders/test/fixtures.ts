import type { Release } from '../src/types.js';

/** Invented organisations and people, in the shape of the real API answers. */
export const ftsAward = (extra: Partial<Release> = {}): Release => ({
    ocid: 'ocds-h6vhtk-000001', id: '000100-2026', date: '2026-12-24T17:44:55Z', tag: ['award', 'contract'],
    buyer: { id: 'B', name: 'Exampleton Borough Council' },
    parties: [
        { id: 'B', name: 'Exampleton Borough Council', roles: ['buyer'], address: { region: 'UKH23', postalCode: 'WD1 1AA' }, contactPoint: { name: 'Jane Smith', email: 'jane.smith@example.gov.uk', telephone: '01632 960001' } } as never,
        { id: 'S', name: 'Mailing Example Ltd', roles: ['supplier'], identifier: { scheme: 'GB-COH', id: '01234567' } },
    ],
    tender: { title: 'Hybrid mail service', status: 'complete', description: 'Printing and posting of letters.', classification: { scheme: 'CPV', id: '64110000', description: 'Postal services' } },
    awards: [{ id: '1', relatedLots: ['1'], suppliers: [{ id: 'S', name: 'Mailing Example Ltd' }] }],
    contracts: [{ id: '1', awardID: '1', value: { amount: 1000, amountGross: 1200, currency: 'GBP' }, dateSigned: '2026-08-03T00:00:00+01:00', documents: [{ noticeType: 'UK7', description: 'Contract details notice on Find a Tender', url: 'https://www.find-tender.service.gov.uk/Notice/000100-2026' }] }],
    ...extra,
});

export const cfAward = (extra: Partial<Release> = {}): Release => ({
    ocid: 'ocds-b5fd17-aaaa', id: 'd0be86cf-989d-4af9-8898-2e3c266e9bf5-925585', date: '2026-12-24T17:50:03Z', tag: ['award'],
    buyer: { id: 'B', name: 'EXAMPLETON BOROUGH COUNCIL' },
    parties: [{ id: 'B', name: 'EXAMPLETON BOROUGH COUNCIL', roles: ['buyer'] }, { id: 'S', name: 'Mailing Example Ltd', roles: ['supplier'] }],
    tender: { title: 'Hybrid Mail Service', status: 'complete', description: 'Same.', suitability: { sme: true }, items: [{ deliveryAddresses: [{ region: 'East of England', countryName: 'United Kingdom' }] }] },
    awards: [{ id: 'x-1', date: '2026-08-03T00:00:00+01:00', value: { amount: 1000, currency: 'GBP' }, suppliers: [{ id: 'S', name: 'Mailing Example Ltd' }], contractPeriod: { startDate: '2026-09-01T00:00:00+01:00', endDate: '2032-08-31T23:59:59+01:00' } }],
    ...extra,
});

export const tender = (extra: Partial<Release> = {}): Release => ({
    ocid: 'ocds-h6vhtk-000002', id: '000200-2026', date: '2026-12-20T10:00:00Z', tag: ['tender'],
    buyer: { id: 'B', name: 'Exampleton NHS Trust' },
    tender: { title: 'Cleaning of wards', status: 'active', description: 'Daily cleaning.', value: { amount: 50000, currency: 'GBP' }, tenderPeriod: { endDate: '2027-01-15T17:00:00Z' }, items: [{ classification: { scheme: 'CPV', id: '90910000', description: 'Cleaning services' }, deliveryAddresses: [{ region: 'UKE' }] }] },
    ...extra,
});
export const NOW = new Date('2026-12-25T06:00:00Z');

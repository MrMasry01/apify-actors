import { readFileSync } from 'node:fs';

import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import { checkRow } from '../src/output.js';
import { SponsorMatcher } from '../src/matcher.js';

const schema = JSON.parse(readFileSync(new URL('../.actor/dataset_schema.json', import.meta.url), 'utf8'));
// Apify rejects a whole batch when one item does not fit this schema.
const validate = new Ajv({ strict: false, allErrors: true }).compile(schema.fields);
const answer = checkRow({ name: 'Acme Foo Ltd', town: null }, new SponsorMatcher([]).match('Acme Foo Ltd'), { url: '', updatedAt: '' });

describe('dataset schema', () => {
    it.each([
        { status: 'active' },
        { confidence: 0.93 },
        { county: { name: 'Kent' } },
        { ratings: 4.5, routes: 'Leeds - York' },
        { sourceUrl: ['https://example.com'], alternatives: 'none', attribution: 1, townCity: 7 },
    ])('accepts a job that has its own %j', (extra) => {
        expect(validate({ title: 'Nurse', companyName: 'Acme Foo Ltd', ...extra, ukSponsor: answer }), JSON.stringify(validate.errors)).toBe(true);
    });
    it('accepts a plain check row and still protects ukSponsor', () => {
        expect(validate(answer)).toBe(true);
        expect(validate({ ukSponsor: 'text' })).toBe(false);
    });
});

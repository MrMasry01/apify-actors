import { describe, expect, it, vi } from 'vitest';

import { decode, fetchWithRetry, findRegisterFile, parseRegister, parseTypeAndRating } from '../src/register.js';

const HEADER = 'Organisation Name,Town/City,County,Type & Rating,Route\n';

describe('parseTypeAndRating', () => {
    it.each([
        ['Worker (A rating)', 'Worker', 'A'],
        ['Temporary Worker (A (SME+))', 'Temporary Worker', 'A (SME+)'],
        ['Worker (UK Expansion Worker: Provisional )', 'Worker', 'UK Expansion Worker: Provisional'],
        ['Something new', 'Something new', ''],
    ])('%s', (raw, workerType, rating) => expect(parseTypeAndRating(raw)).toEqual({ workerType, rating }));
});

describe('parseRegister', () => {
    it('merges routes per organisation and town, drops duplicates and trims', () => {
        const csv = `\uFEFF${HEADER}" Acme, Ltd ",London,,Worker (A rating),Skilled Worker
"Acme, Ltd",London ,Greater London,Worker (A rating),Skilled Worker
"Acme, Ltd",London,,Temporary Worker (B rating),Creative Worker
"Acme, Ltd",Leeds,,Worker (A rating),Skilled Worker
`;
        const { sponsors, rowCount } = parseRegister(csv, 1);
        expect(rowCount).toBe(4);
        expect(sponsors).toHaveLength(2);
        expect(sponsors[0]).toMatchObject({ organisationName: 'Acme, Ltd', townCity: 'London', county: 'Greater London' });
        expect(sponsors[0]!.licences).toHaveLength(2);
    });
    it('merges spellings of one company in one town, but not different legal forms', () => {
        const { sponsors } = parseRegister(`${HEADER}Cytora Ltd,London,,Worker (A rating),Skilled Worker\nCYTORA LIMITED,LONDON,,Worker (A rating),Scale-up\nCytora LLP,London,,Worker (A rating),Skilled Worker\n`, 1);
        expect(sponsors.map((s) => s.licences.length)).toEqual([2, 1]);
    });
    it('withholds sole traders own names', () => {
        const { sponsors } = parseRegister(`${HEADER}Jane Example T/A Corner Shop,Bath,,Worker (A rating),Skilled Worker\nMr John Example,Bath,,Worker (A rating),Skilled Worker\n`, 1);
        expect(sponsors).toHaveLength(1);
        expect(sponsors[0]).toMatchObject({ organisationName: 'Corner Shop', tradingName: null, personalNameWithheld: true });
        expect(JSON.stringify(sponsors)).not.toContain('Jane');
    });
    it('leaves out a sole trader entry that stops at "T/A"', () => {
        const { sponsors } = parseRegister(`${HEADER}Jane Example T/A,Bath,,Worker (A rating),Skilled Worker\nAcme Ltd T/A,Bath,,Worker (A rating),Skilled Worker\n`, 1);
        expect(sponsors).toHaveLength(1);
        expect(sponsors[0]).toMatchObject({ organisationName: 'Acme Ltd', personalNameWithheld: false });
        expect(JSON.stringify(sponsors)).not.toContain('Jane');
    });
    it('rejects a changed layout and a truncated file', () => {
        expect(() => parseRegister('Name,Town\nA,B\n', 1)).toThrow(/layout changed.*Organisation Name/);
        expect(() => parseRegister(`${HEADER}Acme,Bath,,Worker (A rating),Skilled Worker\n`)).toThrow(/only 1 rows/);
    });
});

describe('findRegisterFile', () => {
    const attachment = (url: string) => ({ public_updated_at: 'T', details: { attachments: [{ url, content_type: 'text/csv', title: 'Register of Worker sponsors' }] } });
    it('returns the CSV', () => {
        const url = 'https://assets.publishing.service.gov.uk/media/1/x.csv';
        expect(findRegisterFile(attachment(url))).toEqual({ url, updatedAt: 'T' });
    });
    it('rejects missing files and foreign hosts', () => {
        expect(() => findRegisterFile({})).toThrow(/no longer lists/);
        expect(() => findRegisterFile(attachment('https://evilgov.uk/x.csv'))).toThrow(/Unexpected/);
    });
});

describe('decode', () => {
    it('falls back to windows-1252', () => {
        expect(decode(Uint8Array.from([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
        expect(decode(new TextEncoder().encode('Café'))).toBe('Café');
    });
});

describe('fetchWithRetry', () => {
    const respond = (status: number, body = '') => new Response(body, { status });
    it('retries temporary errors', async () => {
        const fetchFn = vi.fn().mockResolvedValueOnce(respond(503)).mockRejectedValueOnce(new Error('socket')).mockResolvedValueOnce(respond(200, 'ok'));
        expect((await fetchWithRetry('https://x', { fetchFn, baseDelayMs: 1 })).toString()).toBe('ok');
        expect(fetchFn).toHaveBeenCalledTimes(3);
    });
    it('does not retry a 404 and gives up after the last attempt', async () => {
        const gone = vi.fn().mockImplementation(async () => respond(404));
        await expect(fetchWithRetry('https://x', { fetchFn: gone, baseDelayMs: 1 })).rejects.toThrow(/after 1 attempt.*404/);
        const down = vi.fn().mockImplementation(async () => respond(500));
        await expect(fetchWithRetry('https://x', { fetchFn: down, baseDelayMs: 1, maxAttempts: 3 })).rejects.toThrow(/after 3 attempt/);
        expect(down).toHaveBeenCalledTimes(3);
    });
});

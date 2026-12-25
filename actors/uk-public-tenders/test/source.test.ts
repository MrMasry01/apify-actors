import { describe, expect, it } from 'vitest';

import { limitWait, OutOfTimeError, readNotices } from '../src/source.js';
import type { ReadOptions } from '../src/source.js';
import type { SourceId } from '../src/types.js';

const WINDOW = { from: '2026-12-01T00:00:00', to: '2026-12-02T00:00:00' };
const page = (ids: string[], next?: string) => Response.json({ releases: ids.map((id) => ({ id })), ...(next ? { links: { next } } : {}) });

async function read(source: SourceId, answers: (Response | Error)[], options: ReadOptions = {}) {
    const urls: string[] = [];
    const waits: number[] = [];
    const agents: (string | null)[] = [];
    const ids: (string | undefined)[] = [];
    const run = (async () => {
        const fetchFn = (async (url: string, init: RequestInit) => {
            urls.push(url);
            agents.push(new Headers(init.headers).get('user-agent'));
            const answer = answers.shift()!;
            if (answer instanceof Error) throw answer;
            return answer;
        }) as unknown as typeof fetch;
        for await (const releases of readNotices(source, WINDOW, { fetchFn, sleep: async (ms) => { waits.push(ms); }, ...options })) ids.push(...releases.map((release) => release.id));
    })();
    const error = await run.then(() => null, (reason: Error) => reason);
    return { urls, waits, ids, error, agents };
}
const NEXT = 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?cursor=abc';

describe('reading the services', () => {
    it('follows the page links with a pause and names itself', async () => {
        const result = await read('findATender', [page(['1'], NEXT), page(['2'])]);
        expect(result).toMatchObject({ ids: ['1', '2'], waits: [2000], error: null });
        expect(result.urls[0]).toContain('updatedFrom=2026-12-01T00%3A00%3A00');
        expect(result.agents[0]).toContain('uk-public-tenders');
    });
    it('waits as long as Find a Tender asks', async () => {
        const limited = new Response('', { status: 429, headers: { 'Retry-After': '11' } });
        expect(await read('findATender', [limited, page(['1'])])).toMatchObject({ ids: ['1'], waits: [12000], error: null });
    });
    it('waits five minutes after a 403 from Contracts Finder', async () => {
        expect(await read('contractsFinder', [new Response('', { status: 403 }), page(['1'])])).toMatchObject({ ids: ['1'], waits: [300000] });
        expect(limitWait('findATender', 403, null)).toBeNull();
        expect(limitWait('findATender', 503, null)).toBe(60000);
    });
    it('retries server and network errors, then gives up', async () => {
        expect(await read('findATender', [new Response('', { status: 500 }), new Error('reset'), page(['1'])])).toMatchObject({ ids: ['1'], waits: [2000, 4000] });
        const failed = await read('findATender', Array.from({ length: 5 }, () => new Response('', { status: 500 })));
        expect(failed.error?.message).toMatch(/HTTP 500 after 5 attempts/);
    });
    it('does not retry a rejected request', async () => {
        expect((await read('findATender', [new Response('', { status: 400 })])).error?.message).toBe('HTTP 400');
    });
    it('keeps read pages and stops when a wait does not fit the run time', async () => {
        const result = await read('contractsFinder', [page(['1'], 'https://www.contractsfinder.service.gov.uk/x?cursor=1'), new Response('', { status: 403 })], { now: () => 0, stopAt: 100000 });
        expect(result.ids).toEqual(['1']);
        expect(result.error).toBeInstanceOf(OutOfTimeError);
    });
    it('refuses other hosts, loops and unexpected answers', async () => {
        expect((await read('findATender', [page(['1'], 'https://evil.example/x')])).error?.message).toMatch(/unexpected host/);
        expect((await read('findATender', [page(['1'], NEXT), page(['2'], NEXT)])).error?.message).toMatch(/twice/);
        expect((await read('findATender', [Response.json({ hello: 1 })])).error?.message).toMatch(/unexpected answer/);
    });
});

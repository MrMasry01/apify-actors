import type { Window } from './input.js';
import type { Release, SourceId } from './types.js';

const USER_AGENT = 'uk-public-tenders/0.1 (Apify Actor)';
const PAGE_SIZE = 100;
const TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 5;
const MAX_LIMIT_WAITS = 4;
const FIVE_MINUTES = 300_000;

interface SourceConfig { url: string; from: string; to: string; pauseMs: number }

const CONFIG: Record<SourceId, SourceConfig> = {
    findATender: { url: 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages', from: 'updatedFrom', to: 'updatedTo', pauseMs: 2000 },
    contractsFinder: { url: 'https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search', from: 'publishedFrom', to: 'publishedTo', pauseMs: 2000 },
};

/** The run has to stop reading so that it can still save what it found. */
export class OutOfTimeError extends Error {}

export interface ReadOptions {
    fetchFn?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    /** Time in ms since 1970 after which no more pages are requested. */
    stopAt?: number;
    now?: () => number;
    onNote?: (message: string) => void;
}

const defaultSleep = async (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Find a Tender sends Retry-After. Contracts Finder answers 403 and asks for five minutes without requests. */
export function limitWait(source: SourceId, status: number, retryAfter: string | null): number | null {
    if (source === 'contractsFinder' && status === 403) return FIVE_MINUTES;
    if (status !== 429 && status !== 503) return null;
    const seconds = Number(retryAfter);
    if (retryAfter && Number.isFinite(seconds) && seconds >= 0) return seconds * 1000 + 1000;
    const date = Date.parse(retryAfter ?? '');
    return Number.isNaN(date) ? 60_000 : Math.max(1000, date - Date.now());
}

async function getJson(url: string, source: SourceId, options: ReadOptions): Promise<unknown> {
    const { fetchFn = fetch, sleep = defaultSleep, stopAt = Infinity, now = Date.now, onNote } = options;
    const pause = async (ms: number, why: string): Promise<void> => {
        if (now() + ms >= stopAt) throw new OutOfTimeError(`${why}; not enough run time left to wait`);
        onNote?.(`${why}; waiting ${Math.round(ms / 1000)} s`);
        await sleep(ms);
    };
    let limitWaits = 0;
    for (let attempt = 1; ; ) {
        let problem: string;
        try {
            const response = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (response.ok) return await response.json();
            await response.body?.cancel();
            const wait = limitWait(source, response.status, response.headers.get('retry-after'));
            if (wait !== null) {
                if (++limitWaits > MAX_LIMIT_WAITS) throw new PermanentError(`still limited (HTTP ${response.status}) after ${MAX_LIMIT_WAITS} waits`);
                await pause(wait, `HTTP ${response.status}, the service asks for a pause`);
                continue;
            }
            problem = `HTTP ${response.status}`;
            if (response.status < 500) throw new PermanentError(problem);
        } catch (error) {
            if (error instanceof PermanentError || error instanceof OutOfTimeError) throw error;
            problem = error instanceof Error ? error.message : String(error);
        }
        if (attempt >= MAX_ATTEMPTS) throw new PermanentError(`${problem} after ${attempt} attempts`);
        await pause(2000 * 2 ** (attempt - 1), problem);
        attempt++;
    }
}

class PermanentError extends Error {}

/** Reads every notice in the window, newest first, one page of 100 at a time. */
export async function* readNotices(source: SourceId, window: Window, options: ReadOptions = {}): AsyncGenerator<Release[]> {
    const { sleep = defaultSleep, stopAt = Infinity, now = Date.now } = options;
    const config = CONFIG[source];
    const first = new URL(config.url);
    first.searchParams.set('limit', String(PAGE_SIZE));
    first.searchParams.set(config.from, window.from);
    first.searchParams.set(config.to, window.to);
    const seen = new Set<string>();
    let next: string | null = first.href;
    while (next) {
        if (now() >= stopAt) throw new OutOfTimeError('not enough run time left to read more pages');
        if (seen.has(next)) throw new Error('the service returned the same page link twice');
        seen.add(next);
        const page = (await getJson(next, source, options)) as { releases?: Release[]; links?: { next?: string } | unknown[] } | null;
        if (!Array.isArray(page?.releases)) throw new Error('the service returned an unexpected answer without a list of notices');
        yield page.releases;
        next = null;
        const link = Array.isArray(page.links) ? undefined : page.links?.next;
        if (link && page.releases.length) {
            const url = new URL(link, first);
            if (url.origin !== first.origin) throw new Error(`the service linked to an unexpected host: ${url.host}`);
            next = url.href;
            await sleep(config.pauseMs);
        }
    }
}

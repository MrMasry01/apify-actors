import { parse } from 'csv-parse/sync';

import { isDanglingSoleTrader, looksLikeIndividual, nameKeys, normalise, splitTradingName } from './normalise.js';

export const CONTENT_API_URL =
    'https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers';
export const REGISTER_PAGE_URL =
    'https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers';

const COLUMNS = ['Organisation Name', 'Town/City', 'County', 'Type & Rating', 'Route'] as const;
/** The live file has held well over 100,000 rows; far fewer means a truncated or replaced file. */
export const MIN_EXPECTED_ROWS = 50_000;

export interface Licence {
    route: string;
    workerType: string;
    rating: string;
}

export interface Sponsor {
    /** Company name, or the trading name when the legal name belongs to an individual. */
    organisationName: string;
    tradingName: string | null;
    personalNameWithheld: boolean;
    townCity: string;
    county: string;
    licences: Licence[];
}

export interface RegisterFile {
    url: string;
    updatedAt: string;
}

export interface FetchOptions {
    fetchFn?: typeof fetch;
    maxAttempts?: number;
    baseDelayMs?: number;
    timeoutMs?: number;
    onRetry?: (message: string) => void;
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);
class PermanentHttpError extends Error {}

export async function fetchWithRetry(url: string, options: FetchOptions = {}): Promise<Buffer> {
    const { fetchFn = fetch, maxAttempts = 5, baseDelayMs = 1000, timeoutMs = 60_000, onRetry } = options;
    for (let attempt = 1; ; attempt++) {
        let retryAfterMs = 0;
        try {
            const response = await fetchFn(url, {
                headers: { 'User-Agent': 'uk-visa-sponsor-checker/0.1 (Apify Actor)' },
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (response.ok) return Buffer.from(await response.arrayBuffer());
            await response.body?.cancel();
            const message = `HTTP ${response.status} from ${url}`;
            if (!RETRYABLE.has(response.status)) throw new PermanentHttpError(message);
            retryAfterMs = Math.min(Number(response.headers.get('retry-after')) * 1000 || 0, 60_000);
            throw new Error(message);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (error instanceof PermanentHttpError || attempt >= maxAttempts) {
                throw new Error(`Could not download from GOV.UK after ${attempt} attempt(s): ${message}`);
            }
            const delay = Math.max(retryAfterMs, baseDelayMs * 2 ** (attempt - 1) * (0.75 + Math.random() / 2));
            onRetry?.(`${message}; retrying in ${Math.round(delay)} ms (attempt ${attempt + 1}/${maxAttempts})`);
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }
}

/** Finds the current CSV in the GOV.UK Content API response. The file URL changes on every update. */
export function findRegisterFile(content: unknown): RegisterFile {
    const page = content as {
        public_updated_at?: string;
        details?: { attachments?: { url?: string; content_type?: string; title?: string }[] };
    };
    const csvFiles = (page?.details?.attachments ?? []).filter(
        (file) => file.url && (file.content_type === 'text/csv' || /\.csv$/i.test(file.url)),
    );
    const file = csvFiles.find((candidate) => /worker/i.test(candidate.title ?? '')) ?? csvFiles[0];
    if (!file?.url) throw new Error('GOV.UK no longer lists a CSV file for the register of licensed sponsors.');
    const url = new URL(file.url, 'https://www.gov.uk');
    if (url.protocol !== 'https:' || !/(^|\.)gov\.uk$/.test(url.hostname)) {
        throw new Error(`Unexpected register file host: ${url.hostname}`);
    }
    return { url: url.href, updatedAt: page.public_updated_at ?? '' };
}

export function decode(bytes: Uint8Array): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
}

const tidy = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

/** "Worker (A (SME+))" -> { workerType: "Worker", rating: "A (SME+)" }. */
export function parseTypeAndRating(raw: string): { workerType: string; rating: string } {
    const text = tidy(raw);
    const match = /^(.*?)\s*\((.*)\)$/.exec(text);
    if (!match) return { workerType: text, rating: '' };
    return { workerType: match[1]!, rating: tidy(match[2]).replace(/\s+rating$/i, '') };
}

/** Parses the CSV and merges the one-row-per-route layout into one record per organisation and town. */
export function parseRegister(csv: string, minRows = MIN_EXPECTED_ROWS): { sponsors: Sponsor[]; rowCount: number } {
    const rows = parse(csv, { bom: true, relax_column_count: true, skip_empty_lines: true }) as string[][];
    const header = (rows.shift() ?? []).map(tidy);
    const index = COLUMNS.map((column) => header.indexOf(column));
    const missing = COLUMNS.filter((_, i) => index[i] === -1);
    if (missing.length) {
        throw new Error(`The register layout changed. Missing column(s): ${missing.join(', ')}. Found: ${header.join(', ')}`);
    }
    if (rows.length < minRows) {
        throw new Error(`The register file has only ${rows.length} rows (expected at least ${minRows}); refusing to use it.`);
    }

    const merged = new Map<string, Sponsor>();
    for (const row of rows) {
        const [name, town, county, type, route] = index.map((i) => tidy(row[i]));
        if (!name) continue;
        const { legal, trading } = splitTradingName(name);
        // "Cytora Ltd" and "Cytora Limited" in one town are one employer whose routes were filed separately.
        const { core, legalForm } = nameKeys(legal);
        const key = [core || legal, legalForm, normalise(trading ?? ''), normalise(town!)].join('|');
        let sponsor = merged.get(key);
        if (!sponsor) {
            // A dangling "T/A" with no trading name still marks a sole trader's entry.
            const individual = looksLikeIndividual(legal, trading !== null) || isDanglingSoleTrader(name);
            sponsor = {
                organisationName: individual ? (trading ?? '') : legal,
                tradingName: individual ? null : trading,
                personalNameWithheld: individual,
                townCity: town!,
                county: county!,
                licences: [],
            };
            merged.set(key, sponsor);
        }
        sponsor.county ||= county!;
        const licence = { route: route!, ...parseTypeAndRating(type!) };
        const known = sponsor.licences.some(
            (l) => l.route === licence.route && l.rating === licence.rating && l.workerType === licence.workerType,
        );
        if (!known) sponsor.licences.push(licence);
    }
    // A titled individual with no trading name leaves nothing that can be shown.
    const sponsors = [...merged.values()].filter((sponsor) => sponsor.organisationName);
    return { sponsors, rowCount: rows.length };
}

export async function downloadRegister(
    options: FetchOptions = {},
): Promise<{ sponsors: Sponsor[]; rowCount: number; file: RegisterFile }> {
    const content = JSON.parse((await fetchWithRetry(CONTENT_API_URL, options)).toString('utf8'));
    const file = findRegisterFile(content);
    const { sponsors, rowCount } = parseRegister(decode(await fetchWithRetry(file.url, options)));
    return { sponsors, rowCount, file };
}

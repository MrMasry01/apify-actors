export interface RawInput {
    mode?: unknown;
    companies?: unknown;
    datasetId?: unknown;
    companyField?: unknown;
    townField?: unknown;
    resultFilter?: unknown;
    nameContains?: unknown;
    towns?: unknown;
    routes?: unknown;
    ratings?: unknown;
    maxItems?: unknown;
}

export interface CompanyQuery {
    name: string;
    town: string | null;
}

export type ResultFilter = 'all' | 'licensed' | 'licensed_or_possible';

export interface ActorInput {
    mode: 'check' | 'browse';
    companies: CompanyQuery[];
    datasetId: string | null;
    companyField: string | null;
    townField: string | null;
    resultFilter: ResultFilter;
    nameContains: string[];
    towns: string[];
    routes: string[];
    ratings: string[];
    maxItems: number;
}

export class InputError extends Error {}

const MAX_NAME_LENGTH = 300;
const RESULT_FILTERS: ResultFilter[] = ['all', 'licensed', 'licensed_or_possible'];

const text = (value: unknown, field: string): string | null => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw new InputError(`"${field}" must be text.`);
    return value.trim() || null;
};

const list = (value: unknown, field: string): string[] => {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        throw new InputError(`"${field}" must be a list of text values.`);
    }
    return (value as string[]).map((item) => item.trim()).filter(Boolean);
};

/** "Monzo Bank | London" -> { name: "Monzo Bank", town: "London" }. */
export function parseCompanyLine(line: string): CompanyQuery | null {
    const [name, ...rest] = line.split('|');
    const clean = name!.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
    if (!/[\p{L}\p{N}]/u.test(clean)) return null;
    return { name: clean, town: rest.join(' ').trim() || null };
}

export function parseInput(raw: RawInput | null | undefined): ActorInput {
    const input = raw ?? {};
    const mode = input.mode ?? 'check';
    if (mode !== 'check' && mode !== 'browse') throw new InputError('"mode" must be "check" or "browse".');

    const resultFilter = (input.resultFilter ?? 'all') as ResultFilter;
    if (!RESULT_FILTERS.includes(resultFilter)) {
        throw new InputError(`"resultFilter" must be one of: ${RESULT_FILTERS.join(', ')}.`);
    }
    const maxItems = input.maxItems ?? 1000;
    if (typeof maxItems !== 'number' || !Number.isInteger(maxItems) || maxItems < 1) {
        throw new InputError('"maxItems" must be a whole number of 1 or more.');
    }

    const parsed: ActorInput = {
        mode,
        companies: list(input.companies, 'companies').map(parseCompanyLine).filter((query) => query !== null),
        datasetId: text(input.datasetId, 'datasetId'),
        companyField: text(input.companyField, 'companyField'),
        townField: text(input.townField, 'townField'),
        resultFilter,
        nameContains: list(input.nameContains, 'nameContains'),
        towns: list(input.towns, 'towns'),
        routes: list(input.routes, 'routes'),
        ratings: list(input.ratings, 'ratings'),
        maxItems,
    };
    if (mode === 'check' && !parsed.companies.length && !parsed.datasetId) {
        throw new InputError('Nothing to check. Enter company names in "companies" or choose a dataset in "datasetId".');
    }
    return parsed;
}

/** Field names used by common job and lead scrapers, in order of preference. */
const COMPANY_FIELDS = [
    'companyName', 'company', 'employerName', 'employer', 'company_name', 'employer_name', 'organisationName',
    'organizationName', 'organisation', 'organization', 'hiringOrganization', 'recruiter', 'businessName',
];

/** Reads "company.name" style paths. An exact key such as "company/name" or "a.b" wins over the path. */
export function readField(item: Record<string, unknown>, path: string): string | null {
    const own = (object: unknown, key: string): unknown =>
        object !== null && typeof object === 'object' && Object.hasOwn(object, key)
            ? (object as Record<string, unknown>)[key]
            : undefined;
    let value = own(item, path);
    if (value === undefined) {
        value = path.split(/[./]/).reduce<unknown>((current, key) => own(current, key), item);
    }
    if (value !== null && typeof value === 'object') value = own(value, 'name');
    return typeof value === 'string' && value.trim() ? value : null;
}

/** Picks the known company field that is filled in most of the sampled items. */
export function detectCompanyField(items: Record<string, unknown>[]): string | null {
    let best: string | null = null;
    let bestCount = 0;
    for (const field of COMPANY_FIELDS) {
        const count = items.filter((item) => readField(item, field) !== null).length;
        if (count > bestCount) {
            best = field;
            bestCount = count;
        }
    }
    return best;
}

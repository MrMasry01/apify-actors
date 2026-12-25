import type { SearchInput } from './input.js';
import type { Notice } from './normalise.js';
import { WIDE_AREAS } from './regions.js';
import type { NoticeRow } from './types.js';

/** Filters that are the same for both copies of a notice. */
export function matchesText({ row, searchText }: Pick<Notice, 'row' | 'searchText'>, input: SearchInput): boolean {
    if (input.noticeTypes.length && !input.noticeTypes.includes(row.noticeType)) return false;
    if (input.cpvPrefixes.length && !row.cpvCodes.some((code) => input.cpvPrefixes.some((prefix) => code.startsWith(prefix)))) return false;
    if (input.buyers.length && !input.buyers.some((buyer) => row.buyerName?.toLowerCase().includes(buyer))) return false;
    if (input.keywords && !input.keywords.test(searchText)) return false;
    return !input.excludeKeywords?.test(searchText);
}

export type Rejection = 'regionValueDateOrStatus' | 'noRegionGiven' | 'noUsableValue' | 'noContractEnd';

/** Returns why the row is left out, or null when it matches. */
export function matchesValues(row: NoticeRow, input: SearchInput): Rejection | null {
    if (input.openOnly && row.status !== 'open') return 'regionValueDateOrStatus';
    if (input.regions.length) {
        if (!row.regions.length) return 'noRegionGiven';
        const wanted = input.includeWideAreas ? [...input.regions, ...WIDE_AREAS] : input.regions;
        if (!row.regions.some((region) => wanted.includes(region))) return 'regionValueDateOrStatus';
    }
    if (input.contractEndsFrom || input.contractEndsTo) {
        if (!row.contractEnd) return 'noContractEnd';
        if (input.contractEndsFrom && row.contractEnd < input.contractEndsFrom) return 'regionValueDateOrStatus';
        if (input.contractEndsTo && row.contractEnd > input.contractEndsTo) return 'regionValueDateOrStatus';
    }
    if (input.minValue !== null || input.maxValue !== null) {
        // Amounts in other currencies are not converted, so they cannot be compared with a range in pounds.
        if (row.value === null || row.currency !== 'GBP') return input.includeUnknownValue ? null : 'noUsableValue';
        if (input.minValue !== null && row.value < input.minValue) return 'regionValueDateOrStatus';
        if (input.maxValue !== null && row.value > input.maxValue) return 'regionValueDateOrStatus';
    }
    return null;
}

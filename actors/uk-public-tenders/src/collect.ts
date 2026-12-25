import { matchesText, matchesValues } from './filter.js';
import type { SearchInput } from './input.js';
import { normalise } from './normalise.js';
import type { Notice } from './normalise.js';
import type { NoticeRow, Release, SourceId } from './types.js';

export interface CollectStats {
    noticesRead: number;
    unreadable: number;
    olderVersions: number;
    otherTypeKeywordCpvOrBuyer: number;
    onBothServices: number;
    regionValueDateOrStatus: number;
    noRegionGiven: number;
    noUsableValue: number;
    noContractEnd: number;
    matched: number;
}

/**
 * Collects the notices of a run. Releases must be added newest first per service:
 * the first version of a notice that is seen is the one that is kept.
 */
export class Collector {
    readonly stats: CollectStats = {
        noticesRead: 0, unreadable: 0, olderVersions: 0, otherTypeKeywordCpvOrBuyer: 0, onBothServices: 0,
        regionValueDateOrStatus: 0, noRegionGiven: 0, noUsableValue: 0, noContractEnd: 0, matched: 0,
    };
    private readonly versions = new Set<string>();
    private readonly kept: Record<SourceId, { row: NoticeRow; crossKey: string }[]> = { findATender: [], contractsFinder: [] };

    constructor(private readonly input: SearchInput, private readonly now: Date) {}

    add(release: Release, source: SourceId): void {
        this.stats.noticesRead++;
        const notice: Notice | null = normalise(release, source, this.now);
        if (!notice) {
            this.stats.unreadable++;
            return;
        }
        if (this.versions.has(notice.versionKey)) {
            this.stats.olderVersions++;
            return;
        }
        this.versions.add(notice.versionKey);
        if (!matchesText(notice, this.input)) {
            this.stats.otherTypeKeywordCpvOrBuyer++;
            return;
        }
        this.kept[source].push({ row: notice.row, crossKey: notice.crossKey });
    }

    /** Merges copies across the two services, applies the remaining filters and sorts newest first. */
    finish(): NoticeRow[] {
        const primary = new Map<string, NoticeRow[]>();
        for (const { row, crossKey } of this.kept.findATender) primary.set(crossKey, [...(primary.get(crossKey) ?? []), row]);
        const secondaryCount = new Map<string, number>();
        for (const { crossKey } of this.kept.contractsFinder) secondaryCount.set(crossKey, (secondaryCount.get(crossKey) ?? 0) + 1);

        const rows = this.kept.findATender.map(({ row }) => row);
        for (const { row, crossKey } of this.kept.contractsFinder) {
            const twins = primary.get(crossKey) ?? [];
            // Merge only a clear pair. Two equal titles on one service may be two different contracts.
            if (row.buyerName && twins.length === 1 && secondaryCount.get(crossKey) === 1) {
                merge(twins[0]!, row);
                this.stats.onBothServices++;
            } else rows.push(row);
        }
        const matched = rows.filter((row) => {
            const reason = matchesValues(row, this.input);
            if (reason === null) return true;
            this.stats[reason]++;
            return false;
        });
        this.stats.matched = matched.length;
        return matched.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || (a.noticeId < b.noticeId ? 1 : -1));
    }
}

/** Keeps the Find a Tender row and fills only its empty fields from the Contracts Finder copy. */
function merge(target: NoticeRow, copy: NoticeRow): void {
    target.alsoPublishedAt.push(copy.url);
    if (target.value === null && copy.value !== null) {
        Object.assign(target, { value: copy.value, valueMin: copy.valueMin, currency: copy.currency, valueBasis: copy.valueBasis, valueIncludesVat: null });
    }
    if (!target.contractEnd && copy.contractEnd) Object.assign(target, { contractStart: copy.contractStart, contractEnd: copy.contractEnd });
    if (!target.regions.length || target.regionSource === 'buyer') {
        if (copy.regions.length && copy.regionSource !== 'buyer') Object.assign(target, { regions: copy.regions, regionSource: copy.regionSource });
    }
    if (!target.supplierCompanyNumbers.length) target.supplierCompanyNumbers = copy.supplierCompanyNumbers;
    if (!target.description) Object.assign(target, { description: copy.description, descriptionShortened: copy.descriptionShortened });
    target.awardDate ??= copy.awardDate;
    target.smeSuitable ??= copy.smeSuitable;
}

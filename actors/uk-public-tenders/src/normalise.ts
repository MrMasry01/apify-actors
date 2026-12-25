import { looksLikeOrganisation, supplierName } from './names.js';
import { redactText, redactTitle, shorten, tidy, titleForMatching } from './redact.js';
import { readRegions } from './regions.js';
import { SOURCE_NAMES } from './types.js';
import type { Award, Classification, Contract, Doc, NoticeKind, NoticeRow, Period, Release, SourceId, Value } from './types.js';

export const MAX_DESCRIPTION = 800;
export const MAX_SUPPLIERS = 50;
const MAX_CPV = 30;
export const LICENCE = 'Contains public sector information licensed under the Open Government Licence v3.0.';

/** A notice ready for filtering. searchText is the full text and never leaves the program. */
export interface Notice {
    row: NoticeRow;
    searchText: string;
    /** Two notices with this same key are versions of one notice. */
    versionKey: string;
    /** Used to recognise the copy of this notice on the other service. */
    crossKey: string;
}

const day = (text: string | undefined): string | null => /^\d{4}-\d{2}-\d{2}/.exec(text ?? '')?.[0] ?? null;
const squash = (text: string | null): string => (text ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');
const unique = <T>(values: T[]): T[] => [...new Set(values)];

function kindOf(tags: string[], code: string | null): NoticeKind {
    if (code && /^UK1[3-6]$/.test(code)) return 'other'; // dynamic market notices
    const has = (part: string): boolean => tags.some((tag) => tag.startsWith(part));
    if (has('tender')) return 'tender';
    if (has('planning')) return 'planning';
    if (has('award') || tags.includes('contract')) return 'award';
    return 'other';
}

function* documents(release: Release): Generator<Doc> {
    for (const holder of [release.planning, release.tender, ...(release.awards ?? []), ...(release.contracts ?? [])]) yield* holder?.documents ?? [];
}

const FALLBACK_LABEL: Record<NoticeKind, string> = {
    planning: 'Planning notice', tender: 'Tender notice', award: 'Contract award notice', other: 'Contract update notice',
};

interface Money { amount: number; currency: string; vat: boolean }

/** Zero and one-pound values are placeholders that buyers type when no value is given. */
function money(value: Value | undefined): Money | null {
    const net = value?.amount;
    const amount = net ?? value?.amountGross;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 1) return null;
    return { amount, currency: value?.currency ?? 'GBP', vat: net === undefined };
}

/**
 * Adds the values of different lots. Several awards for the same lot (a framework with many suppliers)
 * usually repeat one shared total, so they count once, with the highest value.
 */
function totalValue(parts: { key: string; value: Value | undefined }[]): Money | null {
    const perLot = new Map<string, Money>();
    for (const { key, value } of parts) {
        const found = money(value);
        if (found && found.amount > (perLot.get(key)?.amount ?? 0)) perLot.set(key, found);
    }
    const all = [...perLot.values()];
    if (!all.length || all.some((part) => part.currency !== all[0]!.currency)) return null;
    return { amount: Math.round(all.reduce((sum, part) => sum + part.amount, 0) * 100) / 100, currency: all[0]!.currency, vat: all.some((part) => part.vat) };
}

function contractDates(periods: (Period | undefined)[]): Pick<NoticeRow, 'contractStart' | 'contractEnd' | 'contractEndWithExtensions'> {
    const pick = (field: keyof Period): string[] => periods.map((period) => day(period?.[field])).filter((value) => value !== null).sort();
    const end = pick('endDate').at(-1) ?? null;
    const extended = pick('maxExtentDate').at(-1) ?? null;
    return { contractStart: pick('startDate')[0] ?? null, contractEnd: end, contractEndWithExtensions: extended && (!end || extended > end) ? extended : null };
}

function statusOf(kind: NoticeKind, code: string | undefined, tags: string[], source: string | undefined, deadline: string | null, now: Date): string {
    if (tags.some((tag) => /cancel/i.test(tag)) || source === 'cancelled' || source === 'withdrawn') return 'cancelled';
    if (kind === 'tender') {
        if (source === 'complete') return 'closed';
        if (deadline === null || Number.isNaN(Date.parse(deadline))) return 'no_deadline_given';
        return Date.parse(deadline) > now.getTime() ? 'open' : 'closed';
    }
    if (kind === 'planning') return 'planned';
    if (kind === 'award') return code === 'UK5' ? 'award_intended' : 'awarded'; // UK5: planned direct award
    return 'updated';
}

/** Turns one OCDS release into a row. Returns null when it has no id or no title. */
export function normalise(release: Release, source: SourceId, now: Date): Notice | null {
    const { tender = {} } = release;
    const noticeId = release.id ?? '';
    const title = redactTitle(tender.title);
    if (!noticeId || !title || !release.date) return null;

    const own = [...documents(release)].find((doc) => doc.noticeType && doc.url?.includes(`/Notice/${noticeId}`));
    const tags = release.tag ?? [];
    const kind = kindOf(tags, own?.noticeType ?? null);
    const parties = new Map((release.parties ?? []).map((party) => [party.id, party]));
    const awards: Award[] = release.awards ?? [];
    const contracts: Contract[] = release.contracts ?? [];
    const lots = tender.lots ?? [];
    const items = [...(tender.items ?? []), ...awards.flatMap((award) => award.items ?? []), ...contracts.flatMap((contract) => contract.items ?? [])];

    const cpv = new Map<string, string>();
    const classes: (Classification | undefined)[] = [
        tender.classification, ...(tender.additionalClassifications ?? []),
        ...items.flatMap((item) => [item.classification, ...(item.additionalClassifications ?? [])]),
    ];
    for (const entry of classes) {
        if (entry?.id && (entry.scheme ?? 'CPV') === 'CPV' && /^\d{8}/.test(entry.id)) cpv.set(entry.id.slice(0, 8), tidy(entry.description));
    }

    const given = awards.flatMap((award) => award.suppliers ?? []);
    const named = new Map<string, string | null>();
    let withheld = 0;
    const listed = new Set<string>();
    for (const supplier of given) {
        const raw = tidy(supplier.name);
        const key = supplier.id ?? raw;
        if (!raw || listed.has(key)) continue;
        const result = supplierName(raw, parties.get(supplier.id));
        if (result.remark) continue;
        listed.add(key);
        if (result.name) named.set(result.name, result.companyNumber);
        else withheld++;
    }

    const isAward = kind === 'award' || kind === 'other';
    const awarded = isAward
        ? totalValue(awards.map((award) => ({ key: award.relatedLots?.join() || award.id || '', value: award.value }))) ??
          totalValue(contracts.map((contract) => ({ key: contract.awardID ?? contract.id ?? '', value: contract.value })))
        : null;
    const estimated = awarded
        ? null
        : totalValue([{ key: '', value: tender.value }]) ?? totalValue(lots.map((lot, index) => ({ key: String(index), value: lot.value })));
    const value = awarded ?? estimated;
    const minimum = money(tender.minValue);

    const deadline = kind === 'tender' ? (tender.tenderPeriod?.endDate ?? tender.expressionOfInterestDeadline ?? null) : null;
    const awardPeriods = [...awards.map((award) => award.contractPeriod), ...contracts.map((contract) => contract.period)].filter(Boolean);
    const description = shorten(redactText(tender.description ?? lots[0]?.description), MAX_DESCRIPTION);
    const buyer = release.parties?.find((party) => party.roles?.includes('buyer')) ?? parties.get(release.buyer?.id);
    const buyerName = tidy(release.buyer?.name ?? buyer?.name).replace(/\S+@\S+/g, '').trim();
    const isTitledPerson = /^(?:mr|mrs|ms|miss|dr)\b/i.test(buyerName) && !looksLikeOrganisation(buyerName);
    const awardDates = [...awards.map((award) => day(award.date)), ...contracts.map((contract) => day(contract.dateSigned))].filter((value) => value !== null).sort();
    const suitability = [tender.suitability?.sme, ...lots.map((lot) => lot.suitability?.sme)].filter((value) => value !== undefined);
    const guid = noticeId.replace(/-\d+$/, '');
    const names = [...named.keys()];

    const row: NoticeRow = {
        noticeId,
        source: SOURCE_NAMES[source],
        noticeType: kind,
        noticeTypeDetail: tidy(own?.description).replace(/ on Find a Tender\.?$/i, '') || FALLBACK_LABEL[kind],
        status: statusOf(kind, own?.noticeType, tags, tender.status, deadline, now),
        title: shorten(title, 500).text,
        description: description.text || null,
        descriptionShortened: description.shortened,
        buyerName: buyerName && !isTitledPerson ? buyerName : null,
        cpvCodes: [...cpv.keys()].slice(0, MAX_CPV),
        cpvDescriptions: [...cpv.values()].slice(0, MAX_CPV),
        category: tender.mainProcurementCategory ?? awards.find((award) => award.mainProcurementCategory)?.mainProcurementCategory ?? null,
        ...readRegions(items.flatMap((item) => item.deliveryAddresses ?? []), buyer?.address),
        value: value?.amount ?? null,
        valueMin: estimated && minimum && minimum.amount < estimated.amount ? minimum.amount : null,
        currency: value?.currency ?? null,
        valueBasis: awarded ? 'awarded' : estimated ? 'estimated' : null,
        valueIncludesVat: source === 'findATender' && value ? value.vat : null,
        publishedAt: release.date,
        deadline,
        awardDate: isAward ? (awardDates.at(-1) ?? null) : null,
        ...contractDates(awardPeriods.length ? awardPeriods : [tender.contractPeriod, ...lots.map((lot) => lot.contractPeriod)]),
        supplierNames: names.slice(0, MAX_SUPPLIERS),
        supplierCompanyNumbers: unique(names.slice(0, MAX_SUPPLIERS).map((name) => named.get(name)).filter((number): number is string => !!number)),
        suppliersListed: listed.size,
        suppliersWithheld: withheld,
        smeSuitable: suitability.length ? suitability.includes(true) : null,
        procurementMethod: shorten(redactText(tender.procurementMethodDetails), 200).text.replace(/^Other - (?:Not Specified)?$/i, '').replace(/[\s-]+$/, '') || null,
        url: source === 'findATender' ? `https://www.find-tender.service.gov.uk/Notice/${noticeId}` : `https://www.contractsfinder.service.gov.uk/Notice/${guid}`,
        alsoPublishedAt: [],
        ocid: release.ocid ?? '',
        licence: LICENCE,
    };

    // One award is often announced two or three times: transparency notice, award notice, contract details.
    // They share the award number, so the newest one replaces the others. Different awards of one process
    // have different numbers and stay separate. Contract changes and dynamic market updates never merge.
    const ids = (list: { id?: string }[]): string => list.map((entry) => entry.id).filter(Boolean).sort().join();
    const part = kind === 'planning' || kind === 'tender' ? '' : (kind === 'award' && (ids(awards) || ids(contracts))) || noticeId;
    return {
        row,
        searchText: [tender.title, tender.description, ...lots.flatMap((lot) => [lot.title, lot.description])].map(tidy).join('\n'),
        versionKey: [source, release.ocid ?? noticeId, kind, kind === 'planning' ? (own?.noticeType ?? '') : '', part].join('|'),
        crossKey: [kind, squash(titleForMatching(tender.title)), squash(row.buyerName), kind === 'award' ? names.map(squash).sort().join() : ''].join('|'),
    };
}

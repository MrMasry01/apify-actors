import { LOOSE_WORDS, nameKeys, normalise, splitTradingName } from './normalise.js';
import type { NameKeys } from './normalise.js';
import type { Licence, Sponsor } from './register.js';

export type Status = 'licensed' | 'possible' | 'not_found';
export type MatchType = 'exact_name' | 'name_variant' | 'abbreviation' | 'trading_name' | 'related_name' | 'starts_with' | 'shorter_name' | 'similar_spelling' | 'none';

export interface MatchResult {
    status: Status;
    matchType: MatchType;
    confidence: number;
    sponsor: Sponsor | null;
    /** Other register entries that fit about as well. */
    alternatives: Sponsor[];
    alternativeCount: number;
}

interface Entry {
    sponsor: Sponsor;
    keys: NameKeys;
    isTrading: boolean;
}

interface Candidate {
    entry: Entry;
    type: MatchType;
    confidence: number;
}

const MAX_ALTERNATIVES = 5;
/** A short prefix that begins more names than this ("premier", "london") says nothing about identity. */
const MAX_PREFIX_NAMES = 8;

/** Abbreviations that employers use on job boards, each checked against the register by hand. */
const ABBREVIATIONS: Record<string, string> = {
    pwc: 'pricewaterhousecoopers',
    ey: 'ernst and young',
    jlr: 'jaguar land rover',
    tcs: 'tata consultancy services',
};

function push(map: Map<string, Entry[]>, key: string, entry: Entry): void {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(entry);
    else map.set(key, [entry]);
}

/** Similarity from 0 to 1 based on Damerau-Levenshtein (adjacent swaps count as one edit). */
export function similarity(a: string, b: string): number {
    if (a === b) return 1;
    const longest = Math.max(a.length, b.length);
    if (!longest) return 1;
    let beforePrevious: number[] = [];
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, beforePrevious[j - 2]! + 1);
            }
            current.push(best);
        }
        beforePrevious = previous;
        previous = current;
    }
    return 1 - previous[b.length]! / longest;
}

function keepBestPerSponsor(candidates: Candidate[]): Candidate[] {
    const best = new Map<Sponsor, Candidate>();
    for (const candidate of candidates) {
        const known = best.get(candidate.entry.sponsor);
        if (!known || candidate.confidence > known.confidence) best.set(candidate.entry.sponsor, candidate);
    }
    return [...best.values()];
}

export class SponsorMatcher {
    private readonly byCore = new Map<string, Entry[]>();
    private readonly byBrand = new Map<string, Entry[]>();
    private readonly byLoose = new Map<string, Entry[]>();
    private readonly byFirstWord = new Map<string, Entry[]>();
    private readonly byStart = new Map<string, Entry[]>();

    constructor(sponsors: Sponsor[]) {
        for (const sponsor of sponsors) {
            this.add(sponsor, sponsor.organisationName, sponsor.personalNameWithheld);
            if (sponsor.tradingName) this.add(sponsor, sponsor.tradingName, true);
        }
    }

    private add(sponsor: Sponsor, name: string, isTrading: boolean): void {
        const keys = nameKeys(name);
        if (!keys.core) return;
        const entry = { sponsor, keys, isTrading };
        push(this.byCore, keys.core, entry);
        push(this.byBrand, keys.brand, entry);
        push(this.byLoose, keys.loose, entry);
        push(this.byFirstWord, keys.brand.split(' ')[0]!, entry);
        push(this.byStart, keys.brand.replace(/ /g, '').slice(0, 3), entry);
    }

    match(name: string, town?: string | null): MatchResult {
        const { legal, trading } = splitTradingName(name);
        let query = nameKeys(legal);
        let candidates = this.findCandidates(query);
        if (!candidates.length && trading) {
            query = nameKeys(trading);
            candidates = this.findCandidates(query);
        }
        if (!candidates.length) {
            return { status: 'not_found', matchType: 'none', confidence: 0, sponsor: null, alternatives: [], alternativeCount: 0 };
        }

        const wantedTown = town ? normalise(town) : '';
        const townFits = (sponsor: Sponsor): boolean => {
            if (!wantedTown) return false;
            const own = normalise(`${sponsor.townCity} ${sponsor.county}`);
            return ` ${own} `.includes(` ${wantedTown} `) || (!!sponsor.townCity && ` ${wantedTown} `.includes(` ${normalise(sponsor.townCity)} `));
        };
        // The town only breaks ties: licences are often registered at a head office elsewhere.
        const ranked = candidates.sort(
            (a, b) =>
                b.confidence - a.confidence ||
                Number(townFits(b.entry.sponsor)) - Number(townFits(a.entry.sponsor)) ||
                b.entry.sponsor.licences.length - a.entry.sponsor.licences.length ||
                a.entry.keys.core.length - b.entry.keys.core.length ||
                a.entry.sponsor.organisationName.localeCompare(b.entry.sponsor.organisationName),
        );
        const best = ranked[0]!;
        // Unrelated organisations share one-word names ("Wise", "Subway"), so one word alone never proves a licence.
        // It has to come with the legal form that is on the register.
        const words = best.type === 'exact_name' ? query.core : query.brand;
        const isBareWord =
            best.type !== 'abbreviation' && !words.includes(' ') && (!query.legalForm || !best.entry.keys.legalForm);
        const others = [...new Set(ranked.map((c) => c.entry.sponsor))].filter((s) => s !== best.entry.sponsor);
        return {
            status: best.confidence >= 90 && !isBareWord ? 'licensed' : 'possible',
            matchType: best.type,
            confidence: best.confidence,
            sponsor: best.entry.sponsor,
            alternatives: others.slice(0, MAX_ALTERNATIVES),
            alternativeCount: others.length,
        };
    }

    private findCandidates(query: NameKeys): Candidate[] {
        if (!query.core) return [];
        const make = (entries: Entry[] | undefined, type: MatchType, confidence: number, trading = false): Candidate[] =>
            (entries ?? []).filter((entry) => entry.isTrading === trading).map((entry) => ({ entry, type, confidence }));

        // "Acme LLP" and "Acme Ltd" are different legal entities, so a clash is only "possible".
        const withLegalForm = (candidates: Candidate[]): Candidate[] =>
            candidates.map((candidate) => {
                const own = candidate.entry.keys.legalForm;
                if (!query.legalForm || !own) return candidate;
                return { ...candidate, confidence: query.legalForm === own ? candidate.confidence + 5 : 80 };
            });

        let strong = withLegalForm(make(this.byCore.get(query.core), 'exact_name', 95));
        if (!strong.length) strong = withLegalForm(make(this.byBrand.get(query.brand), 'name_variant', 91));
        const longForm = ABBREVIATIONS[query.core];
        if (!strong.length && longForm) {
            const target = nameKeys(longForm);
            strong = make(this.byBrand.get(target.brand), 'abbreviation', 92);
        }

        // Trading names are often shared: a "Shell" or "Boots" entry can be one franchisee, not the brand owner.
        const trading = [
            ...make(this.byCore.get(query.core), 'trading_name', 65, true),
            ...make(this.byBrand.get(query.brand), 'trading_name', 62, true),
        ];
        // Single letters and pure digits are too weak for the looser rules.
        const hasEnoughLetters = query.brand.replace(/[\d ]/g, '').length >= 3;
        const loose = hasEnoughLetters
            ? [...make(this.byLoose.get(query.loose), 'related_name', 78), ...this.findByPrefix(query), ...this.findShorter(query)]
            : [];
        if (strong.length) {
            // A clear match stands, but a longer name can be the real employer ("Wise" / "Wise Payments").
            return keepBestPerSponsor(query.legalForm ? strong : [...strong, ...loose]);
        }
        const weak = keepBestPerSponsor([...loose, ...trading]);
        return weak.length || !hasEnoughLetters ? weak : this.findBySpelling(query);
    }

    private findByPrefix(query: NameKeys): Candidate[] {
        const pool = (this.byFirstWord.get(query.brand.split(' ')[0]!) ?? []).filter((entry) => !entry.isTrading);
        const longer = pool.filter(
            (entry) => entry.keys.brand.startsWith(`${query.brand} `) || entry.keys.core.startsWith(`${query.core} `),
        );
        // "Monzo" -> "Monzo Bank" is useful; "Premier" -> 200 unrelated firms is not.
        if (new Set(longer.map((entry) => entry.keys.brand)).size > MAX_PREFIX_NAMES) return [];
        // Two shared leading words ("Michael Page ...") say more than one ("Reed ...").
        return longer.map((entry) => {
            const specific = query.core.includes(' ') && entry.keys.core.startsWith(`${query.core} `);
            return { entry, type: 'starts_with', confidence: specific ? 80 : 72 };
        });
    }

    /** "Turner & Townsend Project Management" -> "Turner & Townsend". Needs two distinctive words. */
    private findShorter(query: NameKeys): Candidate[] {
        const words = query.brand.split(' ');
        for (let length = words.length - 1; length >= 2; length--) {
            const head = words.slice(0, length);
            const distinctive = head.filter((word) => word.length > 2 && !LOOSE_WORDS.has(word));
            if (distinctive.length < 2) return [];
            const entries = (this.byBrand.get(head.join(' ')) ?? []).filter((entry) => !entry.isTrading);
            if (entries.length) return entries.map((entry) => ({ entry, type: 'shorter_name', confidence: 70 }));
        }
        return [];
    }

    private findBySpelling(query: NameKeys): Candidate[] {
        const text = query.brand.replace(/ /g, '');
        if (text.length < 6) return [];
        const pool = this.byStart.get(text.slice(0, 3)) ?? [];
        const found: Candidate[] = [];
        for (const entry of pool) {
            const other = entry.keys.brand.replace(/ /g, '');
            if (Math.abs(other.length - text.length) > 2) continue;
            // Different numbers mean different companies ("Unit 12" / "Unit 13").
            if (other.replace(/\D/g, '') !== text.replace(/\D/g, '')) continue;
            const score = similarity(text, other);
            if (score >= 0.88) found.push({ entry, type: 'similar_spelling', confidence: Math.round(score * 75) });
        }
        return found;
    }
}

export const isSkilledWorker = (licence: Licence): boolean => /^skilled worker$/i.test(licence.route);

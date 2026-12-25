import type { MatchResult } from './matcher.js';
import { isSkilledWorker } from './matcher.js';
import { normalise } from './normalise.js';
import type { ActorInput, CompanyQuery } from './input.js';
import { REGISTER_PAGE_URL } from './register.js';
import type { RegisterFile, Sponsor } from './register.js';

const LICENCE_NOTE = 'Contains public sector information licensed under the Open Government Licence v3.0.';

const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))];

function describe(sponsor: Sponsor) {
    return {
        organisationName: sponsor.organisationName,
        tradingName: sponsor.tradingName,
        personalNameWithheld: sponsor.personalNameWithheld,
        townCity: sponsor.townCity || null,
        county: sponsor.county || null,
        routes: unique(sponsor.licences.map((licence) => licence.route)),
        ratings: unique(sponsor.licences.map((licence) => licence.rating)),
        workerTypes: unique(sponsor.licences.map((licence) => licence.workerType)),
        hasSkilledWorkerRoute: sponsor.licences.some(isSkilledWorker),
    };
}

const provenance = (file: RegisterFile) => ({
    registerUpdatedAt: file.updatedAt || null,
    sourceUrl: REGISTER_PAGE_URL,
    attribution: LICENCE_NOTE,
});

export function checkRow(query: CompanyQuery, match: MatchResult, file: RegisterFile) {
    const sponsor = match.sponsor
        ? describe(match.sponsor)
        : {
              organisationName: null,
              tradingName: null,
              personalNameWithheld: false,
              townCity: null,
              county: null,
              routes: [],
              ratings: [],
              workerTypes: [],
              hasSkilledWorkerRoute: null,
          };
    return {
        companyQuery: query.name,
        townQuery: query.town,
        status: match.status,
        matchType: match.matchType,
        confidence: match.confidence,
        ...sponsor,
        alternativeCount: match.alternativeCount,
        alternatives: match.alternatives.map((other) => ({
            organisationName: other.organisationName,
            tradingName: other.tradingName,
            townCity: other.townCity || null,
            routes: unique(other.licences.map((licence) => licence.route)),
        })),
        ...provenance(file),
    };
}

export type CheckRow = ReturnType<typeof checkRow>;

export const browseRow = (sponsor: Sponsor, file: RegisterFile) => ({ ...describe(sponsor), ...provenance(file) });

export function passesResultFilter(status: MatchResult['status'], filter: ActorInput['resultFilter']): boolean {
    if (filter === 'all') return true;
    return status === 'licensed' || (filter === 'licensed_or_possible' && status === 'possible');
}

/** Selects register entries for browse mode. Values inside one filter are alternatives; filters combine. */
export function filterSponsors(
    sponsors: Sponsor[],
    filters: Pick<ActorInput, 'nameContains' | 'towns' | 'routes' | 'ratings'>,
): Sponsor[] {
    const names = filters.nameContains.map(normalise).filter(Boolean);
    const towns = filters.towns.map(normalise).filter(Boolean);
    const routes = filters.routes.map((route) => route.toLowerCase());
    const ratings = filters.ratings.map((rating) => rating.toLowerCase());
    const hasWords = (haystack: string, needle: string): boolean => ` ${haystack} `.includes(` ${needle} `);

    return sponsors.filter((sponsor) => {
        if (names.length) {
            const name = normalise(`${sponsor.organisationName} ${sponsor.tradingName ?? ''}`);
            if (!names.some((needle) => hasWords(name, needle))) return false;
        }
        if (towns.length) {
            const place = normalise(sponsor.townCity);
            const county = normalise(sponsor.county);
            if (!towns.some((town) => hasWords(place, town) || hasWords(county, town))) return false;
        }
        if (!routes.length && !ratings.length) return true;
        // Route and rating must hold for the same licence, not for two different ones.
        return sponsor.licences.some(
            (licence) =>
                (!routes.length || routes.includes(licence.route.toLowerCase())) &&
                (!ratings.length || ratings.some((rating) => licence.rating.toLowerCase().startsWith(rating))),
        );
    });
}

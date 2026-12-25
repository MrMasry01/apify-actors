import type { Address } from './types.js';

/** First letter after "UK" or "TL" in NUTS and ITL codes. */
const BY_CODE: Record<string, string> = {
    C: 'North East', D: 'North West', E: 'Yorkshire and the Humber', F: 'East Midlands', G: 'West Midlands', H: 'East of England',
    I: 'London', J: 'South East', K: 'South West', L: 'Wales', M: 'Scotland', N: 'Northern Ireland',
};
export const REGIONS = Object.values(BY_CODE);
export const WIDE_AREAS = ['United Kingdom', 'England'];

/** Postcode areas by the region that holds most of the area. Areas on a border are approximate. */
const POSTCODE_AREAS: Record<string, string> = {
    'North East': 'DH DL NE SR TS',
    'North West': 'BB BL CA CH CW FY L LA M OL PR SK WA WN',
    'Yorkshire and the Humber': 'BD DN HD HG HU HX LS S WF YO',
    'East Midlands': 'DE LE LN NG NN',
    'West Midlands': 'B CV DY HR ST SY TF WR WS WV',
    'East of England': 'AL CB CM CO IP LU NR PE SG SS WD',
    London: 'BR CR E EC EN HA IG KT N NW RM SE SM SW TW UB W WC',
    'South East': 'BN CT DA GU HP ME MK OX PO RG RH SL SO TN',
    'South West': 'BA BH BS DT EX GL PL SN SP TA TQ TR',
    Wales: 'CF LD LL NP SA',
    Scotland: 'AB DD DG EH FK G HS IV KA KW KY ML PA PH TD ZE',
    'Northern Ireland': 'BT',
};
const BY_POSTCODE = new Map(Object.entries(POSTCODE_AREAS).flatMap(([region, areas]) => areas.split(' ').map((area) => [area, region] as const)));

export function regionFromCode(raw: string | undefined): string | null {
    const text = raw?.trim() ?? '';
    const code = /^(?:UK|TL)([A-Z])?/.exec(text);
    if (code && /^(?:UK|TL)[A-Z0-9]{0,3}$/.test(text)) return code[1] ? (BY_CODE[code[1]] ?? null) : 'United Kingdom';
    return [...REGIONS, ...WIDE_AREAS].find((name) => name.toLowerCase() === text.toLowerCase()) ?? null;
}

export function regionFromPostcode(raw: string | undefined): string | null {
    const area = /^\s*([A-Z]{1,2})\d/i.exec(raw ?? '')?.[1]?.toUpperCase();
    return area ? (BY_POSTCODE.get(area) ?? null) : null;
}

export function readRegions(delivery: Address[], buyer: Address | undefined): { regions: string[]; regionSource: 'delivery' | 'postcode' | 'buyer' | null } {
    const unique = (values: (string | null)[]): string[] => [...new Set(values.filter((value) => value !== null))];
    const named = unique(delivery.map((address) => regionFromCode(address.region) ?? (address.region ? null : regionFromCode(address.countryName))));
    if (named.length) return { regions: named, regionSource: 'delivery' };
    const byPostcode = unique(delivery.map((address) => regionFromPostcode(address.postalCode)));
    if (byPostcode.length) return { regions: byPostcode, regionSource: 'postcode' };
    // Work outside the UK must not be shown as the buyer's own region.
    if (delivery.some((address) => address.region || address.countryName)) {
        const countries = unique(delivery.map((address) => address.countryName ?? null));
        return { regions: countries, regionSource: countries.length ? 'delivery' : null };
    }
    const own = regionFromCode(buyer?.region) ?? regionFromPostcode(buyer?.postalCode);
    return { regions: own ? [own] : [], regionSource: own ? 'buyer' : null };
}

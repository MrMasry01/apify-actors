import type { Party } from './types.js';

/** Company endings. Short ones that are also ordinary words only count at the end of the name. */
const COMPANY = new RegExp(
    String.raw`(?:^|[\s(,.])(?:ltd|limt?i?t?ed|llp|plc|inc|incorporated|corporation|corp|company|cic|cio|c\.i\.c|gmbh|b\.v|s\.p\.a|s\.a|llc|pbc|pty|sarl|cyf|cyfyngedig|community interest)(?=$|[\s),.])|\s(?:lp|bv|nv|sa|spa|srl|sas|oy|ab|ag|co|kg|aps)\.?$`,
    'i',
);
/** Trade and public-body words. Words that are also common surnames (Church, Marsh, Farmer...) are left out. */
const TRADE = new RegExp(
    String.raw`\b(?:taxis?|cabs?|cars|private hire|hire|coaches|minibus(?:es)?|buses|travel|transport|transportation|logistics|haulage|couriers?|motors|motorways|commercials|garages?|services?|solutions|consult(?:ing|ancy|ants)|associates|partnership|partners|technolog(?:y|ies)|systems|software|digital|computers?|computing|engineer(?:ing|s)|construction|builders|building|contractors|roofing|plumbing|electrical|heating|scaffolding|landscap(?:es|ing)|grounds maintenance|cleaning|catering|foods|supplies|products|printers|publishing|media|studios?|security|training|coaching|education|educational|learning|schools?|nursery|academy|college|university|universities|architects|architecture|surveyors|solicitors|barristers|chambers|recruitment|insurance|finance|financial|holdings|group|international|enterprises?|industries|industrial|instruments|laborator(?:y|ies)|labs?|network|networks|alliance|consortium|collective|co-?operative|community|foundation|charity|trust|association|society|societies|institute|institution|federation|union|centre|center|museum|library|theatre|clinic|surgery|practice|pharmacy|dental|veterinary|surgeons|healthcare|health|hospital|hospice|housing|homes|authority|council|borough|government|ministry|department|agency|commission|nhs|police|energy|utilities|electric|telecom(?:s|munications)?|aviation|aerospace|defence|marine|robotics|analytics|research|innovations?|developments?|properties|projects?|management|resources|joint venture|citizens advice|uk|gb|europe|ireland)\b`,
    'i',
);
const PERSON_TITLE = /^(?:mr|mrs|ms|miss|mx|dr|prof|professor|sir|rev|reverend|cllr|councillor)\b\.?\s/i;
/** Text such as "see attached list" that buyers type into the supplier field. */
const NOT_A_NAME = /\bwithheld\b|\bsee (?:attach|contracts|notice|list|below|description)|\blist of\b|^(?:various|multiple|several)\b|^(?:n\/?a|tbc|tba|none|not applicable|redacted)$/i;
const TRADING_AS = /\s+\(?\s*(?:t\s*\/\s*as?|ta\/|t\.a\.|trading\s+as)\s*:?\s+/i;
const COMPANY_NUMBER = /^(?:\d{7,8}|[A-Z]{2}\d{6}|R\d{7}|[A-Z]\d{7})$/i;
const REGISTER_SCHEMES = /^(?:GB-(?:CHC|SC|NIC|NHS|UKPRN|GOR|LAE|LAS|PLA|LAN|MPR)|IM-CR|JE-|GG-|IE-CRO)/;

const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const looksLikeOrganisation = (name: string): boolean =>
    COMPANY.test(name) || (!PERSON_TITLE.test(name) && TRADE.test(name));

export interface SupplierName {
    /** Null when the name may belong to a private person. */
    name: string | null;
    companyNumber: string | null;
    /** True when the field holds a remark such as "see attached list", not a supplier. */
    remark: boolean;
}

export function companyNumberOf(party: Party | undefined): string | null {
    for (const id of [party?.identifier, ...(party?.additionalIdentifiers ?? [])]) {
        const number = id?.id?.trim().toUpperCase() ?? '';
        if (!COMPANY_NUMBER.test(number)) continue;
        if (id!.scheme === 'GB-COH' || (!id!.scheme && /^\d{8}$/.test(number))) return number.padStart(8, '0');
    }
    return null;
}

const onOtherRegister = (party: Party | undefined): boolean =>
    [party?.identifier, ...(party?.additionalIdentifiers ?? [])].some((id) => id?.id && REGISTER_SCHEMES.test(id.scheme ?? ''));

/** A sole trader's own name is dropped. "Jane Smith t/a Village Taxis" becomes "Village Taxis". */
export function supplierName(rawName: string, party?: Party): SupplierName {
    const companyNumber = companyNumberOf(party);
    // "Kelly's Cabs (Alan Kelly)": two or three capitalised words in brackets at the end may be the owner.
    let name = tidy(rawName).replace(/\s*\(([A-Z][A-Za-z'’.-]*(?:\s+[A-Z][A-Za-z'’.-]*){1,2})\)$/, (whole, inner: string) =>
        looksLikeOrganisation(inner) ? whole : '',
    );
    name = tidy(name);
    if (!name || NOT_A_NAME.test(name)) return { name: null, companyNumber, remark: true };
    if (/@/.test(name)) return { name: null, companyNumber, remark: false };
    if (COMPANY.test(name) || (companyNumber && !PERSON_TITLE.test(name))) return { name, companyNumber, remark: false };
    const [legal, trading] = name.split(TRADING_AS, 2).map((part) => tidy(part.replace(/\)$/, '')));
    if (trading) {
        if (looksLikeOrganisation(legal!)) return { name, companyNumber, remark: false };
        const shared = trading.toLowerCase().split(/\W+/).some((word) => word.length > 2 && legal!.toLowerCase().split(/\W+/).includes(word));
        return { name: looksLikeOrganisation(trading) || !shared ? trading : null, companyNumber, remark: false };
    }
    return { name: looksLikeOrganisation(name) || onOtherRegister(party) ? name : null, companyNumber, remark: false };
}

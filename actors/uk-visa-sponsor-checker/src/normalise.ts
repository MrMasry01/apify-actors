/** Company-name normalisation. Pure functions, no I/O. */

const LEGAL_FORMS: [RegExp, string][] = [
    [/ public limited company$/, 'plc'],
    [/ community interest company$/, 'cic'],
    [/ limited liability partnership$/, 'llp'],
    [/ (?:limited|ltd)$/, 'ltd'],
    [/ (plc|llp|lp|cic|cio|inc|llc|gmbh|corp|bv|ag|sa|nv|pty)$/, ''],
    [/ incorporated$/, 'inc'],
    [/ corporation$/, 'corp'],
];

/** Words that rarely tell two companies apart; dropping them is still treated as the same business. */
const SAFE_WORDS = new Set(['uk', 'gb', 'the']);
/** Words that can separate sister companies; a match that needs them dropped is only "possible". */
export const LOOSE_WORDS = new Set([
    'group', 'holdings', 'holding', 'international', 'global', 'europe', 'emea', 'services', 'solutions', 'and', 'co', 'company',
]);

export function normalise(raw: string): string {
    return raw
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/['\u2018\u2019`]/g, '')
        // "B.P. plc" -> "bp plc", "a.b.c" -> "abc"
        .replace(/\b(?:[a-z]\.){2,}[a-z]?/g, (m) => m.replace(/\./g, ''))
        .replace(/\bunited kingdom\b/g, 'uk')
        .replace(/\bgreat britain\b/g, 'gb')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\bnational health service\b/g, 'nhs')
        .trim()
        .replace(/\s+/g, ' ');
}

export interface NameKeys {
    /** Normalised name without its legal form. */
    core: string;
    /** Legal form found at the end, e.g. "ltd", or '' when none was written. */
    legalForm: string;
    /** Core without "uk" / "the" style words. */
    brand: string;
    /** Brand without group/holdings/services style words. */
    loose: string;
}

export function nameKeys(raw: string): NameKeys {
    let core = normalise(raw);
    let legalForm = '';
    // Loop: the register contains names such as "CAKE GLORY LTD LTD".
    for (let changed = true; changed; ) {
        changed = false;
        for (const [pattern, label] of LEGAL_FORMS) {
            const match = pattern.exec(core);
            if (match) {
                core = core.slice(0, match.index);
                legalForm ||= label || match[1]!;
                changed = true;
                break;
            }
        }
    }
    const drop = (text: string, words: Set<string>): string => {
        const kept = text.split(' ').filter((word) => !words.has(word));
        return kept.length ? kept.join(' ') : text;
    };
    const brand = drop(core, SAFE_WORDS);
    return { core, legalForm, brand, loose: drop(brand, LOOSE_WORDS) };
}

// The lookahead also accepts the end of the name: the register holds entries that stop at "T/A".
const TRADING_AS = /\s*,?\s*\(?\b(?:t\s*\/\s*as?|trading\s+as|t\.a\.)(?=[\s:\-]|$)[\s:\-]*/i;

/** "Roofoods Ltd t/a Deliveroo" -> { legal: "Roofoods Ltd", trading: "Deliveroo" }. */
export function splitTradingName(raw: string): { legal: string; trading: string | null } {
    const name = raw.replace(/\s+/g, ' ').trim();
    const match = TRADING_AS.exec(name);
    if (!match) return { legal: name, trading: null };
    const clean = (text: string): string => text.replace(/^[\s,(]+|[\s,]+$/g, '').replace(/^([^(]*)\)$/, '$1').trim();
    const legal = clean(name.slice(0, match.index));
    const trading = clean(name.slice(match.index + match[0].length));
    if (!legal) return { legal: trading || name, trading: null };
    return { legal, trading: trading || null };
}

const PERSONAL_TITLE = /^(?:mr|mrs|ms|miss|mx|dr|prof|professor|sir|rev|reverend)\b\.?\s/i;
const ORGANISATION_WORD =
    /\b(?:ltd|limited|plc|llp|lp|cic|cio|inc|llc|gmbh|corp|company|co|partnership|partners|group|holdings|trust|council|university|college|school|academy|church|mosque|temple|charity|foundation|association|society|club|nhs|hospital|surgery|practice|clinic|pharmacy|care|services|solutions|restaurant|hotel|bank|centre|center|international|uk|the|and|&)\b/i;

/**
 * "Jane Example T/A" with nothing after the marker: a sole trader's entry that names no business.
 * Nothing in it can be shown, so the caller withholds it. Names with an organisation word or a
 * digit ("Acme Ltd T/A", "Unit 4 T/A") are left alone.
 */
export function isDanglingSoleTrader(raw: string): boolean {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (!TRADING_AS.test(name)) return false;
    const { legal, trading } = splitTradingName(name);
    return trading === null && !ORGANISATION_WORD.test(legal) && !/\d/.test(legal);
}

/**
 * Sole traders appear in the register under their own name. That is personal data, which the
 * Open Government Licence does not cover, so this Actor tries not to return or match it.
 * This is a rule of thumb: a plain name without a title or trading name is not recognised.
 */
export function looksLikeIndividual(legalName: string, hasTradingName: boolean): boolean {
    // "Dr Martens Airwair Limited" is a company; "Dr Jane Doe" is not.
    if (/\b(?:ltd|limited|plc|llp|cic|inc|llc)\b/i.test(legalName)) return false;
    if (PERSONAL_TITLE.test(legalName)) return true;
    if (!hasTradingName || ORGANISATION_WORD.test(legalName)) return false;
    return /^[\p{L}.'\u2019-]+(?:\s+[\p{L}.'\u2019-]+){1,4}$/u.test(legalName);
}

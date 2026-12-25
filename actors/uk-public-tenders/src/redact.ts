const EMAIL = /[\w.+'-]+\s?@\s?[\w-]+(?:\.[\w-]+)+/;
/** UK-style numbers: +44 or a leading 0, then at least nine more digits with spaces, dots, dashes or brackets. Not a time or date. */
const PHONE = /(?<![\w/:.-])(?!\d{2,4}\s\d{4}-\d{2}-\d{2})(?!(?:\d{2,4}\s)?\d{1,2}[-.]\d{1,2}[-.]\d{2,4}(?!\d))(?:\+\s?\d{1,3}|\(?0)(?:[\s().-]{0,2}\d){9,12}(?![\w/-])/;
const NAME = String.raw`[A-Z][a-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+){1,2}`;
const TITLED = new RegExp(String.raw`\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Professor|Cllr|Rev)\b\.?(?:\s+(?:[A-Z]\.|[A-Z][A-Za-z'’-]*)){1,3}`);
const CONTACT = new RegExp(
    String.raw`\b(?:[Cc]ontact(?:ing|\s+(?:name|person|officer))?|[Ee]mail(?:ing)?|[Tt]elephone|[Aa]ttention\s+of|FAO|[Ll]ead\s+officer|[Bb]uyer|[Pp]rocurement\s+(?:lead|officer|manager))\s*(?::|-|is|to)?\s*${NAME}`,
);

const PERSONAL = [EMAIL, PHONE, TITLED, CONTACT];

export const hasPersonalDetails = (text: string): boolean => PERSONAL.some((pattern) => pattern.test(text));

export const tidy = (text: string | undefined): string => (text ?? '').replace(/<[^>]{1,200}>/g, ' ').replace(/\s+/g, ' ').trim();

const ENTITIES: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£', euro: '€', ndash: '–', mdash: '—',
    lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', hellip: '…',
};

/** Turns HTML codes such as &apos; &amp; &#39; and &#x27; into characters. Unknown codes stay as they are. */
export const decodeEntities = (text: string): string => text.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-zA-Z]{2,6}));/g, (whole: string, decimal?: string, hex?: string, name?: string) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : whole;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    const printable = code >= 32 && code <= 0x10ffff && !(code >= 127 && code < 160) && !(code >= 0xd800 && code <= 0xdfff);
    return printable || code === 9 || code === 10 || code === 13 ? String.fromCodePoint(code) : whole;
});

/** Like tidy, for decoded text: only real tags go, so "<5 and >3" stays. */
const tidyDecoded = (text: string): string => text.replace(/<\/?[a-z][^>]{0,199}>/gi, ' ').replace(/\s+/g, ' ').trim();

const SENTENCE_END = /(?<=[.!?;])(?<!\b(?:Mr|Mrs|Ms|Dr|Prof|Cllr|Rev|[A-Z])\.)\s+(?=[A-Z(0-9•*-])/;
/** A line that is only two or three capitalised words: a name, or a short heading. */
const BARE_NAME = /^(?:[•*-]\s*)?\p{Lu}[\p{L}'’-]*\.?(?:\s+\p{Lu}[\p{L}'’-]*\.?){1,2}[,;:]?$/u;

/**
 * Removes every sentence or line with an email address, phone number, titled person or "contact Jane Smith".
 * The whole sentence goes, because the name usually stands next to the address. A line that is only two or
 * three capitalised words goes too when something was removed from the line before or after it.
 */
export function redactText(raw: string | undefined): string {
    const lines = decodeEntities(raw ?? '').replace(/<br\s*\/?>/gi, '\n').split(/[\r\n]+/).filter((line) => tidyDecoded(line)).map((line) => line.split(SENTENCE_END));
    const cut = lines.map((pieces) => pieces.some(hasPersonalDetails));
    const kept = lines.map((pieces, index) => {
        if ((cut[index - 1] || cut[index + 1]) && BARE_NAME.test(tidyDecoded(pieces.join(' ')))) return '';
        return pieces.filter((piece) => !hasPersonalDetails(piece)).join(' ');
    });
    return tidyDecoded(kept.join(' '));
}

const cutPersonalParts = (title: string): string =>
    [EMAIL, PHONE, TITLED].reduce((text, pattern) => text.replace(new RegExp(pattern.source, `${pattern.flags}g`), '[removed]'), title);

/** A title is kept, only the personal part is cut out. */
export const redactTitle = (raw: string | undefined): string => cutPersonalParts(tidyDecoded(decodeEntities(raw ?? '')));

/** The title as it is compared between the two services, with HTML codes left as they came. */
export const titleForMatching = (raw: string | undefined): string => cutPersonalParts(tidy(raw));

export function shorten(text: string, max: number): { text: string; shortened: boolean } {
    if (text.length <= max) return { text, shortened: false };
    const cut = text.slice(0, max);
    return { text: `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40))}…`, shortened: true };
}

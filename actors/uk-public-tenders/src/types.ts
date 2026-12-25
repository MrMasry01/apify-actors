export type SourceId = 'findATender' | 'contractsFinder';
export type NoticeKind = 'planning' | 'tender' | 'award' | 'other';

export const SOURCE_NAMES: Record<SourceId, string> = {
    findATender: 'Find a Tender',
    contractsFinder: 'Contracts Finder',
};

/** One saved row. */
export interface NoticeRow {
    noticeId: string;
    source: string;
    noticeType: NoticeKind;
    noticeTypeDetail: string | null;
    status: string;
    title: string;
    description: string | null;
    descriptionShortened: boolean;
    buyerName: string | null;
    cpvCodes: string[];
    cpvDescriptions: string[];
    category: string | null;
    regions: string[];
    regionSource: 'delivery' | 'postcode' | 'buyer' | null;
    value: number | null;
    valueMin: number | null;
    currency: string | null;
    valueBasis: 'awarded' | 'estimated' | null;
    valueIncludesVat: boolean | null;
    publishedAt: string;
    deadline: string | null;
    awardDate: string | null;
    contractStart: string | null;
    contractEnd: string | null;
    contractEndWithExtensions: string | null;
    supplierNames: string[];
    supplierCompanyNumbers: string[];
    suppliersListed: number;
    suppliersWithheld: number;
    smeSuitable: boolean | null;
    procurementMethod: string | null;
    url: string;
    alsoPublishedAt: string[];
    ocid: string;
    licence: string;
}

/** The parts of an OCDS release that are read. Everything is optional: publishers leave fields out. */
export interface Release {
    ocid?: string;
    id?: string;
    date?: string;
    tag?: string[];
    buyer?: { id?: string; name?: string };
    parties?: Party[];
    planning?: { documents?: Doc[]; milestones?: { dueDate?: string }[] };
    tender?: Tender;
    awards?: Award[];
    contracts?: Contract[];
}
export interface Doc { id?: string; noticeType?: string; documentType?: string; description?: string; url?: string }
export interface Value { amount?: number; amountGross?: number; currency?: string }
export interface Period { startDate?: string; endDate?: string; maxExtentDate?: string }
export interface Classification { scheme?: string; id?: string; description?: string }
export interface Address { region?: string; countryName?: string; postalCode?: string }
export interface OcdsItem { classification?: Classification; additionalClassifications?: Classification[]; deliveryAddresses?: Address[] }
export interface Lot { title?: string; description?: string; status?: string; value?: Value; contractPeriod?: Period; suitability?: { sme?: boolean } }
export interface Tender {
    title?: string; description?: string; status?: string; classification?: Classification;
    additionalClassifications?: Classification[]; items?: OcdsItem[]; lots?: Lot[]; value?: Value; minValue?: Value;
    tenderPeriod?: Period; contractPeriod?: Period; expressionOfInterestDeadline?: string;
    suitability?: { sme?: boolean }; mainProcurementCategory?: string; procurementMethodDetails?: string; documents?: Doc[];
}
export interface Supplier { id?: string; name?: string }
export interface Award {
    id?: string; date?: string; status?: string; value?: Value; suppliers?: Supplier[]; relatedLots?: string[];
    items?: OcdsItem[]; contractPeriod?: Period; documents?: Doc[]; mainProcurementCategory?: string;
}
export interface Contract { id?: string; awardID?: string; value?: Value; dateSigned?: string; period?: Period; documents?: Doc[]; items?: OcdsItem[] }
export interface Party {
    id?: string; name?: string; roles?: string[]; address?: Address;
    identifier?: { scheme?: string; id?: string }; additionalIdentifiers?: { scheme?: string; id?: string }[];
}

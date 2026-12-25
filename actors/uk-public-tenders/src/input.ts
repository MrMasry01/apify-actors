import { REGIONS } from './regions.js';
import type { NoticeKind, SourceId } from './types.js';

export class InputError extends Error {}

export type RawInput = Record<string, unknown>;

export interface SearchInput {
    keywords: RegExp | null;
    excludeKeywords: RegExp | null;
    cpvPrefixes: string[];
    buyers: string[];
    regions: string[];
    includeWideAreas: boolean;
    noticeTypes: NoticeKind[];
    openOnly: boolean;
    minValue: number | null;
    maxValue: number | null;
    includeUnknownValue: boolean;
    contractEndsFrom: string | null;
    contractEndsTo: string | null;
    sources: SourceId[];
    maxItems: number;
    window: Window;
}

/** Both services read and return times in UK local time, written without an offset. */
export interface Window { from: string; to: string }

export const MAX_WINDOW_DAYS = 92;
const DAY = 86_400_000;
const KINDS: NoticeKind[] = ['planning', 'tender', 'award', 'other'];
const SOURCES: SourceId[] = ['findATender', 'contractsFinder'];

/** "2026-07-01T13:00:00" for 12:00 UTC on that day. */
export function ukLocal(date: Date): string {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).format(date).replace(' ', 'T');
}

const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function text(raw: RawInput, field: string): string | null {
    const value = raw[field];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new InputError(`"${field}" must be text.`);
    return value.trim() || null;
}

function list(raw: RawInput, field: string): string[] {
    const value = raw[field] ?? [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new InputError(`"${field}" must be a list of texts.`);
    return [...new Set((value as string[]).map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean))];
}

function choice<T extends string>(raw: RawInput, field: string, allowed: readonly T[]): T[] {
    const values = list(raw, field);
    const wrong = values.filter((value) => !allowed.includes(value as T));
    if (wrong.length) throw new InputError(`"${field}" has unknown value(s): ${wrong.join(', ')}. Use: ${allowed.join(', ')}.`);
    return values as T[];
}

function flag(raw: RawInput, field: string, fallback: boolean): boolean {
    const value = raw[field] ?? fallback;
    if (typeof value !== 'boolean') throw new InputError(`"${field}" must be true or false.`);
    return value;
}

function number(raw: RawInput, field: string, min: number, max: number, whole = true): number | null {
    const value = raw[field];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || (whole && !Number.isInteger(value)) || value < min || value > max) {
        throw new InputError(`"${field}" must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}.`);
    }
    return value;
}

function dateOnly(raw: RawInput, field: string): string | null {
    const value = text(raw, field);
    if (value === null) return null;
    const time = Date.parse(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
        throw new InputError(`"${field}" must be a real date written as YYYY-MM-DD, for example 2026-12-01. Received "${value}".`);
    }
    return value;
}

/** Whole words, any case. A star at the end matches the start of a word: "clean*". */
export function keywordPattern(words: string[]): RegExp | null {
    const parts = words.map((word) => {
        const open = word.endsWith('*');
        const body = word.replace(/\*+$/, '').trim();
        if (!/[\p{L}\p{N}]/u.test(body)) throw new InputError(`"${word}" is not a usable keyword.`);
        return body.split(' ').map((piece) => piece.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')).join('\\s+') + (open ? '' : '(?![\\p{L}\\p{N}])');
    });
    return parts.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})`, 'iu') : null;
}

/** "72000000" and "72000000-5" stand for every code that starts with 72. */
export function cpvPrefix(raw: string): string {
    const digits = raw.replace(/-\d$/, '').replace(/\s/g, '');
    if (!/^\d{2,8}$/.test(digits)) throw new InputError(`"${raw}" is not a CPV code. Use 2 to 8 digits, for example 72000000 or 722.`);
    const prefix = digits.replace(/0+$/, '');
    return prefix.length < 2 ? digits.slice(0, 2) : prefix;
}

function readWindow(raw: RawInput, now: Date): Window {
    const from = dateOnly(raw, 'publishedFrom');
    const to = dateOnly(raw, 'publishedTo');
    const days = number(raw, 'publishedWithinDays', 1, MAX_WINDOW_DAYS) ?? 7;
    const wholeDays = flag(raw, 'wholeDaysOnly', false);
    const current = ukLocal(now);
    const today = current.slice(0, 10);
    if (from || to) {
        if (!from) throw new InputError('Set "publishedFrom" too when you use "publishedTo".');
        if (to && to < from) throw new InputError('"publishedTo" is before "publishedFrom".');
        if (from > today) throw new InputError('"publishedFrom" is in the future.');
        const last = to && to < today ? to : today;
        if ((Date.parse(last) - Date.parse(from)) / DAY + 1 > MAX_WINDOW_DAYS) {
            throw new InputError(`The published window is longer than ${MAX_WINDOW_DAYS} days. Split it into several runs.`);
        }
        return { from: `${from}T00:00:00`, to: last === today ? current : `${last}T23:59:59` };
    }
    if (wholeDays) return { from: `${addDays(today, -days)}T00:00:00`, to: `${addDays(today, -1)}T23:59:59` };
    return { from: ukLocal(new Date(now.getTime() - days * DAY)), to: current };
}

export function parseInput(raw: RawInput | null, now = new Date()): SearchInput {
    const input = raw ?? {};
    const minValue = number(input, 'minValue', 0, 1e12, false);
    const maxValue = number(input, 'maxValue', 0, 1e12, false);
    if (minValue !== null && maxValue !== null && minValue > maxValue) throw new InputError('"minValue" is higher than "maxValue".');
    const contractEndsFrom = dateOnly(input, 'contractEndsFrom');
    const contractEndsTo = dateOnly(input, 'contractEndsTo');
    if (contractEndsFrom && contractEndsTo && contractEndsFrom > contractEndsTo) throw new InputError('"contractEndsTo" is before "contractEndsFrom".');
    const openOnly = flag(input, 'openOnly', false);
    const noticeTypes = input.noticeTypes === undefined ? (['tender'] as NoticeKind[]) : choice(input, 'noticeTypes', KINDS);
    if (openOnly && noticeTypes.length && !noticeTypes.includes('tender')) {
        throw new InputError('"openOnly" keeps open tenders only. Add "tender" to "noticeTypes" or switch "openOnly" off.');
    }
    const sources = choice(input, 'sources', SOURCES);
    return {
        keywords: keywordPattern(list(input, 'keywords')),
        excludeKeywords: keywordPattern(list(input, 'excludeKeywords')),
        cpvPrefixes: list(input, 'cpvCodes').map(cpvPrefix),
        buyers: list(input, 'buyers').map((buyer) => buyer.toLowerCase()),
        regions: choice(input, 'regions', REGIONS),
        includeWideAreas: flag(input, 'includeWideAreas', true),
        noticeTypes,
        openOnly,
        minValue,
        maxValue,
        includeUnknownValue: flag(input, 'includeUnknownValue', false),
        contractEndsFrom,
        contractEndsTo,
        sources: sources.length ? sources : SOURCES,
        maxItems: number(input, 'maxItems', 1, 50_000) ?? 100,
        window: readWindow(input, now),
    };
}

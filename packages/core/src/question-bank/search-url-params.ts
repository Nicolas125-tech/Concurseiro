import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import {
  QUESTION_ANSWER_STATUSES,
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  type QuestionAnswerStatus,
} from './question-bank.types';
import {
  QUESTION_SEARCH_MAX_PAGE_SIZE,
  QUESTION_SEARCH_MAX_QUERY_LENGTH,
  QUESTION_SEARCH_MIN_PAGE_SIZE,
  decodeQuestionSearchCursor,
} from './local-question-search.engine';
import { normalizeTaxonomyToken, resolveTaxonomyKeys } from './taxonomy-normalizer';

const STRICT_YEAR_REGEX = /^\d{4}$/;
const STRICT_INT_REGEX = /^\d{1,3}$/;
const ANSWER_STATUS_SET: ReadonlySet<string> = new Set(QUESTION_ANSWER_STATUSES);
const MAX_MULTI_VALUES = 20;
const MAX_ID_LENGTH = 160;

export interface QuestionSearchUrlState {
  readonly query: string;
  readonly boardKeys: readonly string[];
  readonly agencyKeys: readonly string[];
  readonly roleKeys: readonly string[];
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly subjectIds: readonly string[];
  readonly topicIds: readonly string[];
  readonly answerStatuses: readonly QuestionAnswerStatus[];
  readonly cursor: string | null;
  readonly pageSize?: number;
}

export type YearRangeValidationResult =
  | {
      readonly ok: true;
      readonly yearFrom?: number;
      readonly yearTo?: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

function safeDecodeQueryComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, '%20'));
  } catch {
    return '';
  }
}

function parseQueryMap(rawSearch: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const cleaned = rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch;
  if (!cleaned) {
    return map;
  }
  const pairs = cleaned.split('&');
  for (const pair of pairs) {
    if (!pair) {
      continue;
    }
    const eqIdx = pair.indexOf('=');
    const rawKey = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : pair.slice(eqIdx + 1);
    const key = safeDecodeQueryComponent(rawKey);
    if (!key) {
      continue;
    }
    const val = safeDecodeQueryComponent(rawVal);
    const existing = map.get(key);
    if (existing) {
      existing.push(val);
    } else {
      map.set(key, [val]);
    }
  }
  return map;
}

function getFirstParam(map: ReadonlyMap<string, readonly string[]>, key: string): string | null {
  const list = map.get(key);
  return list && list.length > 0 ? (list[0] ?? null) : null;
}

function parseStrictYear(raw: string | null): number | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!STRICT_YEAR_REGEX.test(trimmed)) {
    return undefined;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < QUESTION_MIN_YEAR || parsed > QUESTION_MAX_YEAR) {
    return undefined;
  }
  return parsed;
}

function parseListParam(
  map: ReadonlyMap<string, readonly string[]>,
  key: string,
  normalize: (raw: string) => string,
): string[] {
  const values = map.get(key) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    for (const part of raw.split(',')) {
      if (out.length >= MAX_MULTI_VALUES) {
        return out;
      }
      const normalized = normalize(part);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    }
  }
  return out;
}

function normalizeSafeId(raw: string): string {
  const cleaned = stripControlChars(raw).trim();
  if (!cleaned || cleaned.length > MAX_ID_LENGTH) {
    return '';
  }
  return cleaned;
}

function normalizeBoardKey(raw: string): string {
  const token = normalizeTaxonomyToken(raw);
  if (!token) {
    return '';
  }
  return resolveTaxonomyKeys({ board: token, agency: 'x', role: 'x', year: 2025 }).boardKey;
}

function normalizeAgencyKey(raw: string): string {
  const token = normalizeTaxonomyToken(raw);
  if (!token) {
    return '';
  }
  return resolveTaxonomyKeys({ board: 'x', agency: token, role: 'x', year: 2025 }).agencyKey;
}

export function parseQuestionSearchParams(rawSearch: string): QuestionSearchUrlState {
  const map = parseQueryMap(rawSearch);

  const rawQuery = getFirstParam(map, 'q') ?? '';
  const query = stripControlChars(rawQuery).slice(0, QUESTION_SEARCH_MAX_QUERY_LENGTH).trim();

  const boardKeys = parseListParam(map, 'board', normalizeBoardKey);
  const agencyKeys = parseListParam(map, 'agency', normalizeAgencyKey);
  const roleKeys = parseListParam(map, 'role', normalizeTaxonomyToken);
  const subjectIds = parseListParam(map, 'subject', normalizeSafeId);
  const topicIds = parseListParam(map, 'topic', normalizeSafeId);

  const rawStatuses = parseListParam(map, 'status', (value) => value.trim().toLowerCase());
  const answerStatuses: QuestionAnswerStatus[] = [];
  for (const status of rawStatuses) {
    if (ANSWER_STATUS_SET.has(status)) {
      answerStatuses.push(status as QuestionAnswerStatus);
    }
  }

  let yearFrom = parseStrictYear(getFirstParam(map, 'yearFrom'));
  let yearTo = parseStrictYear(getFirstParam(map, 'yearTo'));
  const singleYear = parseStrictYear(getFirstParam(map, 'year'));
  if (yearFrom === undefined && yearTo === undefined && singleYear !== undefined) {
    yearFrom = singleYear;
    yearTo = singleYear;
  }
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
    yearFrom = undefined;
    yearTo = undefined;
  }

  const rawCursor = getFirstParam(map, 'cursor');
  const cursor = decodeQuestionSearchCursor(rawCursor) ? rawCursor!.trim() : null;

  const rawPageSize = getFirstParam(map, 'pageSize')?.trim() ?? '';
  let pageSize: number | undefined;
  if (STRICT_INT_REGEX.test(rawPageSize)) {
    const parsedSize = Number.parseInt(rawPageSize, 10);
    if (Number.isInteger(parsedSize)) {
      pageSize = Math.min(
        QUESTION_SEARCH_MAX_PAGE_SIZE,
        Math.max(QUESTION_SEARCH_MIN_PAGE_SIZE, parsedSize),
      );
    }
  }

  return {
    query,
    boardKeys,
    agencyKeys,
    roleKeys,
    ...(yearFrom !== undefined ? { yearFrom } : {}),
    ...(yearTo !== undefined ? { yearTo } : {}),
    subjectIds,
    topicIds,
    answerStatuses,
    cursor,
    ...(pageSize !== undefined ? { pageSize } : {}),
  };
}

export function serializeQuestionSearchParams(state: QuestionSearchUrlState): string {
  const entries: string[] = [];
  const push = (key: string, value: string) => {
    entries.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  };

  const cleanQuery = stripControlChars(state.query).slice(0, QUESTION_SEARCH_MAX_QUERY_LENGTH).trim();
  if (cleanQuery) {
    push('q', cleanQuery);
  }
  if (state.boardKeys.length > 0) {
    push('board', state.boardKeys.join(','));
  }
  if (state.agencyKeys.length > 0) {
    push('agency', state.agencyKeys.join(','));
  }
  if (state.roleKeys.length > 0) {
    push('role', state.roleKeys.join(','));
  }
  if (state.yearFrom !== undefined) {
    push('yearFrom', String(state.yearFrom));
  }
  if (state.yearTo !== undefined) {
    push('yearTo', String(state.yearTo));
  }
  if (state.subjectIds.length > 0) {
    push('subject', state.subjectIds.join(','));
  }
  if (state.topicIds.length > 0) {
    push('topic', state.topicIds.join(','));
  }
  if (state.answerStatuses.length > 0) {
    push('status', state.answerStatuses.join(','));
  }
  if (state.cursor && decodeQuestionSearchCursor(state.cursor)) {
    push('cursor', state.cursor.trim());
  }
  if (state.pageSize !== undefined) {
    push(
      'pageSize',
      String(
        Math.min(
          QUESTION_SEARCH_MAX_PAGE_SIZE,
          Math.max(QUESTION_SEARCH_MIN_PAGE_SIZE, Math.trunc(state.pageSize)),
        ),
      ),
    );
  }
  return entries.join('&');
}

export function validateQuestionSearchYearRange(
  yearFromRaw: string,
  yearToRaw: string,
): YearRangeValidationResult {
  const fromTrimmed = yearFromRaw.trim();
  const toTrimmed = yearToRaw.trim();

  let yearFrom: number | undefined;
  let yearTo: number | undefined;

  if (fromTrimmed.length > 0) {
    if (!STRICT_YEAR_REGEX.test(fromTrimmed)) {
      return {
        ok: false,
        message: `Informe um ano inicial válido entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      };
    }
    yearFrom = Number.parseInt(fromTrimmed, 10);
    if (yearFrom < QUESTION_MIN_YEAR || yearFrom > QUESTION_MAX_YEAR) {
      return {
        ok: false,
        message: `Informe um ano inicial entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      };
    }
  }

  if (toTrimmed.length > 0) {
    if (!STRICT_YEAR_REGEX.test(toTrimmed)) {
      return {
        ok: false,
        message: `Informe um ano final válido entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      };
    }
    yearTo = Number.parseInt(toTrimmed, 10);
    if (yearTo < QUESTION_MIN_YEAR || yearTo > QUESTION_MAX_YEAR) {
      return {
        ok: false,
        message: `Informe um ano final entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      };
    }
  }

  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
    return {
      ok: false,
      message: 'O ano inicial deve ser menor ou igual ao ano final.',
    };
  }

  return {
    ok: true,
    ...(yearFrom !== undefined ? { yearFrom } : {}),
    ...(yearTo !== undefined ? { yearTo } : {}),
  };
}

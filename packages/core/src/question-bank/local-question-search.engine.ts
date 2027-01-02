import type {
  AccountId,
  EntityId,
  QuestionSearchFacetItem,
  QuestionSearchFacets,
  QuestionSearchQuery,
  QuestionSearchResult,
  QuestionSearchYearFacet,
} from '../ports';
import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import {
  QUESTION_ANSWER_STATUSES,
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  type ExamPackage,
  type Question,
  type QuestionAnswerStatus,
} from './question-bank.types';
import {
  containsForbiddenPrototypeKey,
  normalizeTaxonomyToken,
  resolveTaxonomyKeys,
} from './taxonomy-normalizer';
import type { TaxonomyAlias } from './taxonomy.types';

export const QUESTION_SEARCH_MAX_QUERY_LENGTH = 160;
export const QUESTION_SEARCH_MIN_PAGE_SIZE = 10;
export const QUESTION_SEARCH_MAX_PAGE_SIZE = 50;
export const QUESTION_SEARCH_DEFAULT_PAGE_SIZE = 20;

const MAX_CURSOR_LENGTH = 512;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const ALPHANUM_WORD_REGEX = /[a-z0-9]+/g;
const ANSWER_STATUS_SET: ReadonlySet<string> = new Set(QUESTION_ANSWER_STATUSES);

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL_LOOKUP = new Map<string, number>(
  Array.from(BASE64URL_ALPHABET, (ch, idx) => [ch, idx]),
);

export class QuestionSearchValidationError extends Error {
  readonly code = 'INVALID_SEARCH_FILTER';

  constructor(message: string) {
    super(message);
    this.name = 'QuestionSearchValidationError';
  }
}

export interface LocalQuestionSearchIndexInput {
  readonly accountId: AccountId;
  readonly questions: readonly Question[];
  readonly packages?: readonly ExamPackage[];
  readonly aliases?: readonly TaxonomyAlias[];
}

export interface LocalQuestionSearchIndex {
  search(query: QuestionSearchQuery): QuestionSearchResult;
}

interface IndexedQuestionDoc {
  readonly question: Question;
  readonly packageEnabled: boolean;
  readonly boardKey: string;
  readonly boardLabel: string;
  readonly agencyKey: string;
  readonly agencyLabel: string;
  readonly roleKey: string;
  readonly roleLabel: string;
  readonly searchableText: string;
}

interface DecodedCursor {
  readonly u: string;
  readonly i: string;
}

function getPerformanceNow(): (() => number) | undefined {
  const perf = (globalThis as unknown as { readonly performance?: { readonly now?: () => number } })
    .performance;
  return typeof perf?.now === 'function' ? () => perf.now!() : undefined;
}

function nowMs(): number {
  const perfNow = getPerformanceNow();
  return perfNow ? perfNow() : Date.now();
}

export function normalizeSearchText(raw: string): string {
  return stripControlChars(raw)
    .slice(0, QUESTION_SEARCH_MAX_QUERY_LENGTH)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDocText(raw: string): string {
  return stripControlChars(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function encodeUtf8Bytes(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8Bytes(bytes: Uint8Array): string | null {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i]!;
    if (b0 <= 0x7f) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const b1 = bytes[i + 1]!;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const b1 = bytes[i + 1]!;
      const b2 = bytes[i + 2]!;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const b1 = bytes[i + 1]!;
      const b2 = bytes[i + 2]!;
      const b3 = bytes[i + 3]!;
      const cp =
        ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
      i += 4;
    } else {
      return null;
    }
  }
  return out;
}

function encodeBase64Url(json: string): string {
  const bytes = encodeUtf8Bytes(json);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64URL_ALPHABET[(triple >> 18) & 0x3f]!;
    out += BASE64URL_ALPHABET[(triple >> 12) & 0x3f]!;
    if (has1) {
      out += BASE64URL_ALPHABET[(triple >> 6) & 0x3f]!;
    }
    if (has2) {
      out += BASE64URL_ALPHABET[triple & 0x3f]!;
    }
  }
  return out;
}

function decodeBase64Url(token: string): string | null {
  if (!token || token.length > MAX_CURSOR_LENGTH || !BASE64URL_REGEX.test(token)) {
    return null;
  }
  const rem = token.length % 4;
  if (rem === 1) {
    return null;
  }
  const bytes: number[] = [];
  for (let i = 0; i < token.length; i += 4) {
    const c0 = BASE64URL_LOOKUP.get(token[i]!);
    const c1 = BASE64URL_LOOKUP.get(token[i + 1]!);
    const c2 = i + 2 < token.length ? BASE64URL_LOOKUP.get(token[i + 2]!) : undefined;
    const c3 = i + 3 < token.length ? BASE64URL_LOOKUP.get(token[i + 3]!) : undefined;
    if (c0 === undefined || c1 === undefined) {
      return null;
    }
    const triple = (c0 << 18) | (c1 << 12) | ((c2 ?? 0) << 6) | (c3 ?? 0);
    bytes.push((triple >> 16) & 0xff);
    if (c2 !== undefined) {
      bytes.push((triple >> 8) & 0xff);
    }
    if (c3 !== undefined) {
      bytes.push(triple & 0xff);
    }
  }
  return decodeUtf8Bytes(new Uint8Array(bytes));
}

export function encodeQuestionSearchCursor(updatedAt: string, id: EntityId): string {
  return encodeBase64Url(JSON.stringify({ v: 1, u: updatedAt, i: id }));
}

export function decodeQuestionSearchCursor(raw: string | null | undefined): DecodedCursor | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const decoded = decodeBase64Url(trimmed);
  if (!decoded) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      containsForbiddenPrototypeKey(parsed)
    ) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    if (
      rec.v !== 1 ||
      typeof rec.u !== 'string' ||
      rec.u.length === 0 ||
      rec.u.length > 64 ||
      typeof rec.i !== 'string' ||
      rec.i.length === 0 ||
      rec.i.length > 200
    ) {
      return null;
    }
    return { u: rec.u, i: rec.i };
  } catch {
    return null;
  }
}

function compareDocsDesc(a: Question, b: Question): number {
  const byTime = b.updatedAt.localeCompare(a.updatedAt);
  if (byTime !== 0) {
    return byTime;
  }
  return b.id.localeCompare(a.id);
}

function isAfterCursor(question: Question, cursor: DecodedCursor): boolean {
  const byTime = cursor.u.localeCompare(question.updatedAt);
  if (byTime !== 0) {
    return byTime > 0;
  }
  return cursor.i.localeCompare(question.id) > 0;
}

function extractIndexKeys(text: string): string[] {
  const keys = new Set<string>();
  const words = text.match(ALPHANUM_WORD_REGEX);
  if (!words) {
    return [];
  }
  for (const word of words) {
    if (word.length === 2) {
      keys.add(word);
      continue;
    }
    if (word.length >= 3) {
      for (let i = 0; i <= word.length - 3; i += 1) {
        keys.add(word.slice(i, i + 3));
      }
    }
  }
  return Array.from(keys);
}

function extractQueryIndexKeys(terms: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const term of terms) {
    const words = term.match(ALPHANUM_WORD_REGEX);
    if (!words) {
      continue;
    }
    for (const word of words) {
      if (word.length === 2) {
        keys.add(word);
      } else if (word.length >= 3) {
        // Amostra trigrams espaçados reduz interseções redundantes sem perder precisão.
        for (let i = 0; i <= word.length - 3; i += 1) {
          keys.add(word.slice(i, i + 3));
        }
      }
    }
  }
  return Array.from(keys);
}

function validateYearFilters(yearFrom?: number, yearTo?: number): void {
  if (yearFrom !== undefined) {
    if (!Number.isInteger(yearFrom) || yearFrom < QUESTION_MIN_YEAR || yearFrom > QUESTION_MAX_YEAR) {
      throw new QuestionSearchValidationError(
        `Ano inicial inválido. Informe um valor entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      );
    }
  }
  if (yearTo !== undefined) {
    if (!Number.isInteger(yearTo) || yearTo < QUESTION_MIN_YEAR || yearTo > QUESTION_MAX_YEAR) {
      throw new QuestionSearchValidationError(
        `Ano final inválido. Informe um valor entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      );
    }
  }
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
    throw new QuestionSearchValidationError(
      'O ano inicial deve ser menor ou igual ao ano final.',
    );
  }
}

function clampPageSize(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return QUESTION_SEARCH_DEFAULT_PAGE_SIZE;
  }
  const int = Math.trunc(raw);
  if (int < QUESTION_SEARCH_MIN_PAGE_SIZE) {
    return QUESTION_SEARCH_MIN_PAGE_SIZE;
  }
  if (int > QUESTION_SEARCH_MAX_PAGE_SIZE) {
    return QUESTION_SEARCH_MAX_PAGE_SIZE;
  }
  return int;
}

function normalizeFilterKeys(
  raw: readonly string[] | undefined,
  dimension: 'board' | 'agency' | 'role',
  aliases: readonly TaxonomyAlias[] | undefined,
  accountId: AccountId,
): Set<string> | null {
  if (!raw || raw.length === 0) {
    return null;
  }
  const out = new Set<string>();
  const aliasOptions = aliases ? { accountId, aliases } : { accountId };
  for (const item of raw) {
    const token = normalizeTaxonomyToken(item);
    if (!token) {
      continue;
    }
    if (dimension === 'board') {
      out.add(
        resolveTaxonomyKeys({ board: token, agency: 'x', role: 'x', year: 2025 }, aliasOptions)
          .boardKey,
      );
    } else if (dimension === 'agency') {
      out.add(
        resolveTaxonomyKeys({ board: 'x', agency: token, role: 'x', year: 2025 }, aliasOptions)
          .agencyKey,
      );
    } else {
      out.add(token);
    }
  }
  return out.size > 0 ? out : null;
}

function normalizeIdSet(raw: readonly EntityId[] | undefined): Set<string> | null {
  if (!raw || raw.length === 0) {
    return null;
  }
  const out = new Set<string>();
  for (const item of raw) {
    const trimmed = item.trim();
    if (trimmed) {
      out.add(trimmed);
    }
  }
  return out.size > 0 ? out : null;
}

function normalizeStatusSet(
  raw: readonly QuestionAnswerStatus[] | undefined,
): Set<QuestionAnswerStatus> | null {
  if (!raw || raw.length === 0) {
    return null;
  }
  const out = new Set<QuestionAnswerStatus>();
  for (const status of raw) {
    if (ANSWER_STATUS_SET.has(status)) {
      out.add(status);
    }
  }
  return out.size > 0 ? out : null;
}

function intersectPostings(
  postingIndex: ReadonlyMap<string, readonly number[]>,
  keys: readonly string[],
): number[] | null {
  if (keys.length === 0) {
    return null;
  }
  const lists: (readonly number[])[] = [];
  for (const key of keys) {
    const list = postingIndex.get(key);
    if (!list || list.length === 0) {
      return [];
    }
    lists.push(list);
  }
  lists.sort((a, b) => a.length - b.length);
  let current: number[] = [...lists[0]!];
  for (let i = 1; i < lists.length; i += 1) {
    const next = lists[i]!;
    const merged: number[] = [];
    let aIdx = 0;
    let bIdx = 0;
    while (aIdx < current.length && bIdx < next.length) {
      const av = current[aIdx]!;
      const bv = next[bIdx]!;
      if (av === bv) {
        merged.push(av);
        aIdx += 1;
        bIdx += 1;
      } else if (av < bv) {
        aIdx += 1;
      } else {
        bIdx += 1;
      }
    }
    current = merged;
    if (current.length === 0) {
      return [];
    }
  }
  return current;
}

function sortFacetItems(items: QuestionSearchFacetItem[]): QuestionSearchFacetItem[] {
  return items.sort(
    (a, b) => a.label.localeCompare(b.label, 'pt-BR') || a.key.localeCompare(b.key),
  );
}

export function createLocalQuestionSearchIndex(
  input: LocalQuestionSearchIndexInput,
): LocalQuestionSearchIndex {
  const { accountId, aliases } = input;
  const hasPackagesList = input.packages !== undefined;
  const packageEnabledById = new Map<EntityId, boolean>();
  if (input.packages) {
    for (const pkg of input.packages) {
      if (pkg.accountId !== accountId || pkg.deletedAt) {
        continue;
      }
      packageEnabledById.set(pkg.id, pkg.enabled === true);
    }
  }

  const aliasOptions = aliases ? { accountId, aliases } : { accountId };
  const realDocs: IndexedQuestionDoc[] = [];

  for (const question of input.questions) {
    if (question.accountId !== accountId || question.deletedAt) {
      continue;
    }
    // Isolamento estrito de questões reais (nunca inclui exercícios de fixação).
    if ((question as { readonly origin?: unknown }).origin !== 'real_exam') {
      continue;
    }

    const packageEnabled = hasPackagesList
      ? packageEnabledById.get(question.examPackageId) === true
      : true;

    const resolved = resolveTaxonomyKeys(
      {
        board: question.board,
        agency: question.agency,
        role: question.role,
        year: question.year,
      },
      aliasOptions,
    );

    const boardKey =
      (typeof question.boardKey === 'string' && normalizeTaxonomyToken(question.boardKey)) ||
      resolved.boardKey;
    const agencyKey =
      (typeof question.agencyKey === 'string' && normalizeTaxonomyToken(question.agencyKey)) ||
      resolved.agencyKey;
    const roleKey =
      (typeof question.roleKey === 'string' && normalizeTaxonomyToken(question.roleKey)) ||
      resolved.roleKey;

    const alternativesText = question.alternatives.map((alt) => alt.text).join('\n');
    const searchableText = normalizeDocText(`${question.statement}\n${alternativesText}`);

    realDocs.push({
      question,
      packageEnabled,
      boardKey,
      boardLabel: resolved.board || question.board.trim(),
      agencyKey,
      agencyLabel: resolved.agency || question.agency.trim(),
      roleKey,
      roleLabel: resolved.role || question.role.trim(),
      searchableText,
    });
  }

  realDocs.sort((a, b) => compareDocsDesc(a.question, b.question));

  const postingIndex = new Map<string, number[]>();
  for (let docIdx = 0; docIdx < realDocs.length; docIdx += 1) {
    const keys = extractIndexKeys(realDocs[docIdx]!.searchableText);
    for (const key of keys) {
      const list = postingIndex.get(key);
      if (list) {
        list.push(docIdx);
      } else {
        postingIndex.set(key, [docIdx]);
      }
    }
  }

  return {
    search(query: QuestionSearchQuery): QuestionSearchResult {
      const started = nowMs();
      validateYearFilters(query.yearFrom, query.yearTo);

      if (query.accountId !== accountId) {
        return {
          items: [],
          total: 0,
          nextCursor: null,
          facets: {
            boards: [],
            agencies: [],
            years: [],
            roles: [],
            statuses: [{ valid: 0, annulled: 0, changed: 0 }],
          },
          elapsedMs: Math.max(0, nowMs() - started),
        };
      }

      const normalizedQuery = query.query ? normalizeSearchText(query.query) : '';
      const queryTerms = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];
      const boardSet = normalizeFilterKeys(query.boardKeys, 'board', aliases, accountId);
      const agencySet = normalizeFilterKeys(query.agencyKeys, 'agency', aliases, accountId);
      const roleSet = normalizeFilterKeys(query.roleKeys, 'role', aliases, accountId);
      const subjectSet = normalizeIdSet(query.subjectIds);
      const topicSet = normalizeIdSet(query.topicIds);
      const statusSet = normalizeStatusSet(query.answerStatuses);
      const onlyEnabled = query.onlyEnabledPackages === true;
      const pageSize = clampPageSize(query.pageSize);
      const decodedCursor = decodeQuestionSearchCursor(query.cursor);

      let candidateIndices: number[] | null = null;
      if (queryTerms.length > 0) {
        const indexKeys = extractQueryIndexKeys(queryTerms);
        if (indexKeys.length > 0) {
          candidateIndices = intersectPostings(postingIndex, indexKeys);
        }
      }

      const baseCandidateSet =
        candidateIndices !== null ? new Set<number>(candidateIndices) : null;

      const boardMap = new Map<string, { label: string; count: number }>();
      const agencyMap = new Map<string, { label: string; count: number }>();
      const roleMap = new Map<string, { label: string; count: number }>();
      const yearMap = new Map<number, number>();
      const statusCounts: Record<QuestionAnswerStatus, number> = {
        valid: 0,
        annulled: 0,
        changed: 0,
      };

      const matched: Question[] = [];

      for (let i = 0; i < realDocs.length; i += 1) {
        const doc = realDocs[i]!;
        if (onlyEnabled && !doc.packageEnabled) {
          continue;
        }

        // Mantém todas as facetas reais disponíveis no escopo atual (sem itens de fixação).
        if (doc.boardKey) {
          const existing = boardMap.get(doc.boardKey);
          if (existing) {
            existing.count += 1;
          } else {
            boardMap.set(doc.boardKey, { label: doc.boardLabel, count: 1 });
          }
        }
        if (doc.agencyKey) {
          const existing = agencyMap.get(doc.agencyKey);
          if (existing) {
            existing.count += 1;
          } else {
            agencyMap.set(doc.agencyKey, { label: doc.agencyLabel, count: 1 });
          }
        }
        if (doc.roleKey) {
          const existing = roleMap.get(doc.roleKey);
          if (existing) {
            existing.count += 1;
          } else {
            roleMap.set(doc.roleKey, { label: doc.roleLabel, count: 1 });
          }
        }
        yearMap.set(doc.question.year, (yearMap.get(doc.question.year) ?? 0) + 1);

        if (boardSet && !boardSet.has(doc.boardKey)) {
          continue;
        }
        if (agencySet && !agencySet.has(doc.agencyKey)) {
          continue;
        }
        if (roleSet && !roleSet.has(doc.roleKey)) {
          continue;
        }
        if (query.yearFrom !== undefined && doc.question.year < query.yearFrom) {
          continue;
        }
        if (query.yearTo !== undefined && doc.question.year > query.yearTo) {
          continue;
        }
        if (subjectSet && (!doc.question.subjectId || !subjectSet.has(doc.question.subjectId))) {
          continue;
        }
        if (topicSet && (!doc.question.topicId || !topicSet.has(doc.question.topicId))) {
          continue;
        }
        if (statusSet && !statusSet.has(doc.question.answerStatus)) {
          continue;
        }

        if (queryTerms.length > 0) {
          if (baseCandidateSet && !baseCandidateSet.has(i)) {
            continue;
          }
          let allTermsMatch = true;
          for (const term of queryTerms) {
            if (!doc.searchableText.includes(term)) {
              allTermsMatch = false;
              break;
            }
          }
          if (!allTermsMatch) {
            continue;
          }
        }

        statusCounts[doc.question.answerStatus] += 1;
        matched.push(doc.question);
      }

      const facets: QuestionSearchFacets = {
        boards: sortFacetItems(
          Array.from(boardMap.entries(), ([key, entry]) => ({
            key,
            label: entry.label,
            count: entry.count,
          })),
        ),
        agencies: sortFacetItems(
          Array.from(agencyMap.entries(), ([key, entry]) => ({
            key,
            label: entry.label,
            count: entry.count,
          })),
        ),
        roles: sortFacetItems(
          Array.from(roleMap.entries(), ([key, entry]) => ({
            key,
            label: entry.label,
            count: entry.count,
          })),
        ),
        years: Array.from(yearMap.entries(), ([year, count]): QuestionSearchYearFacet => ({
          year,
          count,
        })).sort((a, b) => b.year - a.year),
        statuses: [statusCounts],
      };

      const total = matched.length;
      const afterCursor = decodedCursor
        ? matched.filter((q) => isAfterCursor(q, decodedCursor))
        : matched;

      const items = afterCursor.slice(0, pageSize);
      const lastItem = items.at(-1);
      const nextCursor =
        afterCursor.length > pageSize && lastItem
          ? encodeQuestionSearchCursor(lastItem.updatedAt, lastItem.id)
          : null;

      return {
        items,
        total,
        nextCursor,
        facets,
        elapsedMs: Math.max(0, nowMs() - started),
      };
    },
  };
}

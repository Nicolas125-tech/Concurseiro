import type { Question, QuestionAnswerStatus } from '../question-bank/question-bank.types';
import type { AccountId, EntityId } from './storage.port';

export interface QuestionSearchQuery {
  readonly accountId: AccountId;
  readonly query?: string;
  readonly boardKeys?: readonly string[];
  readonly agencyKeys?: readonly string[];
  readonly roleKeys?: readonly string[];
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly subjectIds?: readonly EntityId[];
  readonly topicIds?: readonly EntityId[];
  readonly answerStatuses?: readonly QuestionAnswerStatus[];
  readonly onlyEnabledPackages?: boolean;
  readonly cursor?: string | null;
  readonly pageSize?: number;
}

export interface QuestionSearchFacetItem {
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

export interface QuestionSearchYearFacet {
  readonly year: number;
  readonly count: number;
}

export interface QuestionSearchFacets {
  readonly boards: readonly QuestionSearchFacetItem[];
  readonly agencies: readonly QuestionSearchFacetItem[];
  readonly years: readonly QuestionSearchYearFacet[];
  readonly statuses: readonly Record<QuestionAnswerStatus, number>[];
  readonly roles?: readonly QuestionSearchFacetItem[];
}

export interface QuestionSearchResult {
  readonly items: readonly Question[];
  readonly total: number;
  readonly nextCursor: string | null;
  readonly facets: QuestionSearchFacets;
  readonly elapsedMs: number;
}

export interface QuestionSearchPort {
  search(query: QuestionSearchQuery): Promise<QuestionSearchResult>;
  invalidate(accountId?: AccountId): void;
}

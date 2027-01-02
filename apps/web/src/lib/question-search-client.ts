import { LocalQuestionSearchAdapter } from '@guara/adapters-storage';
import {
  parseQuestionSearchParams,
  serializeQuestionSearchParams,
  type QuestionSearchUrlState,
} from '@guara/core';
import type { QuestionSearchPort, QuestionSearchQuery, StoragePort } from '@guara/core/ports';
import { storageAdapter } from './storage-client';

export const sharedQuestionSearchAdapter = new LocalQuestionSearchAdapter({
  storage: storageAdapter,
});

export function resolveQuestionSearchAdapter(
  storage: StoragePort,
  provided?: QuestionSearchPort,
): QuestionSearchPort {
  if (provided) {
    return provided;
  }
  if (storage === storageAdapter) {
    return sharedQuestionSearchAdapter;
  }
  return new LocalQuestionSearchAdapter({ storage });
}

export function invalidateQuestionSearchCache(accountId?: string): void {
  sharedQuestionSearchAdapter.invalidate(accountId);
}

export const questionSearchQueryKeys = {
  all: (accountId: string) => ['question-search', accountId] as const,
  search: (scope: 't23' | 't39', query: QuestionSearchQuery) =>
    [
      'question-search',
      query.accountId,
      scope,
      query.query ?? '',
      (query.boardKeys ?? []).join(','),
      (query.agencyKeys ?? []).join(','),
      (query.roleKeys ?? []).join(','),
      query.yearFrom ?? '',
      query.yearTo ?? '',
      (query.subjectIds ?? []).join(','),
      (query.topicIds ?? []).join(','),
      (query.answerStatuses ?? []).join(','),
      query.onlyEnabledPackages === true ? '1' : '0',
      query.cursor ?? '',
      query.pageSize ?? 20,
    ] as const,
};

export function readSearchUrlParams(): QuestionSearchUrlState {
  if (typeof window === 'undefined') {
    return {
      query: '',
      boardKeys: [],
      agencyKeys: [],
      roleKeys: [],
      subjectIds: [],
      topicIds: [],
      answerStatuses: [],
      cursor: null,
    };
  }
  return parseQuestionSearchParams(window.location.search);
}

export function writeSearchUrlParams(state: QuestionSearchUrlState): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const search = serializeQuestionSearchParams(state);
    const nextUrl = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // Mantém a tela estável caso o ambiente restrinja history.replaceState.
  }
}

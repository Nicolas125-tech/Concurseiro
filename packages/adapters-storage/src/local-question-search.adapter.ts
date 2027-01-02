import {
  createLocalQuestionSearchIndex,
  type ExamPackage,
  type LocalQuestionSearchIndex,
  type Question,
  type TaxonomyAlias,
} from '@guara/core';
import type {
  AccountId,
  QuestionSearchPort,
  QuestionSearchQuery,
  QuestionSearchResult,
  StoragePort,
} from '@guara/core/ports';

export interface LocalQuestionSearchAdapterOptions {
  readonly storage: StoragePort;
}

export class LocalQuestionSearchAdapter implements QuestionSearchPort {
  private readonly storage: StoragePort;
  private readonly indexCache = new Map<AccountId, Promise<LocalQuestionSearchIndex>>();

  constructor(options: LocalQuestionSearchAdapterOptions) {
    this.storage = options.storage;
  }

  private getOrBuildIndex(accountId: AccountId): Promise<LocalQuestionSearchIndex> {
    const cached = this.indexCache.get(accountId);
    if (cached) {
      return cached;
    }

    const pending = Promise.all([
      this.storage.list<Question>('questions', { accountId }),
      this.storage.list<ExamPackage>('exam_packages', { accountId }),
      this.storage.list<TaxonomyAlias>('taxonomy_aliases', { accountId }),
    ])
      .then(([questions, packages, aliases]) =>
        createLocalQuestionSearchIndex({
          accountId,
          questions,
          packages,
          aliases,
        }),
      )
      .catch((error: unknown) => {
        this.indexCache.delete(accountId);
        throw error;
      });

    this.indexCache.set(accountId, pending);
    return pending;
  }

  async search(query: QuestionSearchQuery): Promise<QuestionSearchResult> {
    const index = await this.getOrBuildIndex(query.accountId);
    return index.search(query);
  }

  invalidate(accountId?: AccountId): void {
    if (accountId !== undefined) {
      this.indexCache.delete(accountId);
      return;
    }
    this.indexCache.clear();
  }
}

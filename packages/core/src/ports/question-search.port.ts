export interface QuestionSearchDocument {
  readonly id: string;
  readonly accountId: string;
  readonly statement: string;
  readonly subjectId?: string;
  readonly topicId?: string;
  readonly board?: string;
  readonly year?: number;
  readonly agency?: string;
}

export interface QuestionSearchQuery {
  readonly accountId: string;
  readonly text: string;
  readonly subjectId?: string;
  readonly topicId?: string;
  readonly board?: string;
  readonly year?: number;
  readonly limit?: number;
  readonly offset?: number;
}

export interface QuestionSearchHit {
  readonly id: string;
  readonly score: number;
}

export interface QuestionSearchResult {
  readonly hits: readonly QuestionSearchHit[];
  readonly total: number;
}

export interface QuestionSearchPort {
  search(query: QuestionSearchQuery): Promise<QuestionSearchResult>;
  index(documents: readonly QuestionSearchDocument[]): Promise<void>;
  remove(accountId: string, ids: readonly string[]): Promise<void>;
}

import type { AccountId, EntityId } from '../ports';

export interface DailyTrailPortInput {
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly civilDate: string;
}

/**
 * Porta de leitura desacoplada para erros e flashcards vencidos hoje.
 * Mantém packages/core/src/study-engine livre de ciclos com error-notebook e flashcards.
 */
export interface DueReviewsSummaryPort {
  getDueCount(input: DailyTrailPortInput): Promise<number>;
}

/**
 * Porta de leitura desacoplada para micro-lições pendentes do dia.
 * Mantém packages/core/src/study-engine livre de ciclos com learning-mode.
 */
export interface DailyLessonSummaryPort {
  getPendingCount(input: DailyTrailPortInput): Promise<number>;
}

export const ZERO_DUE_REVIEWS_PORT: DueReviewsSummaryPort = {
  getDueCount: async () => 0,
};

export const ZERO_DAILY_LESSON_PORT: DailyLessonSummaryPort = {
  getPendingCount: async () => 0,
};

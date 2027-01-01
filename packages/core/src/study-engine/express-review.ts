import type { EntityId } from '../ports';
import type { ExamPackage, Question } from '../question-bank/question-bank.types';
import type { ExamTopicLink } from '../syllabus/syllabus.types';
import {
  filterEligibleRealQuestions,
  rankQuestions,
  type QuestionSelectionFilters,
} from './question-selection';
import type { QuestionAttempt } from './question-session.types';

export const EXPRESS_REVIEW_MAX_ITEMS = 10;

export interface SelectExpressReviewQueueInput {
  readonly questions: readonly Question[];
  readonly packages: readonly ExamPackage[];
  readonly attempts: readonly QuestionAttempt[];
  readonly examTopicLinks: readonly ExamTopicLink[];
  readonly nowMs: number;
  readonly dueReviewQuestionIds?: readonly EntityId[];
  readonly dueReviewTopicIds?: readonly EntityId[];
  readonly finalSprint?: boolean;
  readonly maxItems?: number;
  readonly filters?: Omit<QuestionSelectionFilters, 'volume' | 'targetAccuracyPercent'>;
}

export function selectExpressReviewQueue(
  input: SelectExpressReviewQueueInput,
): readonly Question[] {
  const limit = Math.min(
    EXPRESS_REVIEW_MAX_ITEMS,
    Math.max(1, Math.floor(input.maxItems ?? EXPRESS_REVIEW_MAX_ITEMS)),
  );
  const eligible = filterEligibleRealQuestions(
    input.questions,
    input.packages,
    input.filters ?? {},
  );
  return rankQuestions(eligible, input.attempts, input.examTopicLinks, input.nowMs, limit, {
    ...(input.finalSprint !== undefined ? { finalSprint: input.finalSprint } : {}),
    ...(input.dueReviewQuestionIds ? { dueReviewQuestionIds: input.dueReviewQuestionIds } : {}),
    ...(input.dueReviewTopicIds ? { dueReviewTopicIds: input.dueReviewTopicIds } : {}),
  });
}

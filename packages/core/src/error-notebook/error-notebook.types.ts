import type { EntityId, EntityRecord, IsoTimestamp } from '../ports';
import { isValidCivilDate } from '../study-plan/study-plan.types';

export const ERROR_REASONS = [
  'theory_gap',
  'lack_of_attention',
  'interpretation',
  'exam_trap',
  'time_management',
] as const;

export type ErrorReason = (typeof ERROR_REASONS)[number];

export const ERROR_REASON_LABELS: Readonly<Record<ErrorReason, string>> = {
  theory_gap: 'Lacuna teórica',
  lack_of_attention: 'Falta de atenção',
  interpretation: 'Interpretação',
  exam_trap: 'Pegadinha da banca',
  time_management: 'Gestão de tempo',
};

export const ERROR_ENTRY_STATUSES = ['active', 'graduated'] as const;
export type ErrorEntryStatus = (typeof ERROR_ENTRY_STATUSES)[number];

export const ERROR_ENTRY_STATUS_LABELS: Readonly<Record<ErrorEntryStatus, string>> = {
  active: 'Ativo',
  graduated: 'Concluído',
};

export const ERROR_CADENCE_DAYS = [1, 3, 7] as const;
export type ErrorCadenceStep = 0 | 1 | 2;

export const GRADUATION_CONSECUTIVE_HITS = 3;
export const REINFORCEMENT_ERROR_THRESHOLD = 3;
export const REINFORCEMENT_WINDOW_DAYS = 14;

export const ERROR_PROMPT_SUMMARY_MIN_LENGTH = 3;
export const ERROR_PROMPT_SUMMARY_MAX_LENGTH = 300;
export const ERROR_EXPECTED_ANSWER_MAX_LENGTH = 500;
export const ERROR_NOTE_MAX_LENGTH = 1000;
export const ERROR_IDEMPOTENCY_KEY_MAX_LENGTH = 200;

export interface ErrorEntry extends EntityRecord {
  readonly examProfileId?: EntityId;
  readonly questionId?: EntityId;
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly promptSummary: string;
  readonly expectedAnswerSummary?: string;
  readonly reason: ErrorReason;
  readonly note?: string;
  readonly status: ErrorEntryStatus;
  readonly cadenceStep: ErrorCadenceStep;
  readonly consecutiveHits: number;
  readonly nextReviewDate: string;
  readonly lastReviewedAt?: IsoTimestamp;
  readonly convertedFlashcardId?: EntityId;
  readonly idempotencyKey: string;
}

export interface ReinforcementSuggestion {
  readonly topicId: EntityId;
  readonly subjectId: EntityId;
  readonly recentErrorCount: number;
  readonly targetRoute: string;
}

export type ErrorNotebookFilterStatus = 'all' | 'active' | 'due_today' | 'graduated';

export interface ErrorNotebookFilters {
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly reason?: ErrorReason | 'all';
  readonly status?: ErrorNotebookFilterStatus;
  readonly query?: string;
  readonly todayCivilDate?: string;
}

export interface DueFlashcardReviewItem {
  readonly id: EntityId;
  readonly deckId: EntityId;
  readonly deckTitle?: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly front: string;
  readonly back: string;
  readonly dueDate: string;
}

export type FlashcardReviewQuality = 'again' | 'hard' | 'good' | 'easy';

export type UnifiedReviewQueueItem =
  | {
      readonly kind: 'error';
      readonly id: string;
      readonly dueDate: string;
      readonly entry: ErrorEntry;
    }
  | {
      readonly kind: 'flashcard';
      readonly id: string;
      readonly dueDate: string;
      readonly flashcard: DueFlashcardReviewItem;
    };

export function isErrorReason(value: unknown): value is ErrorReason {
  return (
    value === 'theory_gap' ||
    value === 'lack_of_attention' ||
    value === 'interpretation' ||
    value === 'exam_trap' ||
    value === 'time_management'
  );
}

export function isErrorEntryStatus(value: unknown): value is ErrorEntryStatus {
  return value === 'active' || value === 'graduated';
}

export function isErrorCadenceStep(value: unknown): value is ErrorCadenceStep {
  return value === 0 || value === 1 || value === 2;
}

export function isValidErrorEntryRecord(raw: unknown): raw is ErrorEntry {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const candidate = raw as Partial<ErrorEntry>;
  const summaryLen =
    typeof candidate.promptSummary === 'string' ? candidate.promptSummary.trim().length : 0;
  if (
    typeof candidate.id !== 'string' ||
    candidate.id.trim().length === 0 ||
    typeof candidate.accountId !== 'string' ||
    candidate.accountId.trim().length === 0 ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string' ||
    typeof candidate.revision !== 'number' ||
    !Number.isInteger(candidate.revision) ||
    candidate.revision < 0 ||
    typeof candidate.subjectId !== 'string' ||
    candidate.subjectId.trim().length === 0 ||
    typeof candidate.topicId !== 'string' ||
    candidate.topicId.trim().length === 0 ||
    summaryLen < ERROR_PROMPT_SUMMARY_MIN_LENGTH ||
    summaryLen > ERROR_PROMPT_SUMMARY_MAX_LENGTH ||
    !isErrorReason(candidate.reason) ||
    !isErrorEntryStatus(candidate.status) ||
    !isErrorCadenceStep(candidate.cadenceStep) ||
    typeof candidate.consecutiveHits !== 'number' ||
    !Number.isInteger(candidate.consecutiveHits) ||
    candidate.consecutiveHits < 0 ||
    typeof candidate.nextReviewDate !== 'string' ||
    !isValidCivilDate(candidate.nextReviewDate) ||
    typeof candidate.idempotencyKey !== 'string' ||
    candidate.idempotencyKey.trim().length === 0 ||
    candidate.idempotencyKey.length > ERROR_IDEMPOTENCY_KEY_MAX_LENGTH
  ) {
    return false;
  }

  if (
    candidate.expectedAnswerSummary !== undefined &&
    (typeof candidate.expectedAnswerSummary !== 'string' ||
      candidate.expectedAnswerSummary.length > ERROR_EXPECTED_ANSWER_MAX_LENGTH)
  ) {
    return false;
  }

  if (
    candidate.note !== undefined &&
    (typeof candidate.note !== 'string' || candidate.note.length > ERROR_NOTE_MAX_LENGTH)
  ) {
    return false;
  }

  return true;
}

import type { AccountId, EntityId, EntityRecord, IsoTimestamp } from '../ports';
import type { CountdownTimerState } from './countdown-timer';

export const QUESTION_REPORT_REASONS = [
  'wrong_answer_key',
  'confusing_or_no_passage',
  'off_topic_or_syllabus',
  'duplicate_question',
] as const;

export type QuestionReportReason = (typeof QUESTION_REPORT_REASONS)[number];

export const QUESTION_REPORT_REASON_LABELS: Readonly<Record<QuestionReportReason, string>> = {
  wrong_answer_key: 'Gabarito errado',
  confusing_or_no_passage: 'Enunciado confuso / sem texto-base',
  off_topic_or_syllabus: 'Fora do tópico / edital',
  duplicate_question: 'Questão repetida',
};

export const QUESTION_REPORT_STATUSES = ['open', 'resolved'] as const;
export type QuestionReportStatus = (typeof QUESTION_REPORT_STATUSES)[number];

export const QUESTION_REPORT_MAX_DETAILS_LENGTH = 500;

export const QUESTION_SESSION_MODES = ['weighted', 'reinforcement', 'express_5min'] as const;
export type QuestionSessionMode = (typeof QUESTION_SESSION_MODES)[number];

export const QUESTION_SESSION_FINISH_REASONS = ['completed', 'time_up', 'exited'] as const;
export type QuestionSessionFinishReason = (typeof QUESTION_SESSION_FINISH_REASONS)[number];

export const QUESTION_SESSION_VOLUMES = [5, 10, 20, 30] as const;
export type QuestionSessionVolume = (typeof QUESTION_SESSION_VOLUMES)[number];

export const QUESTION_SESSION_DEFAULT_TARGET_ACCURACY = 70;
export const QUESTION_SESSION_SETTING_PREFIX = 'active_question_session:';
export const SESSION_LOG_MIN_SECONDS_FOR_NET_HOURS = 60;

export interface QuestionSessionConfig {
  readonly examProfileId: EntityId;
  readonly mode: QuestionSessionMode;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly board?: string;
  readonly year?: number;
  readonly volume: QuestionSessionVolume;
  readonly targetAccuracyPercent?: number;
}

export interface QuestionAttempt extends EntityRecord {
  readonly sessionId: EntityId;
  readonly examProfileId: EntityId;
  readonly questionId: EntityId;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly selectedOption?: string;
  readonly isCorrect: boolean | null;
  readonly struckOptions: readonly string[];
  readonly elapsedMs: number;
  readonly idempotencyKey: string;
}

export interface QuestionReport extends EntityRecord {
  readonly questionId: EntityId;
  readonly reason: QuestionReportReason;
  readonly details?: string;
  readonly status: QuestionReportStatus;
}

export interface OpenErrorsLookupInput {
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}

export interface OpenErrorsLookupResult {
  readonly questionIds: readonly EntityId[];
  readonly topicIds: readonly EntityId[];
}

export interface OpenErrorsPort {
  getOpenErrorRefs(input: OpenErrorsLookupInput): Promise<OpenErrorsLookupResult>;
}

export const EMPTY_OPEN_ERRORS_PORT: OpenErrorsPort = {
  getOpenErrorRefs: async () => ({ questionIds: [], topicIds: [] }),
};

export interface QuestionSessionAnswerSnapshot {
  readonly selectedOption?: string;
  readonly struckOptions: readonly string[];
  readonly confirmed: boolean;
  readonly isCorrect: boolean | null;
  readonly elapsedMs: number;
}

export interface ActiveQuestionSessionState {
  readonly sessionId: EntityId;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly mode: QuestionSessionMode;
  readonly questionIds: readonly EntityId[];
  readonly currentIndex: number;
  readonly answersByQuestionId: Readonly<Record<string, QuestionSessionAnswerSnapshot>>;
  readonly startedAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly finishedAt?: IsoTimestamp;
  readonly countdown?: CountdownTimerState;
  readonly finalSprintActive?: boolean;
  readonly finishReason?: QuestionSessionFinishReason;
}

export function buildActiveQuestionSessionKey(examProfileId: EntityId): string {
  return `${QUESTION_SESSION_SETTING_PREFIX}${examProfileId}`;
}

export function isQuestionReportReason(value: unknown): value is QuestionReportReason {
  return (
    typeof value === 'string' &&
    (QUESTION_REPORT_REASONS as readonly string[]).includes(value)
  );
}

export function normalizeAnswerOption(option: string | undefined): string {
  if (!option) {
    return '';
  }
  const upper = option.trim().toUpperCase();
  if (upper === 'C_TF' || upper === 'CERTO') {
    return 'C';
  }
  if (upper === 'E_TF' || upper === 'ERRADO') {
    return 'E';
  }
  return upper;
}

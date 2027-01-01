import type { AccountId, EntityId, EntityRecord, IsoTimestamp } from '../ports';

export const MOCK_EXAM_FORMATS = ['standard', 'cebraspe'] as const;
export type MockExamFormat = (typeof MOCK_EXAM_FORMATS)[number];

export const MOCK_EXAM_MODES = ['training', 'real_exam'] as const;
export type MockExamMode = (typeof MOCK_EXAM_MODES)[number];

export const MOCK_EXAM_STATUSES = ['in_progress', 'completed', 'abandoned'] as const;
export type MockExamStatus = (typeof MOCK_EXAM_STATUSES)[number];

export const MOCK_EXAM_DEFAULT_QUESTION_COUNTS = [5, 10, 20, 30, 50] as const;
export const MOCK_EXAM_DEFAULT_DURATION_MINUTES = [30, 60, 120, 180] as const;
export const MOCK_EXAM_PACING_ALERT_MULTIPLIER = 1.15;
export const MOCK_EXAM_MIN_QUESTIONS = 1;
export const MOCK_EXAM_MAX_QUESTIONS = 200;
export const MOCK_EXAM_MIN_DURATION_MINUTES = 1;
export const MOCK_EXAM_MAX_DURATION_MINUTES = 600;
export const MOCK_EXAM_ERROR_NOTEBOOK_INBOX_PREFIX = 'error_notebook_inbox:';

export interface MockExamAnswer {
  readonly questionId: EntityId;
  readonly selectedOption: string | null;
  readonly isBlank: boolean;
  readonly flaggedForReview: boolean;
  readonly struckOptions?: readonly string[];
  readonly answeredAt?: IsoTimestamp;
}

export interface MockExamScore {
  readonly totalQuestions: number;
  readonly answeredCount: number;
  readonly correctCount: number;
  readonly wrongCount: number;
  readonly blankCount: number;
  readonly annulledCount: number;
  readonly netScore: number;
  readonly netPercent: number;
  readonly cutoffDiff: number | null;
  readonly avgSecondsPerQuestion: number;
}

export interface MockExamSubjectBreakdown {
  readonly subjectId: EntityId;
  readonly subjectName: string;
  readonly totalQuestions: number;
  readonly answeredCount: number;
  readonly correctCount: number;
  readonly wrongCount: number;
  readonly blankCount: number;
  readonly annulledCount: number;
  readonly netScore: number;
  readonly netPercent: number;
}

export interface MockExamRun extends EntityRecord {
  readonly examProfileId: EntityId;
  readonly format: MockExamFormat;
  readonly mode: MockExamMode;
  readonly status: MockExamStatus;
  readonly questionIds: readonly EntityId[];
  readonly answers: Record<EntityId, MockExamAnswer>;
  readonly durationMs: number;
  readonly startedAt: IsoTimestamp;
  readonly targetEndAtMs: number;
  readonly pausedRemainingMs?: number | null;
  readonly finishedAt?: IsoTimestamp;
  readonly score?: MockExamScore;
  readonly idempotencyKey: string;
}

export interface MockExamConfigInput {
  readonly examProfileId: EntityId;
  readonly format: MockExamFormat;
  readonly mode: MockExamMode;
  readonly subjectIds: readonly EntityId[];
  readonly questionCount: number;
  readonly durationMinutes: number;
}

export interface MockExamPacingResult {
  readonly targetSecondsPerQuestion: number;
  readonly currentAvgSecondsPerQuestion: number;
  readonly isAboveTarget: boolean;
}

export interface SendWrongQuestionsToNotebookInput {
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly mockExamRunId: EntityId;
  readonly wrongQuestionIds: readonly EntityId[];
}

export interface SendWrongQuestionsToNotebookResult {
  readonly ok: boolean;
  readonly queuedCount: number;
  readonly message: string;
}

/**
 * Porta desacoplada para encaminhar questões erradas do boletim (T-27) ao Caderno de Erros.
 * Mantém o domínio de simulado independente da implementação completa do Caderno de Erros.
 */
export interface MockExamErrorNotebookPort {
  sendWrongQuestions(
    input: SendWrongQuestionsToNotebookInput,
  ): Promise<SendWrongQuestionsToNotebookResult>;
}

export const NOOP_MOCK_EXAM_ERROR_NOTEBOOK_PORT: MockExamErrorNotebookPort = {
  sendWrongQuestions: async ({ wrongQuestionIds }) => ({
    ok: true,
    queuedCount: wrongQuestionIds.length,
    message:
      wrongQuestionIds.length === 0
        ? 'Nenhuma questão errada para enviar.'
        : `${wrongQuestionIds.length} questões preparadas para o Caderno de Erros.`,
  }),
};

export function isValidMockExamFormat(value: unknown): value is MockExamFormat {
  return value === 'standard' || value === 'cebraspe';
}

export function isValidMockExamMode(value: unknown): value is MockExamMode {
  return value === 'training' || value === 'real_exam';
}

export function isValidMockExamStatus(value: unknown): value is MockExamStatus {
  return value === 'in_progress' || value === 'completed' || value === 'abandoned';
}

export function buildErrorNotebookInboxKey(examProfileId: EntityId): string {
  return `${MOCK_EXAM_ERROR_NOTEBOOK_INBOX_PREFIX}${examProfileId}`;
}

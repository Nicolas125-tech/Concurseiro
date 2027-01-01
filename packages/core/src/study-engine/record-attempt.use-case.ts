import type {
  AccountId,
  ClockPort,
  EntityId,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { Question } from '../question-bank/question-bank.types';
import type { SessionLogLike } from './daily-trail.types';
import {
  SESSION_LOG_MIN_SECONDS_FOR_NET_HOURS,
  normalizeAnswerOption,
  type QuestionAttempt,
} from './question-session.types';

export function evaluateQuestionAttempt(
  question: Pick<Question, 'answerStatus' | 'officialAnswer'>,
  selectedOption?: string,
): boolean | null {
  if (question.answerStatus === 'annulled') {
    return null;
  }
  const normalizedSelected = normalizeAnswerOption(selectedOption);
  const normalizedOfficial = normalizeAnswerOption(question.officialAnswer);
  if (!normalizedSelected || !normalizedOfficial) {
    return null;
  }
  return normalizedSelected === normalizedOfficial;
}

export interface RecordAttemptUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly sessionId: EntityId;
  readonly examProfileId: EntityId;
  readonly question: Question;
  readonly selectedOption?: string;
  readonly struckOptions?: readonly string[];
  readonly elapsedMs: number;
  readonly idempotencyKey?: string;
}

export async function recordAttemptUseCase(
  input: RecordAttemptUseCaseInput,
): Promise<QuestionAttempt> {
  const nowIso = input.clock.nowIso();
  const safeElapsedMs =
    Number.isFinite(input.elapsedMs) && input.elapsedMs > 0
      ? Math.round(input.elapsedMs)
      : 0;
  const struckOptions = Array.from(
    new Set((input.struckOptions ?? []).map((opt) => opt.trim()).filter((opt) => opt.length > 0)),
  );
  const cleanSelected = input.selectedOption?.trim() || undefined;
  const isCorrect = evaluateQuestionAttempt(input.question, cleanSelected);
  const idempotencyKey =
    input.idempotencyKey?.trim() || `${input.sessionId}:${input.question.id}`;

  const record: QuestionAttempt = {
    id: input.idGenerator.generate(),
    accountId: input.accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    sessionId: input.sessionId,
    examProfileId: input.examProfileId,
    questionId: input.question.id,
    ...(input.question.subjectId ? { subjectId: input.question.subjectId } : {}),
    ...(input.question.topicId ? { topicId: input.question.topicId } : {}),
    ...(cleanSelected ? { selectedOption: cleanSelected } : {}),
    isCorrect,
    struckOptions,
    elapsedMs: safeElapsedMs,
    idempotencyKey,
  };

  return input.storage.put('question_attempts', record);
}

export interface RecordQuestionSessionLogInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly sessionId: EntityId;
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly elapsedMs: number;
  readonly subjectQuery: string;
  readonly board?: string;
  readonly mode?: 'standard' | 'express_5min';
  readonly startedAt?: string;
}

export async function recordQuestionSessionLogUseCase(
  input: RecordQuestionSessionLogInput,
): Promise<SessionLogLike | null> {
  const totalQuestions = Math.max(0, Math.floor(input.totalQuestions));
  if (totalQuestions <= 0) {
    return null;
  }

  const idempotencyKey = `question-session:${input.sessionId}`;
  const existingLogs = await input.storage.list<SessionLogLike>('session_logs', {
    accountId: input.accountId,
  });
  const existing = existingLogs.find(
    (entry) => !entry.deletedAt && entry.idempotencyKey === idempotencyKey,
  );
  if (existing) {
    return existing;
  }

  const correctQuestions = Math.min(
    totalQuestions,
    Math.max(0, Math.floor(input.correctQuestions)),
  );
  const nowIso = input.clock.nowIso();
  const safeElapsedMs =
    Number.isFinite(input.elapsedMs) && input.elapsedMs > 0
      ? Math.round(input.elapsedMs)
      : 0;
  const elapsedSeconds = Math.floor(safeElapsedMs / 1000);
  const countsAsNetHours = elapsedSeconds >= SESSION_LOG_MIN_SECONDS_FOR_NET_HOURS;
  const cleanSubject = input.subjectQuery.trim() || 'Questões reais';
  const cleanBoard = input.board?.trim();

  const record: SessionLogLike = {
    id: input.idGenerator.generate(),
    accountId: input.accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    startedAt: input.startedAt ?? nowIso,
    idempotencyKey,
    totalQuestions,
    correctQuestions,
    subjectQuery: cleanSubject,
    ...(cleanBoard ? { board: cleanBoard } : {}),
    ...(input.mode ? { mode: input.mode } : {}),
    ...(countsAsNetHours
      ? {
          durationSeconds: elapsedSeconds,
          durationMinutes: Math.max(1, Math.round(elapsedSeconds / 60)),
        }
      : {}),
  };

  return input.storage.put('session_logs', record);
}

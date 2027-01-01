import type { AccountId, ClockPort, EntityId, IdGeneratorPort, StoragePort } from '../ports';
import type { ExamPackage, Question } from '../question-bank/question-bank.types';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import { filterEligibleMockExamQuestions, scoreMockExam } from './mock-exam-scoring';
import {
  MOCK_EXAM_MAX_DURATION_MINUTES,
  MOCK_EXAM_MAX_QUESTIONS,
  MOCK_EXAM_MIN_DURATION_MINUTES,
  MOCK_EXAM_MIN_QUESTIONS,
  type MockExamAnswer,
  type MockExamConfigInput,
  type MockExamRun,
} from './mock-exam.types';
import { SESSION_LOG_MIN_SECONDS_FOR_NET_HOURS } from './question-session.types';

export type StartMockExamResult =
  | { readonly ok: true; readonly run: MockExamRun }
  | {
      readonly ok: false;
      readonly code: 'INVALID_CONFIG' | 'INSUFFICIENT_QUESTIONS';
      readonly message: string;
      readonly availableCount?: number;
      readonly requestedCount?: number;
    };

export type UpdateMockExamResult =
  | { readonly ok: true; readonly run: MockExamRun }
  | {
      readonly ok: false;
      readonly code: 'NOT_FOUND' | 'NOT_IN_PROGRESS' | 'INVALID_QUESTION' | 'PAUSE_NOT_ALLOWED';
      readonly message: string;
    };

export type FinishMockExamResult =
  | { readonly ok: true; readonly run: MockExamRun; readonly alreadyCompleted: boolean }
  | {
      readonly ok: false;
      readonly code: 'NOT_FOUND';
      readonly message: string;
    };

export async function startMockExamUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly config: MockExamConfigInput;
  readonly availableQuestions: readonly Question[];
  readonly availablePackages: readonly ExamPackage[];
  readonly idempotencyKey?: string;
}): Promise<StartMockExamResult> {
  const { config } = params;
  if (
    !config.examProfileId.trim() ||
    !Number.isInteger(config.questionCount) ||
    config.questionCount < MOCK_EXAM_MIN_QUESTIONS ||
    config.questionCount > MOCK_EXAM_MAX_QUESTIONS ||
    !Number.isInteger(config.durationMinutes) ||
    config.durationMinutes < MOCK_EXAM_MIN_DURATION_MINUTES ||
    config.durationMinutes > MOCK_EXAM_MAX_DURATION_MINUTES
  ) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      message: 'Revise a quantidade de questões e o tempo total do simulado.',
    };
  }

  const eligible = filterEligibleMockExamQuestions({
    questions: params.availableQuestions,
    packages: params.availablePackages,
    format: config.format,
    subjectIds: config.subjectIds,
  });

  if (eligible.length < config.questionCount) {
    return {
      ok: false,
      code: 'INSUFFICIENT_QUESTIONS',
      availableCount: eligible.length,
      requestedCount: config.questionCount,
      message:
        eligible.length === 0
          ? 'Não há questões reais disponíveis para este formato e filtro.'
          : `Há apenas ${eligible.length} questões reais disponíveis para o filtro atual (solicitadas: ${config.questionCount}).`,
    };
  }

  const selectedIds = eligible.slice(0, config.questionCount).map((question) => question.id);
  const nowIso = params.clock.nowIso();
  const nowMs = params.clock.nowMs();
  const durationMs = config.durationMinutes * 60 * 1000;
  const id = params.idGenerator.generate();

  const run: MockExamRun = {
    id,
    accountId: params.accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    examProfileId: config.examProfileId,
    format: config.format,
    mode: config.mode,
    status: 'in_progress',
    questionIds: selectedIds,
    answers: {},
    durationMs,
    startedAt: nowIso,
    targetEndAtMs: nowMs + durationMs,
    pausedRemainingMs: null,
    idempotencyKey: params.idempotencyKey ?? `mock-exam:${id}`,
  };

  const saved = await params.storage.put('mock_exam_runs', run);
  return { ok: true, run: saved };
}

export async function saveMockAnswerUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly runId: EntityId;
  readonly questionId: EntityId;
  readonly selectedOption: string | null;
  readonly isBlank: boolean;
  readonly flaggedForReview: boolean;
  readonly struckOptions?: readonly string[];
}): Promise<UpdateMockExamResult> {
  const existing = await params.storage.getById<MockExamRun>(
    'mock_exam_runs',
    params.accountId,
    params.runId,
  );
  if (!existing) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Simulado não encontrado.',
    };
  }
  if (existing.status !== 'in_progress') {
    return {
      ok: false,
      code: 'NOT_IN_PROGRESS',
      message: 'Este simulado já foi encerrado.',
    };
  }
  if (!existing.questionIds.includes(params.questionId)) {
    return {
      ok: false,
      code: 'INVALID_QUESTION',
      message: 'Questão não pertence a este simulado.',
    };
  }

  const nowIso = params.clock.nowIso();
  const normalizedSelected = params.isBlank ? null : params.selectedOption;
  const previousAnswer = existing.answers[params.questionId];
  const nextStruck = params.struckOptions ?? previousAnswer?.struckOptions;

  const updatedAnswer: MockExamAnswer = {
    questionId: params.questionId,
    selectedOption: normalizedSelected,
    isBlank: params.isBlank || normalizedSelected === null,
    flaggedForReview: params.flaggedForReview,
    ...(nextStruck !== undefined ? { struckOptions: [...nextStruck] } : {}),
    answeredAt: nowIso,
  };

  const updatedRun: MockExamRun = {
    ...existing,
    answers: {
      ...existing.answers,
      [params.questionId]: updatedAnswer,
    },
    updatedAt: nowIso,
    revision: existing.revision + 1,
  };

  const saved = await params.storage.put('mock_exam_runs', updatedRun);
  return { ok: true, run: saved };
}

export async function toggleMockPauseUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly runId: EntityId;
}): Promise<UpdateMockExamResult> {
  const existing = await params.storage.getById<MockExamRun>(
    'mock_exam_runs',
    params.accountId,
    params.runId,
  );
  if (!existing) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Simulado não encontrado.',
    };
  }
  if (existing.status !== 'in_progress') {
    return {
      ok: false,
      code: 'NOT_IN_PROGRESS',
      message: 'Este simulado já foi encerrado.',
    };
  }
  if (existing.mode === 'real_exam') {
    return {
      ok: false,
      code: 'PAUSE_NOT_ALLOWED',
      message: 'No modo Prova real não é permitido pausar o cronômetro.',
    };
  }

  const nowMs = params.clock.nowMs();
  const nowIso = params.clock.nowIso();

  if (existing.pausedRemainingMs !== null && existing.pausedRemainingMs !== undefined) {
    const resumedRemaining = Math.max(0, existing.pausedRemainingMs);
    const updatedRun: MockExamRun = {
      ...existing,
      targetEndAtMs: nowMs + resumedRemaining,
      pausedRemainingMs: null,
      updatedAt: nowIso,
      revision: existing.revision + 1,
    };
    const saved = await params.storage.put('mock_exam_runs', updatedRun);
    return { ok: true, run: saved };
  }

  const remaining = Math.max(0, existing.targetEndAtMs - nowMs);
  const updatedRun: MockExamRun = {
    ...existing,
    pausedRemainingMs: remaining,
    updatedAt: nowIso,
    revision: existing.revision + 1,
  };
  const saved = await params.storage.put('mock_exam_runs', updatedRun);
  return { ok: true, run: saved };
}

export async function finishMockExamUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly runId: EntityId;
  readonly cutoffScore?: number | null | undefined;
  readonly abandon?: boolean;
}): Promise<FinishMockExamResult> {
  const existing = await params.storage.getById<MockExamRun>(
    'mock_exam_runs',
    params.accountId,
    params.runId,
  );
  if (!existing) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Simulado não encontrado.',
    };
  }
  if (existing.status === 'completed' || existing.status === 'abandoned') {
    return { ok: true, run: existing, alreadyCompleted: true };
  }

  const allQuestions = await params.storage.list<Question>('questions', {
    accountId: params.accountId,
  });
  const byId = new Map<EntityId, Question>();
  for (const question of allQuestions) {
    if (!question.deletedAt && question.origin === 'real_exam') {
      byId.set(question.id, question);
    }
  }
  const orderedQuestions = existing.questionIds
    .map((id) => byId.get(id))
    .filter((item): item is Question => item !== undefined);

  const nowMs = params.clock.nowMs();
  const nowIso = params.clock.nowIso();
  const remainingMs =
    existing.pausedRemainingMs !== null && existing.pausedRemainingMs !== undefined
      ? Math.max(0, existing.pausedRemainingMs)
      : Math.max(0, existing.targetEndAtMs - nowMs);
  const elapsedMs = Math.min(
    existing.durationMs,
    Math.max(0, existing.durationMs - remainingMs),
  );

  const score = scoreMockExam({
    format: existing.format,
    questions: orderedQuestions,
    answers: existing.answers,
    cutoffScore: params.cutoffScore,
    elapsedMs,
  });

  const updatedRun: MockExamRun = {
    ...existing,
    status: params.abandon ? 'abandoned' : 'completed',
    finishedAt: nowIso,
    pausedRemainingMs: null,
    score,
    updatedAt: nowIso,
    revision: existing.revision + 1,
  };

  const saved = await params.storage.put('mock_exam_runs', updatedRun);

  if (!params.abandon && score.totalQuestions > 0) {
    const durationSeconds = Math.round(elapsedMs / 1000);
    const hasNetHours = durationSeconds >= SESSION_LOG_MIN_SECONDS_FOR_NET_HOURS;
    const logIdempotencyKey = `mock-exam-log:${existing.idempotencyKey}`;
    const existingLogs = await params.storage.list<BackupSessionLogRecord>('session_logs', {
      accountId: params.accountId,
    });
    const alreadyLogged = existingLogs.some((log) => log.idempotencyKey === logIdempotencyKey);
    if (!alreadyLogged) {
      const logRecord: BackupSessionLogRecord = {
        id: params.idGenerator.generate(),
        accountId: params.accountId,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        revision: 1,
        startedAt: existing.startedAt,
        idempotencyKey: logIdempotencyKey,
        totalQuestions: score.totalQuestions,
        correctQuestions: score.correctCount,
        subjectQuery: existing.format === 'cebraspe' ? 'Simulado Cebraspe' : 'Simulado',
        mode: 'standard',
        durationSeconds,
        ...(hasNetHours ? { durationMinutes: Math.max(1, Math.round(durationSeconds / 60)) } : {}),
      };
      await params.storage.put('session_logs', logRecord);
    }
  }

  return { ok: true, run: saved, alreadyCompleted: false };
}

export async function listMockHistoryUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}): Promise<readonly MockExamRun[]> {
  const rows = await params.storage.list<MockExamRun>('mock_exam_runs', {
    accountId: params.accountId,
  });
  return rows
    .filter(
      (run) =>
        !run.deletedAt &&
        run.examProfileId === params.examProfileId &&
        run.status === 'completed',
    )
    .sort((a, b) =>
      (b.finishedAt ?? b.startedAt).localeCompare(a.finishedAt ?? a.startedAt),
    );
}

export async function getActiveMockExamUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}): Promise<MockExamRun | null> {
  const rows = await params.storage.list<MockExamRun>('mock_exam_runs', {
    accountId: params.accountId,
  });
  const active = rows
    .filter(
      (run) =>
        !run.deletedAt &&
        run.examProfileId === params.examProfileId &&
        run.status === 'in_progress',
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return active[0] ?? null;
}

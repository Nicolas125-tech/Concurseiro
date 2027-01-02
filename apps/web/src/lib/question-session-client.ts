import {
  buildActiveQuestionSessionKey,
  explainMoreUseCase,
  recordAttemptUseCase,
  recordQuestionSessionLogUseCase,
  reportQuestionUseCase,
  type ActiveQuestionSessionState,
  type ExamPackage,
  type ExamTopicLink,
  type ExplainMoreRouterExecutor,
  type ExplainMoreUseCaseResult,
  type Question,
  type QuestionAsset,
  type QuestionAttempt,
  type QuestionReport,
  type QuestionReportReason,
  type SharedPassage,
  type Subject,
  type Topic,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { CountdownTimerStateSchema } from '@guara/shared-schemas';
import { createWebAiRouter } from './ai-client';
import { emitGamificationXp } from './gamification-xp-emitter';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  getAppSetting,
  setAppSetting,
  storageAdapter,
} from './storage-client';

export const SYSTEM_QUESTION_SESSION_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let seq = 0;
export const CRYPTO_QUESTION_SESSION_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    seq += 1;
    return `qs-${Date.now()}-${seq}`;
  },
};

export const questionSessionQueryKeys = {
  all: (accountId: string) => ['questions-session', accountId] as const,
  pool: (accountId: string, examProfileId: string | null) =>
    ['questions-session', accountId, examProfileId ?? 'none', 'pool'] as const,
  active: (accountId: string, examProfileId: string | null) =>
    ['questions-session', accountId, examProfileId ?? 'none', 'active'] as const,
};

export interface QuestionSessionPoolData {
  readonly packages: readonly ExamPackage[];
  readonly passages: readonly SharedPassage[];
  readonly questions: readonly Question[];
  readonly assets: readonly QuestionAsset[];
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly examTopicLinks: readonly ExamTopicLink[];
  readonly attempts: readonly QuestionAttempt[];
}

export async function fetchQuestionSessionPool(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<QuestionSessionPoolData> {
  const [packages, passages, questions, assets, subjects, topics, links, attempts] =
    await Promise.all([
      storage.list<ExamPackage>('exam_packages', { accountId }),
      storage.list<SharedPassage>('shared_passages', { accountId }),
      storage.list<Question>('questions', { accountId }),
      storage.list<QuestionAsset>('question_assets', { accountId }),
      storage.list<Subject>('subjects', { accountId }),
      storage.list<Topic>('topics', { accountId }),
      storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
      storage.list<QuestionAttempt>('question_attempts', { accountId }),
    ]);

  return {
    packages: packages.filter((item) => !item.deletedAt),
    passages: passages.filter((item) => !item.deletedAt),
    questions: questions.filter((item) => !item.deletedAt),
    assets: assets.filter((item) => !item.deletedAt),
    subjects: subjects
      .filter((item) => !item.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    topics: topics
      .filter((item) => !item.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    examTopicLinks: links.filter(
      (item) => !item.deletedAt && item.examProfileId === examProfileId,
    ),
    attempts: attempts.filter((item) => !item.deletedAt),
  };
}

function isValidActiveSession(
  raw: unknown,
  accountId: string,
  examProfileId: string,
): raw is ActiveQuestionSessionState {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const candidate = raw as Partial<ActiveQuestionSessionState>;
  const validMode =
    candidate.mode === 'weighted' ||
    candidate.mode === 'reinforcement' ||
    candidate.mode === 'express_5min';
  if (
    typeof candidate.sessionId !== 'string' ||
    candidate.sessionId.length === 0 ||
    candidate.accountId !== accountId ||
    candidate.examProfileId !== examProfileId ||
    !validMode ||
    !Array.isArray(candidate.questionIds) ||
    !candidate.questionIds.every((id) => typeof id === 'string' && id.length > 0) ||
    typeof candidate.currentIndex !== 'number' ||
    !Number.isInteger(candidate.currentIndex) ||
    candidate.currentIndex < 0 ||
    candidate.answersByQuestionId === null ||
    typeof candidate.answersByQuestionId !== 'object' ||
    typeof candidate.startedAt !== 'string' ||
    typeof candidate.updatedAt !== 'string'
  ) {
    return false;
  }

  if (candidate.mode === 'express_5min') {
    const countdownResult = CountdownTimerStateSchema.safeParse(candidate.countdown);
    if (!countdownResult.success) {
      return false;
    }
  } else if (candidate.countdown !== undefined) {
    const countdownResult = CountdownTimerStateSchema.safeParse(candidate.countdown);
    if (!countdownResult.success) {
      return false;
    }
  }

  return true;
}

export async function loadActiveQuestionSession(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ActiveQuestionSessionState | null> {
  const key = buildActiveQuestionSessionKey(examProfileId);
  const raw = await getAppSetting(storage, accountId, key);
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidActiveSession(parsed, accountId, examProfileId) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveActiveQuestionSession(
  state: ActiveQuestionSessionState,
  storage: StoragePort = storageAdapter,
): Promise<void> {
  const key = buildActiveQuestionSessionKey(state.examProfileId);
  await setAppSetting(storage, state.accountId, key, JSON.stringify(state));
}

export async function saveTopicLinkNotes(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly link: ExamTopicLink;
  readonly notes: string;
}): Promise<ExamTopicLink> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_QUESTION_SESSION_CLOCK;
  const updated: ExamTopicLink = {
    ...params.link,
    notes: params.notes.trim(),
    updatedAt: clock.nowIso(),
    revision: params.link.revision + 1,
  };
  return storage.put('exam_topic_links', updated);
}

export async function submitQuestionAttempt(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId: string;
  readonly sessionId: string;
  readonly examProfileId: string;
  readonly question: Question;
  readonly selectedOption?: string;
  readonly struckOptions: readonly string[];
  readonly elapsedMs: number;
}): Promise<QuestionAttempt> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_QUESTION_SESSION_CLOCK;
  const idGenerator = params.idGenerator ?? CRYPTO_QUESTION_SESSION_ID_GEN;
  const attempt = await recordAttemptUseCase({
    storage,
    clock,
    idGenerator,
    accountId: params.accountId,
    sessionId: params.sessionId,
    examProfileId: params.examProfileId,
    question: params.question,
    ...(params.selectedOption ? { selectedOption: params.selectedOption } : {}),
    struckOptions: params.struckOptions,
    elapsedMs: params.elapsedMs,
  });
  await emitGamificationXp({
    storage,
    clock,
    idGenerator,
    accountId: params.accountId,
    xpInput: { source: 'question_answered', isCorrect: attempt.isCorrect === true },
    idempotencyKey: `xp:question:${attempt.idempotencyKey}`,
    referenceId: attempt.id,
  });
  return attempt;
}

export async function finalizeQuestionSessionLog(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId: string;
  readonly sessionId: string;
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly elapsedMs: number;
  readonly subjectQuery: string;
  readonly board?: string;
  readonly mode?: 'standard' | 'express_5min';
  readonly startedAt: string;
}): Promise<void> {
  await recordQuestionSessionLogUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_QUESTION_SESSION_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_QUESTION_SESSION_ID_GEN,
    accountId: params.accountId,
    sessionId: params.sessionId,
    totalQuestions: params.totalQuestions,
    correctQuestions: params.correctQuestions,
    elapsedMs: params.elapsedMs,
    subjectQuery: params.subjectQuery,
    ...(params.board ? { board: params.board } : {}),
    ...(params.mode ? { mode: params.mode } : {}),
    startedAt: params.startedAt,
  });
}

export async function submitQuestionReport(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId: string;
  readonly questionId: string;
  readonly reason: QuestionReportReason;
  readonly details?: string;
}): Promise<
  { readonly ok: true; readonly report: QuestionReport } | { readonly ok: false; readonly error: string }
> {
  return reportQuestionUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_QUESTION_SESSION_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_QUESTION_SESSION_ID_GEN,
    accountId: params.accountId,
    questionId: params.questionId,
    reason: params.reason,
    ...(params.details !== undefined ? { details: params.details } : {}),
  });
}

export async function requestExplainMore(params: {
  readonly storage?: StoragePort;
  readonly accountId: string;
  readonly question: Question;
  readonly selectedOption?: string;
  readonly sharedPassageContent?: string;
  readonly aiRouter?: ExplainMoreRouterExecutor;
  readonly isOffline?: boolean;
}): Promise<ExplainMoreUseCaseResult> {
  const aiRouter =
    params.aiRouter ??
    createWebAiRouter({
      storage: params.storage ?? storageAdapter,
      accountId: params.accountId,
    });
  return explainMoreUseCase({
    question: params.question,
    ...(params.selectedOption ? { selectedOption: params.selectedOption } : {}),
    ...(params.sharedPassageContent
      ? { sharedPassageContent: params.sharedPassageContent }
      : {}),
    aiRouter,
    ...(params.isOffline !== undefined ? { isOffline: params.isOffline } : {}),
  });
}

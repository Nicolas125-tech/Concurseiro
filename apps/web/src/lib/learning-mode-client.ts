import {
  buildLessonCacheKey,
  completeMicroLessonUseCase,
  generateReinforcementLessonUseCase,
  getOrGenerateLessonUseCase,
  listLessonsByTopicUseCase,
  type CompleteMicroLessonResult,
  type GetOrGenerateLessonResult,
  type LearningAiRouterExecutor,
  type LessonRunState,
  type ListLessonsByTopicResult,
  type MasteryLevel,
  type MicroLesson,
} from '@guara/core';
import type { ClockPort, EntityId, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  validateMicroLessonRecord,
  validateTopicMasteryState,
} from '@guara/shared-schemas';
import { createWebAiRouter } from './ai-client';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export const SYSTEM_LEARNING_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let lmSeq = 0;
export const CRYPTO_LEARNING_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    lmSeq += 1;
    return `lm-${Date.now()}-${lmSeq}`;
  },
};

export const learningModeQueryKeys = {
  all: (accountId: string) => ['learning-mode', accountId] as const,
  list: (accountId: string, topicId?: string) =>
    ['learning-mode', accountId, 'lessons', topicId ?? 'all'] as const,
};

function detectOffline(explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') {
    return explicit;
  }
  return typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false;
}

export async function fetchLearningLessons(params: {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly topicId?: EntityId;
}): Promise<ListLessonsByTopicResult> {
  return listLessonsByTopicUseCase({
    storage: params.storage ?? storageAdapter,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    ...(params.topicId ? { topicId: params.topicId } : {}),
    validateLesson: validateMicroLessonRecord,
    validateMastery: validateTopicMasteryState,
  });
}

export async function loadOrGenerateMicroLesson(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly subjectName: string;
  readonly topicName: string;
  readonly cacheKey?: string;
  readonly masteryLevel?: MasteryLevel;
  readonly aiRouter?: LearningAiRouterExecutor;
  readonly isOffline?: boolean;
  readonly allowStarterFallback?: boolean;
}): Promise<GetOrGenerateLessonResult> {
  const storage = params.storage ?? storageAdapter;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const cacheKey =
    params.cacheKey ??
    buildLessonCacheKey({
      kind: 'core',
      subjectId: params.subjectId,
      topicId: params.topicId,
      variant: 'default',
    });

  return getOrGenerateLessonUseCase({
    storage,
    clock: params.clock ?? SYSTEM_LEARNING_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_LEARNING_ID_GEN,
    accountId,
    subjectId: params.subjectId,
    topicId: params.topicId,
    subjectName: params.subjectName,
    topicName: params.topicName,
    cacheKey,
    ...(params.masteryLevel ? { masteryLevel: params.masteryLevel } : {}),
    aiRouter: params.aiRouter ?? createWebAiRouter({ storage, accountId }),
    isOffline: detectOffline(params.isOffline),
    validateLesson: validateMicroLessonRecord,
    ...(params.allowStarterFallback !== undefined
      ? { allowStarterFallback: params.allowStarterFallback }
      : {}),
  });
}

export async function generateReinforcementMicroLesson(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly topicId: EntityId;
  readonly subjectId?: EntityId;
  readonly subjectName?: string;
  readonly topicName?: string;
  readonly aiRouter?: LearningAiRouterExecutor;
  readonly isOffline?: boolean;
}): Promise<GetOrGenerateLessonResult> {
  const storage = params.storage ?? storageAdapter;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;

  return generateReinforcementLessonUseCase({
    storage,
    clock: params.clock ?? SYSTEM_LEARNING_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_LEARNING_ID_GEN,
    accountId,
    topicId: params.topicId,
    ...(params.subjectId ? { subjectId: params.subjectId } : {}),
    ...(params.subjectName ? { subjectName: params.subjectName } : {}),
    ...(params.topicName ? { topicName: params.topicName } : {}),
    aiRouter: params.aiRouter ?? createWebAiRouter({ storage, accountId }),
    isOffline: detectOffline(params.isOffline),
    validateLesson: validateMicroLessonRecord,
  });
}

export async function finalizeMicroLesson(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly lesson: MicroLesson;
  readonly run: LessonRunState;
  readonly completionIdempotencyKey: string;
}): Promise<CompleteMicroLessonResult> {
  return completeMicroLessonUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_LEARNING_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_LEARNING_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    lesson: params.lesson,
    run: params.run,
    completionIdempotencyKey: params.completionIdempotencyKey,
    validateMastery: validateTopicMasteryState,
  });
}

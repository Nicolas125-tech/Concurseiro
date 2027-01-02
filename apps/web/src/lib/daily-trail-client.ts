import {
  completeDayUseCase,
  completeStudyBlockUseCase,
  getDailyTrailUseCase,
  getDayClosingSummaryUseCase,
  markTrailStepUseCase,
  type DailyLessonSummaryPort,
  type DailyTrailState,
  type DailyTrailStepKey,
  type DayClosingSummary,
  type DueReviewsSummaryPort,
  type GetDailyTrailUseCaseResult,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { validateDailyTrailState } from '@guara/shared-schemas';
import { emitGamificationXp } from './gamification-xp-emitter';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export const SYSTEM_DAILY_TRAIL_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let seq = 0;
export const CRYPTO_DAILY_TRAIL_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    seq += 1;
    return `dt-${Date.now()}-${seq}`;
  },
};

export const dailyTrailQueryKeys = {
  all: (accountId: string) => ['daily-trail', accountId] as const,
  state: (accountId: string, examProfileId: string | null, civilDate: string) =>
    ['daily-trail', accountId, examProfileId ?? 'none', civilDate] as const,
  summary: (accountId: string, civilDate: string) =>
    ['daily-trail', accountId, 'closing-summary', civilDate] as const,
};

export async function fetchDailyTrailData(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly dueReviewsPort?: DueReviewsSummaryPort;
  readonly dailyLessonPort?: DailyLessonSummaryPort;
}): Promise<GetDailyTrailUseCaseResult> {
  return getDailyTrailUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DAILY_TRAIL_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    ...(params.dueReviewsPort ? { dueReviewsPort: params.dueReviewsPort } : {}),
    ...(params.dailyLessonPort ? { dailyLessonPort: params.dailyLessonPort } : {}),
    validateState: validateDailyTrailState,
  });
}

export async function completeTrailStep(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly stepKey: DailyTrailStepKey;
  readonly dueReviewsCount: number;
  readonly lessonPendingCount: number;
  readonly questionsPendingCount: number;
  readonly reviewsReadFailed: boolean;
}): Promise<DailyTrailState> {
  return markTrailStepUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DAILY_TRAIL_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_DAILY_TRAIL_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    stepKey: params.stepKey,
    completed: true,
    dueReviewsCount: params.dueReviewsCount,
    lessonPendingCount: params.lessonPendingCount,
    questionsPendingCount: params.questionsPendingCount,
    reviewsReadFailed: params.reviewsReadFailed,
    validateState: validateDailyTrailState,
  });
}

export async function fetchDayClosingSummary(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
}): Promise<DayClosingSummary> {
  return getDayClosingSummaryUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DAILY_TRAIL_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
  });
}

export async function closeDailyTrail(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId: string;
}): Promise<{ readonly state: DailyTrailState; readonly summary: DayClosingSummary }> {
  return completeDayUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DAILY_TRAIL_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_DAILY_TRAIL_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    validateState: validateDailyTrailState,
  });
}

export async function completeTodayStudyBlock(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly blockId: string;
}): Promise<void> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_DAILY_TRAIL_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  await completeStudyBlockUseCase({
    storage,
    clock,
    accountId,
    examProfileId: params.examProfileId,
    blockId: params.blockId,
  });
  await emitGamificationXp({
    storage,
    clock,
    idGenerator: CRYPTO_DAILY_TRAIL_ID_GEN,
    accountId,
    xpInput: { source: 'study_block_completed' },
    idempotencyKey: `xp:study-block:${params.blockId}`,
    referenceId: params.blockId,
  });
}

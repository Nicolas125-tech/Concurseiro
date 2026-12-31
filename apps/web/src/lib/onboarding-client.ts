import {
  ONBOARDING_STATUS_SETTING_KEY,
  STUDY_ROUTINE_SETTING_KEY,
  completeOnboardingUseCase,
  skipOnboardingUseCase,
  type CompleteOnboardingResult,
  type OnboardingDraft,
  type OnboardingStatusSetting,
  type StudyRoutineSetting,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  getAppSetting,
  registerAccountResetListener,
  storageAdapter,
} from './storage-client';
import { useOnboardingDraft } from '../features/onboarding/useOnboardingDraft';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

const CRYPTO_ID_GENERATOR: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  },
};

registerAccountResetListener(() => {
  useOnboardingDraft.getState().resetDraft();
});

export async function getOnboardingStatus(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<OnboardingStatusSetting | null> {
  const raw = await getAppSetting(storage, accountId, ONBOARDING_STATUS_SETTING_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<OnboardingStatusSetting>;
    if (typeof parsed.completed !== 'boolean' || typeof parsed.skipped !== 'boolean') {
      return null;
    }
    return {
      completed: parsed.completed,
      skipped: parsed.skipped,
      ...(typeof parsed.completedAt === 'string' ? { completedAt: parsed.completedAt } : {}),
      ...(typeof parsed.activeExamProfileId === 'string'
        ? { activeExamProfileId: parsed.activeExamProfileId }
        : {}),
      ...(typeof parsed.includePublicSample === 'boolean'
        ? { includePublicSample: parsed.includePublicSample }
        : {}),
      ...(parsed.publicPackId !== undefined ? { publicPackId: parsed.publicPackId } : {}),
      ...(parsed.preferredMode === 'local' || parsed.preferredMode === 'ai'
        ? { preferredMode: parsed.preferredMode }
        : {}),
      ...(parsed.templateExamIds && typeof parsed.templateExamIds === 'object'
        ? { templateExamIds: parsed.templateExamIds }
        : {}),
    };
  } catch {
    return null;
  }
}

export async function getStudyRoutine(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<StudyRoutineSetting | null> {
  const raw = await getAppSetting(storage, accountId, STUDY_ROUTINE_SETTING_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StudyRoutineSetting>;
    if (
      typeof parsed.dailyMinutes !== 'number' ||
      !Array.isArray(parsed.studyDays) ||
      typeof parsed.updatedAt !== 'string'
    ) {
      return null;
    }
    return {
      dailyMinutes: parsed.dailyMinutes,
      studyDays: parsed.studyDays.filter((item): item is number => typeof item === 'number'),
      ...(typeof parsed.cutoffScore === 'number' ? { cutoffScore: parsed.cutoffScore } : {}),
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function completeOnboarding(
  draft: OnboardingDraft,
  options: {
    readonly storage?: StoragePort;
    readonly accountId?: string;
    readonly preferredMode?: 'local' | 'ai';
  } = {},
): Promise<CompleteOnboardingResult> {
  return completeOnboardingUseCase({
    draft,
    storage: options.storage ?? storageAdapter,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId: options.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    ...(options.preferredMode ? { preferredMode: options.preferredMode } : {}),
  });
}

export async function skipOnboarding(
  options: {
    readonly storage?: StoragePort;
    readonly accountId?: string;
  } = {},
): Promise<OnboardingStatusSetting> {
  return skipOnboardingUseCase({
    storage: options.storage ?? storageAdapter,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId: options.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
  });
}

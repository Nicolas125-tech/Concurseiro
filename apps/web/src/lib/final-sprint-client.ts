import {
  getFinalSprintManualEnabledUseCase,
  setFinalSprintManualEnabledUseCase,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  CRYPTO_QUESTION_SESSION_ID_GEN,
  SYSTEM_QUESTION_SESSION_CLOCK,
} from './question-session-client';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export const finalSprintQueryKeys = {
  all: (accountId: string) => ['final-sprint', accountId] as const,
  manual: (accountId: string, examProfileId: string | null) =>
    ['final-sprint', accountId, examProfileId ?? 'none', 'manual'] as const,
};

export async function fetchFinalSprintManualEnabled(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<boolean> {
  return getFinalSprintManualEnabledUseCase({
    storage,
    accountId,
    examProfileId,
  });
}

export async function updateFinalSprintManualEnabled(params: {
  readonly examProfileId: string;
  readonly enabled: boolean;
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
}): Promise<boolean> {
  return setFinalSprintManualEnabledUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_QUESTION_SESSION_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_QUESTION_SESSION_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    enabled: params.enabled,
  });
}

import {
  claimMissionBonusUseCase,
  getGamificationPrefsUseCase,
  getGamificationSnapshotUseCase,
  saveGamificationPrefsUseCase,
  type GamificationPrefs,
  type GamificationSnapshot,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  validateGamificationPrefs,
  validateXpEventRecord,
} from '@guara/shared-schemas';
import {
  CRYPTO_GAMIFICATION_ID_GEN,
  SYSTEM_GAMIFICATION_CLOCK,
  gamificationQueryKeys,
} from './gamification-xp-emitter';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export {
  CRYPTO_GAMIFICATION_ID_GEN,
  SYSTEM_GAMIFICATION_CLOCK,
  gamificationQueryKeys,
};

export async function fetchGamificationSnapshot(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
} = {}): Promise<GamificationSnapshot> {
  return getGamificationSnapshotUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_GAMIFICATION_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    validateXpEvent: validateXpEventRecord,
    validatePrefs: validateGamificationPrefs,
  });
}

export async function fetchGamificationPrefs(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<GamificationPrefs> {
  return getGamificationPrefsUseCase({
    storage,
    accountId,
    validator: validateGamificationPrefs,
  });
}

export async function saveGamificationPrefs(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly prefs: unknown;
}) {
  return saveGamificationPrefsUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_GAMIFICATION_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_GAMIFICATION_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    prefs: params.prefs,
    validator: validateGamificationPrefs,
  });
}

export async function claimMissionBonus(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly missionId: string;
}) {
  return claimMissionBonusUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_GAMIFICATION_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_GAMIFICATION_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    missionId: params.missionId,
    validateXpEvent: validateXpEventRecord,
    validatePrefs: validateGamificationPrefs,
  });
}

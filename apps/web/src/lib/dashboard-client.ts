import {
  getHomeLayoutPrefsUseCase,
  getPerformanceSnapshotUseCase,
  resetHomeLayoutPrefsUseCase,
  saveHomeLayoutPrefsUseCase,
  type HomeLayoutPrefs,
  type MockExamRun,
  type PerformanceSnapshot,
} from '@guara/core';
import type { ClockPort, EntityId, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { parseHomeLayoutPrefsJson } from '@guara/shared-schemas';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export const SYSTEM_DASHBOARD_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let dashSeq = 0;
export const CRYPTO_DASHBOARD_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    dashSeq += 1;
    return `dash-${Date.now()}-${dashSeq}`;
  },
};

export const dashboardQueryKeys = {
  all: (accountId: string) => ['dashboard', accountId] as const,
  homeLayout: (accountId: string) => ['dashboard', accountId, 'home-layout'] as const,
  performance: (accountId: string, examProfileId: string | null, civilDate: string) =>
    ['dashboard', accountId, 'performance', examProfileId ?? 'all', civilDate] as const,
};

export async function fetchHomeLayoutPrefs(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<HomeLayoutPrefs> {
  return getHomeLayoutPrefsUseCase({
    storage,
    accountId,
    parseJson: parseHomeLayoutPrefsJson,
  });
}

export async function saveHomeLayoutPrefs(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly prefs: HomeLayoutPrefs;
}): Promise<HomeLayoutPrefs> {
  return saveHomeLayoutPrefsUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DASHBOARD_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_DASHBOARD_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    prefs: params.prefs,
  });
}

export async function resetHomeLayoutPrefsRemote(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
}): Promise<HomeLayoutPrefs> {
  return resetHomeLayoutPrefsUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DASHBOARD_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_DASHBOARD_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
  });
}

export async function fetchPerformanceSnapshot(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId?: EntityId | null;
  readonly listMockHistory?: (args: {
    readonly storage: StoragePort;
    readonly accountId: string;
    readonly examProfileId: EntityId;
  }) => Promise<readonly MockExamRun[]>;
}): Promise<PerformanceSnapshot> {
  return getPerformanceSnapshotUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_DASHBOARD_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    ...(params.examProfileId !== undefined ? { examProfileId: params.examProfileId } : {}),
    ...(params.listMockHistory ? { listMockHistory: params.listMockHistory } : {}),
  });
}

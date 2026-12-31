import {
  ManagedQuotaStubAdapter,
  createAiProvider,
  type AiFetchFn,
} from '@guara/adapters-ai';
import { MemoryVaultAdapter } from '@guara/adapters-platform';
import {
  AiCircuitBreaker,
  AiRouter,
  DEFAULT_AI_TIMEOUT_MS,
  buildProviderSecretKey,
  clampAiTimeoutMs,
  maskApiKey,
  type AiConnectionTestResult,
  type AiProviderConfig,
  type AiProviderKind,
  type AiQuotaSnapshot,
  type AiTaskKey,
  type AiTaskRoute,
  type AiTaskRouteFallback,
  type LoggerPort,
  type QuotaExhaustedBehavior,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  getAppSetting,
  registerAccountResetListener,
  setAppSetting,
  storageAdapter,
} from './storage-client';

export const AI_QUOTA_BEHAVIOR_SETTING_KEY = 'ai_quota_exhausted_behavior';

export const memoryVaultAdapter = new MemoryVaultAdapter();
export const managedQuotaAdapter = new ManagedQuotaStubAdapter();

registerAccountResetListener(() => {
  void memoryVaultAdapter.clear();
});

const SYSTEM_CLOCK = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

const REDACTED_LOGGER: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `ai-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function listAiProviders(
  storage: StoragePort = storageAdapter,
  accountId = 'local',
  vault: MemoryVaultAdapter = memoryVaultAdapter,
): Promise<readonly AiProviderConfig[]> {
  const rows = await storage.list<AiProviderConfig>('ai_provider_configs', { accountId });
  const enriched = await Promise.all(
    rows.map(async (row) => {
      const secret = await vault.get(buildProviderSecretKey(row.id));
      const hasSecret = secret !== null && secret.trim().length > 0;
      return {
        ...row,
        hasSecret,
        ...(hasSecret ? { secretHint: maskApiKey(secret) } : {}),
      };
    }),
  );
  return enriched.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface SaveAiProviderInput {
  readonly id?: string;
  readonly name: string;
  readonly kind: AiProviderKind;
  readonly baseUrl: string;
  readonly models: readonly string[];
  readonly enabled: boolean;
  readonly persistSecretOptIn: boolean;
  readonly timeoutMs: number;
  readonly apiKeyInput?: string;
  readonly clearSecret?: boolean;
}

export async function saveAiProvider(
  input: SaveAiProviderInput,
  storage: StoragePort = storageAdapter,
  accountId = 'local',
  vault: MemoryVaultAdapter = memoryVaultAdapter,
): Promise<AiProviderConfig> {
  const now = new Date().toISOString();
  const existing = input.id
    ? await storage.getById<AiProviderConfig>('ai_provider_configs', accountId, input.id)
    : null;
  const providerId = existing?.id ?? input.id ?? createUuid();
  const secretKey = buildProviderSecretKey(providerId);

  const trimmedSecret = input.apiKeyInput?.trim() ?? '';
  if (input.clearSecret) {
    await vault.delete(secretKey);
  } else if (trimmedSecret.length > 0) {
    await vault.setWithPersistence(secretKey, trimmedSecret, input.persistSecretOptIn);
  } else if (existing) {
    const currentSecret = await vault.get(secretKey);
    if (currentSecret) {
      await vault.setWithPersistence(secretKey, currentSecret, input.persistSecretOptIn);
    }
  }

  const storedSecret = await vault.get(secretKey);
  const hasSecret = storedSecret !== null && storedSecret.trim().length > 0;
  const secretHint = hasSecret ? maskApiKey(storedSecret) : undefined;

  const record: AiProviderConfig = {
    id: providerId,
    accountId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    name: input.name.trim(),
    kind: input.kind,
    baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
    models: input.models.map((item) => item.trim()).filter((item) => item.length > 0),
    enabled: input.enabled,
    hasSecret,
    ...(secretHint ? { secretHint } : {}),
    persistSecretOptIn: input.persistSecretOptIn,
    timeoutMs: clampAiTimeoutMs(input.timeoutMs || DEFAULT_AI_TIMEOUT_MS),
  };

  return storage.put('ai_provider_configs', record);
}

export async function toggleAiProviderEnabled(
  provider: AiProviderConfig,
  enabled: boolean,
  storage: StoragePort = storageAdapter,
): Promise<AiProviderConfig> {
  const updated: AiProviderConfig = {
    id: provider.id,
    accountId: provider.accountId,
    createdAt: provider.createdAt,
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    revision: provider.revision + 1,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    models: provider.models,
    enabled,
    hasSecret: provider.hasSecret,
    ...(provider.secretHint ? { secretHint: provider.secretHint } : {}),
    persistSecretOptIn: provider.persistSecretOptIn,
    timeoutMs: provider.timeoutMs,
  };
  return storage.put('ai_provider_configs', updated);
}

export async function removeAiProvider(
  providerId: string,
  storage: StoragePort = storageAdapter,
  accountId = 'local',
  vault: MemoryVaultAdapter = memoryVaultAdapter,
): Promise<void> {
  await vault.delete(buildProviderSecretKey(providerId));
  await storage.softDelete('ai_provider_configs', accountId, providerId, new Date().toISOString());

  const routes = await listAiTaskRoutes(storage, accountId);
  for (const route of routes) {
    if (route.primaryProviderId === providerId) {
      await storage.softDelete('ai_task_routes', accountId, route.id, new Date().toISOString());
      continue;
    }
    const nextFallbacks = route.fallbackChain.filter((item) => item.providerId !== providerId);
    if (nextFallbacks.length !== route.fallbackChain.length) {
      await saveAiTaskRoute(
        {
          taskKey: route.taskKey,
          primaryProviderId: route.primaryProviderId,
          primaryModel: route.primaryModel,
          fallbackChain: nextFallbacks,
        },
        storage,
        accountId,
      );
    }
  }
}

export async function listAiTaskRoutes(
  storage: StoragePort = storageAdapter,
  accountId = 'local',
): Promise<readonly AiTaskRoute[]> {
  return storage.list<AiTaskRoute>('ai_task_routes', { accountId });
}

export interface SaveAiTaskRouteInput {
  readonly taskKey: AiTaskKey;
  readonly primaryProviderId: string;
  readonly primaryModel: string;
  readonly fallbackChain: readonly AiTaskRouteFallback[];
}

export async function saveAiTaskRoute(
  input: SaveAiTaskRouteInput,
  storage: StoragePort = storageAdapter,
  accountId = 'local',
): Promise<AiTaskRoute> {
  const now = new Date().toISOString();
  const existing = (await listAiTaskRoutes(storage, accountId)).find(
    (row) => row.taskKey === input.taskKey,
  );
  const record: AiTaskRoute = {
    id: existing?.id ?? createUuid(),
    accountId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    taskKey: input.taskKey,
    primaryProviderId: input.primaryProviderId,
    primaryModel: input.primaryModel.trim(),
    fallbackChain: input.fallbackChain,
  };
  return storage.put('ai_task_routes', record);
}

export async function deleteAiTaskRoute(
  taskKey: AiTaskKey,
  storage: StoragePort = storageAdapter,
  accountId = 'local',
): Promise<void> {
  const existing = (await listAiTaskRoutes(storage, accountId)).find(
    (row) => row.taskKey === taskKey,
  );
  if (existing) {
    await storage.softDelete('ai_task_routes', accountId, existing.id, new Date().toISOString());
  }
}

export async function getManagedQuotaSnapshot(
  storage: StoragePort = storageAdapter,
  accountId = 'local',
  quotaAdapter: ManagedQuotaStubAdapter = managedQuotaAdapter,
): Promise<AiQuotaSnapshot> {
  const raw = await getAppSetting(storage, accountId, AI_QUOTA_BEHAVIOR_SETTING_KEY);
  if (raw === 'offline_no_ai' || raw === 'fallback_local_or_byok') {
    quotaAdapter.setExhaustedBehavior(raw);
  }
  return quotaAdapter.getQuota();
}

export async function saveQuotaExhaustedBehavior(
  behavior: QuotaExhaustedBehavior,
  storage: StoragePort = storageAdapter,
  accountId = 'local',
  quotaAdapter: ManagedQuotaStubAdapter = managedQuotaAdapter,
): Promise<AiQuotaSnapshot> {
  quotaAdapter.setExhaustedBehavior(behavior);
  await setAppSetting(storage, accountId, AI_QUOTA_BEHAVIOR_SETTING_KEY, behavior);
  return quotaAdapter.getQuota();
}

export async function testAiProviderConnection(
  provider: AiProviderConfig,
  options: {
    readonly vault?: MemoryVaultAdapter;
    readonly managedAdapter?: ManagedQuotaStubAdapter;
    readonly fetchFn?: AiFetchFn;
  } = {},
): Promise<AiConnectionTestResult> {
  const vault = options.vault ?? memoryVaultAdapter;
  const apiKey = await vault.get(buildProviderSecretKey(provider.id));
  const adapter = createAiProvider(provider, {
    managedAdapter: options.managedAdapter ?? managedQuotaAdapter,
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });
  return adapter.testConnection({
    baseUrl: provider.baseUrl,
    apiKey,
    timeoutMs: provider.timeoutMs,
  });
}

export function createWebAiRouter(options: {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly vault?: MemoryVaultAdapter;
  readonly managedAdapter?: ManagedQuotaStubAdapter;
  readonly fetchFn?: AiFetchFn;
  readonly logger?: LoggerPort;
} = {}): AiRouter {
  const storage = options.storage ?? storageAdapter;
  const accountId = options.accountId ?? 'local';
  const vault = options.vault ?? memoryVaultAdapter;
  const managedAdapter = options.managedAdapter ?? managedQuotaAdapter;

  return new AiRouter({
    getProviders: () => listAiProviders(storage, accountId, vault),
    getRoute: async (taskKey) =>
      (await listAiTaskRoutes(storage, accountId)).find((row) => row.taskKey === taskKey) ?? null,
    quotaPort: managedAdapter,
    vault,
    clock: SYSTEM_CLOCK,
    logger: options.logger ?? REDACTED_LOGGER,
    circuitBreaker: new AiCircuitBreaker({ clock: SYSTEM_CLOCK }),
    providerFactory: (config) =>
      createAiProvider(config, {
        managedAdapter,
        ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      }),
  });
}

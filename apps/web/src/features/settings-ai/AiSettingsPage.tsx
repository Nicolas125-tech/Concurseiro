import { useCallback, useEffect, useState } from 'react';
import type { ManagedQuotaStubAdapter, AiFetchFn } from '@guara/adapters-ai';
import type { MemoryVaultAdapter } from '@guara/adapters-platform';
import type {
  AiProviderConfig,
  AiQuotaSnapshot,
  AiTaskKey,
  AiTaskRoute,
  QuotaExhaustedBehavior,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  deleteAiTaskRoute,
  getManagedQuotaSnapshot,
  listAiProviders,
  listAiTaskRoutes,
  managedQuotaAdapter as defaultQuotaAdapter,
  memoryVaultAdapter as defaultVaultAdapter,
  removeAiProvider,
  saveAiProvider,
  saveAiTaskRoute,
  saveQuotaExhaustedBehavior,
  testAiProviderConnection,
  toggleAiProviderEnabled,
  type SaveAiProviderInput,
  type SaveAiTaskRouteInput,
} from '../../lib/ai-client';
import { storageAdapter as defaultStorageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { ManagedQuotaCard } from './ManagedQuotaCard';
import { ProviderFormDialog } from './ProviderFormDialog';
import { ProviderListSection } from './ProviderListSection';
import { TaskRoutingSection } from './TaskRoutingSection';

export interface AiSettingsPageProps {
  readonly storage?: StoragePort;
  readonly vault?: MemoryVaultAdapter;
  readonly quotaAdapter?: ManagedQuotaStubAdapter;
  readonly fetchFn?: AiFetchFn;
  readonly accountId?: string;
}

const DEFAULT_QUOTA: AiQuotaSnapshot = {
  plan: 'free',
  usedUnits: 0,
  limitUnits: 0,
  resetsAt: null,
  exhaustedBehavior: 'fallback_local_or_byok',
};

export function AiSettingsPage({
  storage = defaultStorageAdapter,
  vault = defaultVaultAdapter,
  quotaAdapter = defaultQuotaAdapter,
  fetchFn,
  accountId: accountIdProp,
}: AiSettingsPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const [quota, setQuota] = useState<AiQuotaSnapshot>(DEFAULT_QUOTA);
  const [providers, setProviders] = useState<readonly AiProviderConfig[]>([]);
  const [routes, setRoutes] = useState<readonly AiTaskRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<AiProviderConfig | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [nextQuota, nextProviders, nextRoutes] = await Promise.all([
      getManagedQuotaSnapshot(storage, accountId, quotaAdapter),
      listAiProviders(storage, accountId, vault),
      listAiTaskRoutes(storage, accountId),
    ]);
    setQuota(nextQuota);
    setProviders(nextProviders);
    setRoutes(nextRoutes);
  }, [accountId, quotaAdapter, storage, vault]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getManagedQuotaSnapshot(storage, accountId, quotaAdapter),
      listAiProviders(storage, accountId, vault),
      listAiTaskRoutes(storage, accountId),
    ])
      .then(([nextQuota, nextProviders, nextRoutes]) => {
        if (!active) {
          return;
        }
        setQuota(nextQuota);
        setProviders(nextProviders);
        setRoutes(nextRoutes);
      })
      .catch((error: unknown) => {
        if (active) {
          setPageError(
            error instanceof Error
              ? error.message
              : 'Não foi possível carregar as configurações de IA.',
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [accountId, quotaAdapter, storage, vault]);

  async function runAction(action: () => Promise<void>) {
    setPageError(null);
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'Não foi possível concluir a operação.',
      );
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProvider(input: SaveAiProviderInput) {
    setPageError(null);
    setBusy(true);
    try {
      await saveAiProvider(input, storage, accountId, vault);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleEnabled(provider: AiProviderConfig, enabled: boolean) {
    await runAction(async () => {
      await toggleAiProviderEnabled(provider, enabled, storage);
    }).catch(() => undefined);
  }

  async function handleRemoveProvider(providerId: string) {
    await runAction(async () => {
      await removeAiProvider(providerId, storage, accountId, vault);
    }).catch(() => undefined);
  }

  async function handleChangeQuotaBehavior(behavior: QuotaExhaustedBehavior) {
    await runAction(async () => {
      await saveQuotaExhaustedBehavior(behavior, storage, accountId, quotaAdapter);
    }).catch(() => undefined);
  }

  async function handleSaveRoute(input: SaveAiTaskRouteInput) {
    await runAction(async () => {
      await saveAiTaskRoute(input, storage, accountId);
    }).catch(() => undefined);
  }

  async function handleClearRoute(taskKey: AiTaskKey) {
    await runAction(async () => {
      await deleteAiTaskRoute(taskKey, storage, accountId);
    }).catch(() => undefined);
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          IA e provedores
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          Gerencie cota mensal, Ollama local, provedores próprios e ordem de resposta por tarefa.
        </p>
      </div>

      {pageError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {pageError}
        </p>
      ) : null}

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Carregando provedores…
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          <ManagedQuotaCard
            quota={quota}
            busy={busy}
            onChangeBehavior={(behavior) => void handleChangeQuotaBehavior(behavior)}
          />

          <ProviderListSection
            providers={providers}
            busy={busy}
            onAdd={() => {
              setEditingProvider(null);
              setDialogOpen(true);
            }}
            onEdit={(provider) => {
              setEditingProvider(provider);
              setDialogOpen(true);
            }}
            onToggleEnabled={handleToggleEnabled}
            onRemove={handleRemoveProvider}
            onTestConnection={(provider) =>
              testAiProviderConnection(provider, {
                vault,
                managedAdapter: quotaAdapter,
                ...(fetchFn ? { fetchFn } : {}),
              })
            }
          />

          <TaskRoutingSection
            providers={providers}
            routes={routes}
            busy={busy}
            onSaveRoute={handleSaveRoute}
            onClearRoute={handleClearRoute}
          />
        </div>
      )}

      <ProviderFormDialog
        open={dialogOpen}
        editingProvider={editingProvider}
        busy={busy}
        onOpenChange={setDialogOpen}
        onSave={handleSaveProvider}
      />
    </div>
  );
}

export default AiSettingsPage;

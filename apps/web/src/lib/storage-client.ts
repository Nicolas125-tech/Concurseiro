import { QueryClient } from '@tanstack/react-query';
import { DexieIndexedDbAdapter } from '@guara/adapters-storage';
import type { QuickLogParsed } from '@guara/core';
import type { EntityRecord, OutboxEntry, StoragePort } from '@guara/core/ports';
import { useUiStore } from '../stores/ui.store';

export const DEFAULT_LOCAL_ACCOUNT_ID = 'local';
export const LOCAL_MODE_SETTING_KEY = 'local_mode_accepted';
export const ACTIVE_EXAM_SETTING_KEY = 'active_exam_profile';

export interface ExamOption {
  readonly id: string;
  readonly label: string;
}

export const DEFAULT_EXAM_OPTIONS: readonly ExamOption[] = [
  { id: 'geral', label: 'Plano Geral' },
  { id: 'adm', label: 'Carreira Administrativa' },
  { id: 'policial', label: 'Carreira Policial' },
];

export interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export interface SessionLogRecord extends EntityRecord {
  readonly startedAt: string;
  readonly idempotencyKey: string;
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly subjectQuery: string;
  readonly board?: string;
}

export interface XpEventRecord extends EntityRecord {
  readonly idempotencyKey: string;
  readonly points: number;
  readonly reason: string;
}

export interface ActivityRecord extends EntityRecord {
  readonly title: string;
  readonly detail: string;
  readonly status: 'active' | 'done' | 'error';
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: false,
    },
  },
});

export const storageAdapter: StoragePort = new DexieIndexedDbAdapter();

function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function getAppSetting(
  storage: StoragePort,
  accountId: string,
  key: string,
): Promise<string | null> {
  const settings = await storage.list<AppSettingRecord>('app_settings', { accountId });
  return settings.find((item) => item.key === key)?.value ?? null;
}

export async function setAppSetting(
  storage: StoragePort,
  accountId: string,
  key: string,
  value: string,
): Promise<void> {
  const now = new Date().toISOString();
  const existing = (await storage.list<AppSettingRecord>('app_settings', { accountId })).find(
    (item) => item.key === key,
  );
  const record: AppSettingRecord = {
    id: existing?.id ?? createUuid(),
    accountId,
    key,
    value,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
  };
  await storage.put('app_settings', record);
}

export async function getLocalModeAccepted(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<boolean> {
  return (await getAppSetting(storage, accountId, LOCAL_MODE_SETTING_KEY)) === 'true';
}

export async function setLocalModeAccepted(
  accepted: boolean,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<void> {
  await setAppSetting(storage, accountId, LOCAL_MODE_SETTING_KEY, accepted ? 'true' : 'false');
}

export async function listActivities(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly ActivityRecord[]> {
  const rows = await storage.list<ActivityRecord>('activities', { accountId });
  return [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface QuickLogSavedSummary {
  readonly sessionId: string;
  readonly xpPoints: number;
  readonly parsed: QuickLogParsed;
}

export async function recordQuickLog(
  parsed: QuickLogParsed,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<QuickLogSavedSummary> {
  const now = new Date().toISOString();
  const sessionId = createUuid();
  const idempotencyKey = `quick-log:${sessionId}`;

  const sessionRecord: SessionLogRecord = {
    id: sessionId,
    accountId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    startedAt: now,
    idempotencyKey,
    totalQuestions: parsed.totalQuestions,
    correctQuestions: parsed.correctQuestions,
    subjectQuery: parsed.subjectQuery,
    ...(parsed.board ? { board: parsed.board } : {}),
  };

  const xpPoints = parsed.correctQuestions * 10;
  const xpRecord: XpEventRecord = {
    id: createUuid(),
    accountId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    idempotencyKey: `xp:${idempotencyKey}`,
    points: xpPoints,
    reason: 'quick-log',
  };

  const detail = parsed.board
    ? `${parsed.correctQuestions}/${parsed.totalQuestions} em ${parsed.subjectQuery} (${parsed.board})`
    : `${parsed.correctQuestions}/${parsed.totalQuestions} em ${parsed.subjectQuery}`;

  const activityRecord: ActivityRecord = {
    id: createUuid(),
    accountId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    title: 'Sessão registrada',
    detail,
    status: 'done',
  };

  const outboxEntry: OutboxEntry = {
    id: createUuid(),
    accountId,
    entityType: 'session_logs',
    entityId: sessionId,
    operation: 'upsert',
    payloadJson: JSON.stringify(sessionRecord),
    idempotencyKey: `outbox:${idempotencyKey}`,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };

  await storage.put('session_logs', sessionRecord);
  await storage.put('xp_events', xpRecord);
  await storage.put('activities', activityRecord);
  await storage.enqueueOutbox(outboxEntry);

  return {
    sessionId,
    xpPoints,
    parsed,
  };
}

type AccountResetListener = (accountId: string) => void;
const accountResetListeners = new Set<AccountResetListener>();

export function registerAccountResetListener(listener: AccountResetListener): () => void {
  accountResetListeners.add(listener);
  return () => {
    accountResetListeners.delete(listener);
  };
}

export function resetClientCaches(
  accountId: string,
  targetQueryClient: QueryClient = queryClient,
): void {
  targetQueryClient.clear();
  useUiStore.getState().resetForAccount(accountId);
  for (const listener of accountResetListeners) {
    listener(accountId);
  }
}

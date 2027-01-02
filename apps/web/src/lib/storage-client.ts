import { QueryClient } from '@tanstack/react-query';
import { DexieIndexedDbAdapter } from '@guara/adapters-storage';
import {
  APPEARANCE_STORAGE_KEY,
  calculateXpForSource,
  exportBackupEnvelope,
  exportStudyHistoryCsv,
  grantXpUseCase,
  resolveDefaultTimezone,
  wipeLocalDataUseCase,
  type AppearancePreferences,
  type BackupImportPreview,
  type BackupSessionLogRecord,
  type BackupXpEventRecord,
  type ErrorEntry,
  type ExamProfileRecord,
  type Flashcard,
  type FlashcardDeck,
  type GuaraBackupData,
  type GuaraBackupEnvelope,
  type MicroLesson,
  type MockExamRun,
  type QuestionAttempt,
  type QuestionReport,
  type QuickLogParsed,
  type StudyBlock,
  type TaxonomyAlias,
  type TopicMasteryState,
  type UserProfileLocal,
  type WipeLocalDataResult,
} from '@guara/core';
import type { EntityRecord, OutboxEntry, StoragePort } from '@guara/core/ports';
import { useUiStore } from '../stores/ui.store';

export const DEFAULT_LOCAL_ACCOUNT_ID = 'local';
export const LOCAL_MODE_SETTING_KEY = 'local_mode_accepted';
export const ACTIVE_EXAM_SETTING_KEY = 'active_exam_profile';
export const USER_PROFILE_SETTING_KEY = 'user_profile_local';
export const LEGACY_THEME_STORAGE_KEY = 'guara_visual_theme';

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

export type SessionLogRecord = BackupSessionLogRecord;

export type XpEventRecord = BackupXpEventRecord;

export type ActivityStatus =
  | 'active'
  | 'running'
  | 'done'
  | 'completed'
  | 'error'
  | 'failed'
  | 'cancelled';

export interface ActivityRecord extends EntityRecord {
  readonly title: string;
  readonly detail: string;
  readonly status: ActivityStatus;
  readonly label?: string;
  readonly progress?: number;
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

export async function getUserProfile(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<UserProfileLocal | null> {
  const raw = await getAppSetting(storage, accountId, USER_PROFILE_SETTING_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<UserProfileLocal>;
    if (typeof parsed.displayName !== 'string' || typeof parsed.timezone !== 'string') {
      return null;
    }
    return {
      displayName: parsed.displayName,
      timezone: parsed.timezone || resolveDefaultTimezone(),
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function saveUserProfile(
  input: { readonly displayName: string; readonly timezone: string },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<UserProfileLocal> {
  const profile: UserProfileLocal = {
    displayName: input.displayName.trim(),
    timezone: input.timezone.trim() || resolveDefaultTimezone(),
    updatedAt: new Date().toISOString(),
  };
  await setAppSetting(storage, accountId, USER_PROFILE_SETTING_KEY, JSON.stringify(profile));
  return profile;
}

export async function listExamProfiles(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly ExamProfileRecord[]> {
  const rows = await storage.list<ExamProfileRecord>('exam_profiles', { accountId });
  return [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface SaveExamProfileInput {
  readonly id?: string;
  readonly name: string;
  readonly category: string;
  readonly questionFormat: ExamProfileRecord['questionFormat'];
  readonly targetExam: string;
  readonly level: ExamProfileRecord['level'];
  readonly aiGuidelines: string;
  readonly radarArea: string;
  readonly radarKeywords: readonly string[];
  readonly board?: string;
  readonly examDate?: string | null;
  readonly status?: ExamProfileRecord['status'];
}

export async function saveExamProfile(
  input: SaveExamProfileInput,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamProfileRecord> {
  const now = new Date().toISOString();
  const existing = input.id
    ? await storage.getById<ExamProfileRecord>('exam_profiles', accountId, input.id)
    : null;

  const trimmedBoard = input.board?.trim();
  const record: ExamProfileRecord = {
    id: existing?.id ?? input.id ?? createUuid(),
    accountId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    name: input.name.trim(),
    category: input.category.trim(),
    questionFormat: input.questionFormat,
    targetExam: input.targetExam.trim(),
    level: input.level,
    aiGuidelines: input.aiGuidelines.trim(),
    radarArea: input.radarArea.trim(),
    radarKeywords: input.radarKeywords.map((kw) => kw.trim()).filter((kw) => kw.length > 0),
    ...(trimmedBoard ? { board: trimmedBoard } : {}),
    ...(input.examDate !== undefined ? { examDate: input.examDate } : {}),
    status: input.status ?? existing?.status ?? 'active',
  };

  return storage.put('exam_profiles', record);
}

export async function setExamProfileArchived(
  id: string,
  archived: boolean,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamProfileRecord | null> {
  const existing = await storage.getById<ExamProfileRecord>('exam_profiles', accountId, id);
  if (!existing) {
    return null;
  }
  const now = new Date().toISOString();
  const updated: ExamProfileRecord = {
    ...existing,
    status: archived ? 'archived' : 'active',
    updatedAt: now,
    revision: existing.revision + 1,
  };
  return storage.put('exam_profiles', updated);
}

export async function deleteExamProfile(
  id: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<void> {
  await storage.softDelete('exam_profiles', accountId, id, new Date().toISOString());
}

export async function listSessionLogs(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly BackupSessionLogRecord[]> {
  const rows = await storage.list<BackupSessionLogRecord>('session_logs', { accountId });
  return [...rows].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function listXpEvents(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly BackupXpEventRecord[]> {
  return storage.list<BackupXpEventRecord>('xp_events', { accountId });
}

export async function listActivities(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly ActivityRecord[]> {
  const rows = await storage.list<ActivityRecord>('activities', { accountId });
  return [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface UpsertActivityInput {
  readonly id?: string;
  readonly label: string;
  readonly detail: string;
  readonly status: ActivityStatus;
  readonly progress?: number;
}

export async function upsertActivityRecord(
  input: UpsertActivityInput,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ActivityRecord> {
  const now = new Date().toISOString();
  const existing = input.id
    ? await storage.getById<ActivityRecord>('activities', accountId, input.id)
    : null;
  const clampedProgress =
    input.progress !== undefined && Number.isFinite(input.progress)
      ? Math.min(100, Math.max(0, Math.round(input.progress)))
      : undefined;

  const record: ActivityRecord = {
    id: existing?.id ?? input.id ?? createUuid(),
    accountId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    title: input.label,
    label: input.label,
    detail: input.detail,
    status: input.status,
    ...(clampedProgress !== undefined ? { progress: clampedProgress } : {}),
  };

  return storage.put('activities', record);
}

export async function listStudyBlocks(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly StudyBlock[]> {
  return storage.list<StudyBlock>('study_blocks', { accountId });
}

export async function listQuestionAttempts(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly QuestionAttempt[]> {
  return storage.list<QuestionAttempt>('question_attempts', { accountId });
}

export async function listQuestionReports(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly QuestionReport[]> {
  return storage.list<QuestionReport>('question_reports', { accountId });
}

export async function listMockExamRuns(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly MockExamRun[]> {
  return storage.list<MockExamRun>('mock_exam_runs', { accountId });
}

export async function listErrorEntries(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly ErrorEntry[]> {
  return storage.list<ErrorEntry>('error_entries', { accountId });
}

export async function listFlashcardDecks(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly FlashcardDeck[]> {
  return storage.list<FlashcardDeck>('flashcard_decks', { accountId });
}

export async function listFlashcards(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly Flashcard[]> {
  return storage.list<Flashcard>('flashcards', { accountId });
}

export async function listLearningLessonCache(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly MicroLesson[]> {
  return storage.list<MicroLesson>('learning_lesson_cache', { accountId });
}

export async function listLearningProgress(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly TopicMasteryState[]> {
  return storage.list<TopicMasteryState>('learning_progress', { accountId });
}

export async function listTaxonomyAliases(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly TaxonomyAlias[]> {
  return storage.list<TaxonomyAlias>('taxonomy_aliases', { accountId });
}

export async function collectBackupSnapshot(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
  appearance?: AppearancePreferences,
): Promise<GuaraBackupData> {
  const [
    profile,
    examProfiles,
    sessionLogs,
    xpEvents,
    studyBlocks,
    questionAttempts,
    questionReports,
    mockExamRuns,
    errorEntries,
    flashcardDecks,
    flashcards,
    learningLessonCache,
    learningProgress,
    taxonomyAliases,
  ] = await Promise.all([
    getUserProfile(storage, accountId),
    listExamProfiles(storage, accountId),
    listSessionLogs(storage, accountId),
    listXpEvents(storage, accountId),
    listStudyBlocks(storage, accountId),
    listQuestionAttempts(storage, accountId),
    listQuestionReports(storage, accountId),
    listMockExamRuns(storage, accountId),
    listErrorEntries(storage, accountId),
    listFlashcardDecks(storage, accountId),
    listFlashcards(storage, accountId),
    listLearningLessonCache(storage, accountId),
    listLearningProgress(storage, accountId),
    listTaxonomyAliases(storage, accountId),
  ]);

  return {
    profile,
    examProfiles,
    sessionLogs,
    xpEvents,
    ...(studyBlocks.length > 0 ? { studyBlocks } : {}),
    ...(questionAttempts.length > 0 ? { questionAttempts } : {}),
    ...(questionReports.length > 0 ? { questionReports } : {}),
    ...(mockExamRuns.length > 0 ? { mockExamRuns } : {}),
    ...(errorEntries.length > 0 ? { errorEntries } : {}),
    ...(flashcardDecks.length > 0 ? { flashcardDecks } : {}),
    ...(flashcards.length > 0 ? { flashcards } : {}),
    ...(learningLessonCache.length > 0 ? { learningLessonCache } : {}),
    ...(learningProgress.length > 0 ? { learningProgress } : {}),
    ...(taxonomyAliases.length > 0 ? { taxonomy_aliases: taxonomyAliases } : {}),
    ...(appearance ? { appearance } : {}),
  };
}

export async function createLocalBackupEnvelope(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
  appearance?: AppearancePreferences,
): Promise<GuaraBackupEnvelope> {
  const data = await collectBackupSnapshot(storage, accountId, appearance);
  return exportBackupEnvelope({ data });
}

export async function applyBackupImport(
  preview: BackupImportPreview,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
  applyAppearanceFn?: (appearance: AppearancePreferences) => void,
): Promise<void> {
  if (preview.envelope.data.profile) {
    await saveUserProfile(
      {
        displayName: preview.envelope.data.profile.displayName,
        timezone: preview.envelope.data.profile.timezone,
      },
      storage,
      accountId,
    );
  }

  if (preview.newRecords.examProfiles.length > 0) {
    const scopedExams = preview.newRecords.examProfiles.map((exam) => ({
      ...exam,
      accountId,
    }));
    await storage.putMany('exam_profiles', scopedExams);
  }

  if (preview.newRecords.sessionLogs.length > 0) {
    const scopedSessions = preview.newRecords.sessionLogs.map((session) => ({
      ...session,
      accountId,
    }));
    await storage.putMany('session_logs', scopedSessions);
  }

  if (preview.newRecords.xpEvents.length > 0) {
    const scopedXp = preview.newRecords.xpEvents.map((xp) => ({
      ...xp,
      accountId,
    }));
    await storage.putMany('xp_events', scopedXp);
  }

  if (preview.newRecords.studyBlocks.length > 0) {
    const scopedBlocks = preview.newRecords.studyBlocks.map((block) => ({
      ...block,
      accountId,
    }));
    await storage.putMany('study_blocks', scopedBlocks);
  }

  if (preview.newRecords.questionAttempts.length > 0) {
    const scopedAttempts = preview.newRecords.questionAttempts.map((attempt) => ({
      ...attempt,
      accountId,
    }));
    await storage.putMany('question_attempts', scopedAttempts);
  }

  if (preview.newRecords.questionReports.length > 0) {
    const scopedReports = preview.newRecords.questionReports.map((report) => ({
      ...report,
      accountId,
    }));
    await storage.putMany('question_reports', scopedReports);
  }

  if (preview.newRecords.mockExamRuns.length > 0) {
    const scopedRuns = preview.newRecords.mockExamRuns.map((run) => ({
      ...run,
      accountId,
    }));
    await storage.putMany('mock_exam_runs', scopedRuns);
  }

  if (preview.newRecords.errorEntries.length > 0) {
    const scopedErrors = preview.newRecords.errorEntries.map((entry) => ({
      ...entry,
      accountId,
    }));
    await storage.putMany('error_entries', scopedErrors);
  }

  if (preview.newRecords.flashcardDecks.length > 0) {
    const scopedDecks = preview.newRecords.flashcardDecks.map((deck) => ({
      ...deck,
      accountId,
    }));
    await storage.putMany('flashcard_decks', scopedDecks);
  }

  if (preview.newRecords.flashcards.length > 0) {
    const scopedCards = preview.newRecords.flashcards.map((card) => ({
      ...card,
      accountId,
    }));
    await storage.putMany('flashcards', scopedCards);
  }

  if (preview.newRecords.learningLessonCache.length > 0) {
    const scopedLessons = preview.newRecords.learningLessonCache.map((lesson) => ({
      ...lesson,
      accountId,
    }));
    await storage.putMany('learning_lesson_cache', scopedLessons);
  }

  if (preview.newRecords.learningProgress.length > 0) {
    const scopedProgress = preview.newRecords.learningProgress.map((progress) => ({
      ...progress,
      accountId,
    }));
    await storage.putMany('learning_progress', scopedProgress);
  }

  if (preview.newRecords.taxonomy_aliases.length > 0) {
    const scopedAliases = preview.newRecords.taxonomy_aliases.map((alias) => ({
      ...alias,
      accountId,
    }));
    await storage.putMany('taxonomy_aliases', scopedAliases);
  }

  if (preview.envelope.data.appearance && applyAppearanceFn) {
    applyAppearanceFn(preview.envelope.data.appearance);
  }
}

export async function buildStudyHistoryCsv(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<{ readonly csv: string; readonly count: number }> {
  const sessionLogs = await listSessionLogs(storage, accountId);
  return {
    csv: exportStudyHistoryCsv(sessionLogs),
    count: sessionLogs.length,
  };
}

export function triggerBrowserDownload(
  filename: string,
  content: string,
  mimeType: string,
): void {
  if (typeof globalThis.Blob !== 'function' || typeof globalThis.URL?.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function buildDatedFilename(prefix: string, extension: string): string {
  const day = new Date().toISOString().slice(0, 10);
  return `${prefix}-${day}.${extension}`;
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

  const xpPoints = calculateXpForSource({
    source: 'quick_log',
    correctQuestions: parsed.correctQuestions,
  });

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
  await grantXpUseCase({
    storage,
    clock: { nowMs: () => Date.parse(now), nowIso: () => now },
    idGenerator: { generate: createUuid },
    accountId,
    source: 'quick_log',
    amount: xpPoints,
    civilDate: now.slice(0, 10),
    referenceId: sessionId,
    idempotencyKey: `xp:${idempotencyKey}`,
  });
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

export async function wipeAllLocalData(
  confirmationText: string,
  options: {
    readonly storage?: StoragePort;
    readonly accountId?: string;
    readonly resetAppearance?: () => void;
    readonly targetQueryClient?: QueryClient;
  } = {},
): Promise<WipeLocalDataResult> {
  const storage = options.storage ?? storageAdapter;
  const accountId = options.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  return wipeLocalDataUseCase({
    confirmationText,
    accountId,
    storage,
    clearVisualCaches: () => {
      try {
        globalThis.localStorage?.removeItem(APPEARANCE_STORAGE_KEY);
        globalThis.localStorage?.removeItem(LEGACY_THEME_STORAGE_KEY);
      } catch {
        // Cache visual opcional indisponível.
      }
      try {
        const session = globalThis.sessionStorage;
        if (session) {
          const toRemove: string[] = [];
          for (let i = 0; i < session.length; i += 1) {
            const key = session.key(i);
            if (key && key.startsWith('guara:vault:session:')) {
              toRemove.push(key);
            }
          }
          for (const key of toRemove) {
            session.removeItem(key);
          }
        }
      } catch {
        // Armazenamento de sessão opcional indisponível.
      }
      options.resetAppearance?.();
    },
    resetClientState: () => {
      resetClientCaches(accountId, options.targetQueryClient ?? queryClient);
    },
  });
}

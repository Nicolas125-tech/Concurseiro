import type { ErrorEntry } from '../error-notebook/error-notebook.types';
import type { Flashcard } from '../flashcards/flashcards.types';
import { computeWeeklyFocusSummary } from '../focus-timer/focus-timer-engine';
import { getGamificationPrefsUseCase } from '../gamification/gamification.use-cases';
import { evaluateDailyStreak } from '../gamification/streak-shields';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import type { MockExamRun } from '../study-engine/mock-exam.types';
import { listMockHistoryUseCase } from '../study-engine/mock-exam.use-cases';
import type { QuestionAttempt } from '../study-engine/question-session.types';
import {
  getTodayCivilDate,
  getWeekStartDate,
  isValidCivilDate,
} from '../study-plan/study-plan.types';
import type { Subject } from '../syllabus/syllabus.types';
import {
  HOME_LAYOUT_PREFS_SETTING_KEY,
  type HomeLayoutPrefs,
  type PerformanceSnapshot,
} from './dashboard.types';
import { normalizeHomeLayoutPrefs, resetHomeLayoutPrefs } from './home-layout';
import {
  computeOverallAccuracy,
  computeSubjectAccuracyStats,
} from './performance-summary';

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export const MOCK_HISTORY_READ_ERROR_MESSAGE =
  'Não foi possível carregar o histórico de simulados agora.';

async function readAppSettingRecord(
  storage: StoragePort,
  accountId: AccountId,
  key: string,
): Promise<AppSettingRecord | null> {
  const rows = await storage.list<AppSettingRecord>('app_settings', { accountId });
  return rows.find((item) => !item.deletedAt && item.key === key) ?? null;
}

export async function getHomeLayoutPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly parseJson?: (raw: string | null) => HomeLayoutPrefs;
}): Promise<HomeLayoutPrefs> {
  const setting = await readAppSettingRecord(
    params.storage,
    params.accountId,
    HOME_LAYOUT_PREFS_SETTING_KEY,
  );
  if (!setting) {
    return resetHomeLayoutPrefs();
  }
  if (params.parseJson) {
    try {
      return normalizeHomeLayoutPrefs(params.parseJson(setting.value));
    } catch {
      return resetHomeLayoutPrefs();
    }
  }
  try {
    const decoded: unknown = JSON.parse(setting.value);
    return normalizeHomeLayoutPrefs(decoded);
  } catch {
    return resetHomeLayoutPrefs();
  }
}

export async function saveHomeLayoutPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly prefs: unknown;
}): Promise<HomeLayoutPrefs> {
  const normalized = normalizeHomeLayoutPrefs(params.prefs);
  const existing = await readAppSettingRecord(
    params.storage,
    params.accountId,
    HOME_LAYOUT_PREFS_SETTING_KEY,
  );
  const nowIso = params.clock.nowIso();
  const record: AppSettingRecord = {
    id: existing?.id ?? params.idGenerator.generate(),
    accountId: params.accountId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    key: HOME_LAYOUT_PREFS_SETTING_KEY,
    value: JSON.stringify(normalized),
  };
  await params.storage.put('app_settings', record);
  return normalized;
}

export async function resetHomeLayoutPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
}): Promise<HomeLayoutPrefs> {
  return saveHomeLayoutPrefsUseCase({
    ...params,
    prefs: resetHomeLayoutPrefs(),
  });
}

function collectActiveDates(params: {
  readonly accountId: AccountId;
  readonly xpEvents: readonly EntityRecord[];
  readonly sessionLogs: readonly BackupSessionLogRecord[];
  readonly questionAttempts: readonly QuestionAttempt[];
  readonly errorEntries: readonly ErrorEntry[];
  readonly flashcards: readonly Flashcard[];
}): ReadonlySet<string> {
  const activeDates = new Set<string>();

  for (const raw of params.xpEvents) {
    if (!raw || raw.deletedAt || raw.accountId !== params.accountId) {
      continue;
    }
    const candidate = raw as unknown as Record<string, unknown>;
    const civilDate =
      typeof candidate.civilDate === 'string'
        ? candidate.civilDate
        : typeof raw.createdAt === 'string'
          ? raw.createdAt.slice(0, 10)
          : '';
    if (isValidCivilDate(civilDate)) {
      activeDates.add(civilDate);
    }
  }

  for (const log of params.sessionLogs) {
    if (log.deletedAt || log.accountId !== params.accountId) {
      continue;
    }
    if (log.mode === 'free_work' || log.focusCategory === 'work') {
      continue;
    }
    const date = typeof log.startedAt === 'string' ? log.startedAt.slice(0, 10) : '';
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  for (const attempt of params.questionAttempts) {
    if (attempt.deletedAt || attempt.accountId !== params.accountId) {
      continue;
    }
    const date = typeof attempt.createdAt === 'string' ? attempt.createdAt.slice(0, 10) : '';
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  for (const entry of params.errorEntries) {
    if (entry.deletedAt || entry.accountId !== params.accountId || !entry.lastReviewedAt) {
      continue;
    }
    const date = entry.lastReviewedAt.slice(0, 10);
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  for (const card of params.flashcards) {
    if (card.deletedAt || card.accountId !== params.accountId || !card.sm2?.lastReviewedAt) {
      continue;
    }
    const date = card.sm2.lastReviewedAt.slice(0, 10);
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  return activeDates;
}

export async function getPerformanceSnapshotUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId?: EntityId | null;
  readonly listMockHistory?: (args: {
    readonly storage: StoragePort;
    readonly accountId: AccountId;
    readonly examProfileId: EntityId;
  }) => Promise<readonly MockExamRun[]>;
}): Promise<PerformanceSnapshot> {
  const { storage, clock, accountId } = params;
  const civilDate = getTodayCivilDate(clock);
  const weekStartCivilDate = getWeekStartDate(civilDate);

  const [
    questionAttempts,
    subjects,
    sessionLogs,
    xpEvents,
    errorEntries,
    flashcards,
    gamificationPrefs,
  ] = await Promise.all([
    storage.list<QuestionAttempt>('question_attempts', { accountId }),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<BackupSessionLogRecord>('session_logs', { accountId }),
    storage.list<EntityRecord>('xp_events', { accountId }),
    storage.list<ErrorEntry>('error_entries', { accountId }),
    storage.list<Flashcard>('flashcards', { accountId }),
    getGamificationPrefsUseCase({ storage, accountId }),
  ]);

  let mockHistory: readonly MockExamRun[] = [];
  let mockHistoryError: string | null = null;
  try {
    const loader = params.listMockHistory ?? listMockHistoryUseCase;
    if (params.examProfileId) {
      mockHistory = await loader({
        storage,
        accountId,
        examProfileId: params.examProfileId,
      });
    } else {
      const rows = await storage.list<MockExamRun>('mock_exam_runs', { accountId });
      mockHistory = rows
        .filter((run) => !run.deletedAt && run.status === 'completed')
        .sort((a, b) =>
          (b.finishedAt ?? b.startedAt).localeCompare(a.finishedAt ?? a.startedAt),
        );
    }
  } catch {
    mockHistory = [];
    mockHistoryError = MOCK_HISTORY_READ_ERROR_MESSAGE;
  }

  const subjectAccuracy = computeSubjectAccuracyStats(questionAttempts, subjects, accountId);
  const overall = computeOverallAccuracy(subjectAccuracy);
  const weeklyFocus = computeWeeklyFocusSummary(sessionLogs, weekStartCivilDate, accountId);
  const activeDates = collectActiveDates({
    accountId,
    xpEvents,
    sessionLogs,
    questionAttempts,
    errorEntries,
    flashcards,
  });
  const streak = evaluateDailyStreak({
    activeDates,
    todayCivilDate: civilDate,
    weeklyShieldLimit: gamificationPrefs.weeklyShieldLimit,
  });

  return {
    accountId,
    civilDate,
    subjectAccuracy,
    weeklyFocus,
    streak,
    mockHistory,
    mockHistoryError,
    totalAnswered: overall.totalAnswered,
    totalCorrect: overall.correctCount,
    overallAccuracyPercent: overall.accuracyPercent,
  };
}

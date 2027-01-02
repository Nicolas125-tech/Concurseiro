import {
  computeWeeklyFocusSummary,
  finishFocusSessionUseCase,
  getActiveFocusTimerUseCase,
  getStudyFocusPrefsUseCase,
  getTodayCivilDate,
  getWeekStartDate,
  logManualFocusTimeUseCase,
  saveActiveFocusTimerUseCase,
  saveStudyFocusPrefsUseCase,
  type ActiveFocusTimerState,
  type BackupSessionLogRecord,
  type FinishFocusSessionResult,
  type FocusCategory,
  type StudyFocusPreferences,
  type Subject,
  type ValidationResult,
  type WeeklyFocusSummary,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  ActiveFocusTimerSchema,
  ManualFocusLogSchema,
  StudyFocusPreferencesSchema,
} from '@guara/shared-schemas';
import { playFeedbackCue } from './audio-client';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export const SYSTEM_FOCUS_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let ftSeq = 0;
export const CRYPTO_FOCUS_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    ftSeq += 1;
    return `ft-${Date.now()}-${ftSeq}`;
  },
};

export const focusTimerQueryKeys = {
  all: (accountId: string) => ['focus-timer', accountId] as const,
  prefs: (accountId: string) => ['focus-timer', accountId, 'prefs'] as const,
  weeklySummary: (accountId: string, weekStart: string) =>
    ['focus-timer', accountId, 'weekly-summary', weekStart] as const,
  subjects: (accountId: string) => ['focus-timer', accountId, 'subjects'] as const,
};

function validatePrefsWithZod(raw: unknown): ValidationResult<StudyFocusPreferences> {
  const parsed = StudyFocusPreferencesSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revise os valores antes de salvar.',
    };
  }
  return { ok: true, data: parsed.data };
}

function validateTimerWithZod(raw: unknown): ValidationResult<ActiveFocusTimerState> {
  const parsed = ActiveFocusTimerSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Estado de cronômetro inválido.',
    };
  }
  const d = parsed.data;
  return {
    ok: true,
    data: {
      mode: d.mode,
      status: d.status,
      ...(d.phase ? { phase: d.phase } : {}),
      completedCycles: d.completedCycles,
      ...(d.subjectId ? { subjectId: d.subjectId } : {}),
      startedAtMs: d.startedAtMs,
      accumulatedMs: d.accumulatedMs,
      idempotencyKey: d.idempotencyKey,
    },
  };
}

export async function fetchStudyFocusPrefs(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<StudyFocusPreferences> {
  return getStudyFocusPrefsUseCase({
    storage,
    accountId,
    validator: validatePrefsWithZod,
  });
}

export async function saveStudyFocusPrefs(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly prefs: unknown;
}) {
  return saveStudyFocusPrefsUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FOCUS_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_FOCUS_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    prefs: params.prefs,
    validator: validatePrefsWithZod,
  });
}

export async function fetchActiveFocusTimer(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ActiveFocusTimerState> {
  return getActiveFocusTimerUseCase({
    storage,
    accountId,
    validator: validateTimerWithZod,
  });
}

export async function saveActiveFocusTimer(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly timer: ActiveFocusTimerState;
}): Promise<ActiveFocusTimerState> {
  return saveActiveFocusTimerUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FOCUS_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_FOCUS_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    timer: params.timer,
  });
}

export async function finishFocusSession(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly timer: ActiveFocusTimerState;
  readonly subjectLabel?: string;
  readonly autoLogNetHours: boolean;
  readonly elapsedOverrideMs?: number;
}): Promise<FinishFocusSessionResult> {
  return finishFocusSessionUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FOCUS_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_FOCUS_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    timer: params.timer,
    autoLogNetHours: params.autoLogNetHours,
    ...(params.subjectLabel ? { subjectLabel: params.subjectLabel } : {}),
    ...(params.elapsedOverrideMs !== undefined
      ? { elapsedOverrideMs: params.elapsedOverrideMs }
      : {}),
  });
}

export async function logManualFocusTime(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly input: {
    readonly subjectId?: string;
    readonly subjectLabel?: string;
    readonly minutes: number;
    readonly category: FocusCategory;
    readonly civilDate: string;
    readonly idempotencyKey?: string;
  };
}) {
  const checked = ManualFocusLogSchema.safeParse({
    ...(params.input.subjectId ? { subjectId: params.input.subjectId } : {}),
    minutes: params.input.minutes,
    category: params.input.category,
    civilDate: params.input.civilDate,
  });
  if (!checked.success) {
    return {
      ok: false as const,
      error: checked.error.issues[0]?.message ?? 'Revise os dados do lançamento manual.',
    };
  }
  return logManualFocusTimeUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FOCUS_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_FOCUS_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    input: {
      minutes: checked.data.minutes,
      category: checked.data.category,
      civilDate: checked.data.civilDate,
      ...(checked.data.subjectId ? { subjectId: checked.data.subjectId } : {}),
      ...(params.input.subjectLabel ? { subjectLabel: params.input.subjectLabel } : {}),
      ...(params.input.idempotencyKey ? { idempotencyKey: params.input.idempotencyKey } : {}),
    },
  });
}

export async function fetchWeeklyFocusSummary(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
}): Promise<WeeklyFocusSummary> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_FOCUS_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const weekStartCivilDate = getWeekStartDate(getTodayCivilDate(clock));
  const logs = await storage.list<BackupSessionLogRecord>('session_logs', { accountId });
  return computeWeeklyFocusSummary(logs, weekStartCivilDate, accountId);
}

export async function fetchFocusSubjects(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly Subject[]> {
  const subjects = await storage.list<Subject>('subjects', { accountId });
  return subjects
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

export function playFocusTimerEndCue(soundOnFinish: boolean): boolean {
  if (!soundOnFinish) {
    return false;
  }
  try {
    return playFeedbackCue('timer_end');
  } catch {
    return false;
  }
}

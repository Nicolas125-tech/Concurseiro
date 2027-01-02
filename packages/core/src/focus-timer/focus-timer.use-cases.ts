import { SM2_DAILY_LIMIT_SETTING_KEY } from '../flashcards/flashcards.types';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import { isValidCivilDate } from '../study-plan/study-plan.types';
import {
  createIdleFocusTimerState,
  getElapsedMs,
  normalizeActiveFocusTimerState,
  sanitizeStudyFocusPreferences,
  shouldPersistSession,
} from './focus-timer-engine';
import {
  FOCUS_TIMER_ACTIVE_SETTING_KEY,
  MANUAL_FOCUS_MAX_MINUTES,
  MANUAL_FOCUS_MIN_MINUTES,
  SHORT_SESSION_DISCARDED_MESSAGE,
  STUDY_FOCUS_PREFS_SETTING_KEY,
  type ActiveFocusTimerState,
  type FocusCategory,
  type StudyFocusPreferences,
} from './focus-timer.types';

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string };

async function readAppSettingRecord(
  storage: StoragePort,
  accountId: AccountId,
  key: string,
): Promise<AppSettingRecord | null> {
  const rows = await storage.list<AppSettingRecord>('app_settings', { accountId });
  return rows.find((item) => !item.deletedAt && item.key === key) ?? null;
}

async function writeAppSettingRecord(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly key: string;
  readonly value: string;
}): Promise<void> {
  const existing = await readAppSettingRecord(params.storage, params.accountId, params.key);
  const nowIso = params.clock.nowIso();
  const record: AppSettingRecord = {
    id: existing?.id ?? params.idGenerator.generate(),
    accountId: params.accountId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    key: params.key,
    value: params.value,
  };
  await params.storage.put('app_settings', record);
}

export async function getStudyFocusPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly validator?: (raw: unknown) => ValidationResult<StudyFocusPreferences>;
}): Promise<StudyFocusPreferences> {
  const setting = await readAppSettingRecord(
    params.storage,
    params.accountId,
    STUDY_FOCUS_PREFS_SETTING_KEY,
  );
  if (!setting) {
    return sanitizeStudyFocusPreferences(null);
  }
  try {
    const decoded: unknown = JSON.parse(setting.value);
    if (params.validator) {
      const checked = params.validator(decoded);
      if (checked.ok) {
        return checked.data;
      }
      return sanitizeStudyFocusPreferences(decoded);
    }
    return sanitizeStudyFocusPreferences(decoded);
  } catch {
    return sanitizeStudyFocusPreferences(null);
  }
}

export async function saveStudyFocusPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly prefs: unknown;
  readonly validator?: (raw: unknown) => ValidationResult<StudyFocusPreferences>;
}): Promise<
  | { readonly ok: true; readonly prefs: StudyFocusPreferences }
  | { readonly ok: false; readonly error: string }
> {
  let validated: StudyFocusPreferences;
  if (params.validator) {
    const res = params.validator(params.prefs);
    if (!res.ok) {
      return res;
    }
    validated = res.data;
  } else {
    validated = sanitizeStudyFocusPreferences(params.prefs);
  }

  await writeAppSettingRecord({
    storage: params.storage,
    clock: params.clock,
    idGenerator: params.idGenerator,
    accountId: params.accountId,
    key: STUDY_FOCUS_PREFS_SETTING_KEY,
    value: JSON.stringify(validated),
  });
  await writeAppSettingRecord({
    storage: params.storage,
    clock: params.clock,
    idGenerator: params.idGenerator,
    accountId: params.accountId,
    key: SM2_DAILY_LIMIT_SETTING_KEY,
    value: String(validated.sm2DailyLimit),
  });

  return { ok: true, prefs: validated };
}

export async function getActiveFocusTimerUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly validator?: (raw: unknown) => ValidationResult<ActiveFocusTimerState>;
}): Promise<ActiveFocusTimerState> {
  const setting = await readAppSettingRecord(
    params.storage,
    params.accountId,
    FOCUS_TIMER_ACTIVE_SETTING_KEY,
  );
  if (!setting) {
    return createIdleFocusTimerState('');
  }
  try {
    const decoded: unknown = JSON.parse(setting.value);
    if (params.validator) {
      const checked = params.validator(decoded);
      if (checked.ok) {
        return checked.data;
      }
      return createIdleFocusTimerState('');
    }
    return normalizeActiveFocusTimerState(decoded);
  } catch {
    return createIdleFocusTimerState('');
  }
}

export async function saveActiveFocusTimerUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly timer: ActiveFocusTimerState;
}): Promise<ActiveFocusTimerState> {
  const safe = normalizeActiveFocusTimerState(params.timer);
  await writeAppSettingRecord({
    storage: params.storage,
    clock: params.clock,
    idGenerator: params.idGenerator,
    accountId: params.accountId,
    key: FOCUS_TIMER_ACTIVE_SETTING_KEY,
    value: JSON.stringify(safe),
  });
  return safe;
}

export interface FinishFocusSessionInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly timer: ActiveFocusTimerState;
  readonly subjectLabel?: string;
  readonly autoLogNetHours: boolean;
  readonly elapsedOverrideMs?: number;
}

export interface FinishFocusSessionResult {
  readonly persisted: boolean;
  readonly elapsedMs: number;
  readonly message: string;
  readonly record?: BackupSessionLogRecord;
}

export async function finishFocusSessionUseCase(
  input: FinishFocusSessionInput,
): Promise<FinishFocusSessionResult> {
  const nowMs = input.clock.nowMs();
  const elapsedMs =
    input.elapsedOverrideMs !== undefined
      ? Math.max(0, input.elapsedOverrideMs)
      : getElapsedMs(input.timer, nowMs);

  const isBreakPhase =
    input.timer.mode === 'pomodoro' &&
    (input.timer.phase === 'short_break' || input.timer.phase === 'long_break');

  if (isBreakPhase) {
    return {
      persisted: false,
      elapsedMs,
      message: 'Pausa encerrada.',
    };
  }

  if (!input.autoLogNetHours) {
    return {
      persisted: false,
      elapsedMs,
      message: 'Sessão encerrada sem registro automático.',
    };
  }

  if (!shouldPersistSession(elapsedMs)) {
    return {
      persisted: false,
      elapsedMs,
      message: SHORT_SESSION_DISCARDED_MESSAGE,
    };
  }

  const nowIso = input.clock.nowIso();
  const startedAtIso = new Date(Math.max(0, nowMs - elapsedMs)).toISOString();
  const durationSeconds = Math.floor(elapsedMs / 1000);
  const durationMinutes = Math.floor(elapsedMs / 60_000);
  const fallbackLabel =
    input.timer.mode === 'free_work'
      ? 'Trabalho livre'
      : input.timer.mode === 'pomodoro'
        ? 'Foco Pomodoro'
        : 'Estudo livre';
  const subjectQuery = (input.subjectLabel?.trim() || fallbackLabel).slice(0, 200);
  const idemKey = input.timer.idempotencyKey.trim() || `focus:${input.idGenerator.generate()}`;

  const draft: BackupSessionLogRecord = {
    id: input.idGenerator.generate(),
    accountId: input.accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    startedAt: startedAtIso,
    idempotencyKey: idemKey,
    totalQuestions: 0,
    correctQuestions: 0,
    subjectQuery,
    ...(input.timer.subjectId ? { subjectId: input.timer.subjectId } : {}),
    mode: input.timer.mode,
    focusCategory: input.timer.mode === 'free_work' ? 'work' : 'study',
    durationSeconds,
    durationMinutes,
  };

  const saved = await input.storage.put('session_logs', draft);
  return {
    persisted: true,
    elapsedMs,
    message: `Sessão registrada (${durationMinutes} min).`,
    record: saved,
  };
}

export interface LogManualFocusTimeInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly input: {
    readonly minutes: number;
    readonly category: FocusCategory;
    readonly civilDate: string;
    readonly subjectId?: EntityId;
    readonly subjectLabel?: string;
    readonly idempotencyKey?: string;
  };
}

export async function logManualFocusTimeUseCase(
  params: LogManualFocusTimeInput,
): Promise<
  | { readonly ok: true; readonly record: BackupSessionLogRecord }
  | { readonly ok: false; readonly error: string }
> {
  const { minutes, category, civilDate, subjectId, subjectLabel, idempotencyKey } = params.input;

  if (
    typeof minutes !== 'number' ||
    !Number.isInteger(minutes) ||
    minutes < MANUAL_FOCUS_MIN_MINUTES ||
    minutes > MANUAL_FOCUS_MAX_MINUTES
  ) {
    return {
      ok: false,
      error: `Informe entre ${MANUAL_FOCUS_MIN_MINUTES} e ${MANUAL_FOCUS_MAX_MINUTES} minutos.`,
    };
  }
  if (category !== 'study' && category !== 'work') {
    return { ok: false, error: 'Selecione o tipo de atividade (Estudo ou Trabalho).' };
  }
  if (!isValidCivilDate(civilDate)) {
    return { ok: false, error: 'Informe uma data válida no formato AAAA-MM-DD.' };
  }

  const nowIso = params.clock.nowIso();
  const fallbackLabel = category === 'work' ? 'Trabalho externo' : 'Estudo externo';
  const subjectQuery = (subjectLabel?.trim() || fallbackLabel).slice(0, 200);
  const idemKey = idempotencyKey?.trim() || `manual-focus:${params.idGenerator.generate()}`;

  const draft: BackupSessionLogRecord = {
    id: params.idGenerator.generate(),
    accountId: params.accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    startedAt: `${civilDate}T12:00:00.000Z`,
    idempotencyKey: idemKey,
    totalQuestions: 0,
    correctQuestions: 0,
    subjectQuery,
    ...(subjectId ? { subjectId } : {}),
    mode: 'manual_external',
    focusCategory: category,
    durationSeconds: minutes * 60,
    durationMinutes: minutes,
  };

  const saved = await params.storage.put('session_logs', draft);
  return { ok: true, record: saved };
}

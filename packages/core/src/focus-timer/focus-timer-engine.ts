import type { AccountId, EntityId } from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import {
  addDaysToCivilDate,
  isValidCivilDate,
} from '../study-plan/study-plan.types';
import {
  DEFAULT_STUDY_FOCUS_PREFERENCES,
  MAX_TIMER_ACCUMULATED_MS,
  MIN_NET_SESSION_MS,
  POMODORO_CYCLES_RANGE,
  POMODORO_FOCUS_RANGE,
  POMODORO_LONG_BREAK_RANGE,
  POMODORO_SHORT_BREAK_RANGE,
  SM2_DAILY_LIMIT_PREF_RANGE,
  isFocusTimerMode,
  isPomodoroPhase,
  type ActiveFocusTimerState,
  type DefaultFreeFocusMode,
  type FocusTimerMode,
  type PomodoroPhase,
  type StudyFocusPreferences,
  type WeeklyFocusSummary,
} from './focus-timer.types';

function clampIntInRange(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const intVal = Math.round(value);
  if (intVal < min || intVal > max) {
    return fallback;
  }
  return intVal;
}

export function sanitizeStudyFocusPreferences(raw: unknown): StudyFocusPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STUDY_FOCUS_PREFERENCES };
  }
  const candidate = raw as Partial<StudyFocusPreferences>;
  return {
    pomodoroFocusMin: clampIntInRange(
      candidate.pomodoroFocusMin,
      POMODORO_FOCUS_RANGE.min,
      POMODORO_FOCUS_RANGE.max,
      DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroFocusMin,
    ),
    pomodoroShortBreakMin: clampIntInRange(
      candidate.pomodoroShortBreakMin,
      POMODORO_SHORT_BREAK_RANGE.min,
      POMODORO_SHORT_BREAK_RANGE.max,
      DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroShortBreakMin,
    ),
    pomodoroLongBreakMin: clampIntInRange(
      candidate.pomodoroLongBreakMin,
      POMODORO_LONG_BREAK_RANGE.min,
      POMODORO_LONG_BREAK_RANGE.max,
      DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroLongBreakMin,
    ),
    pomodoroCycles: clampIntInRange(
      candidate.pomodoroCycles,
      POMODORO_CYCLES_RANGE.min,
      POMODORO_CYCLES_RANGE.max,
      DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroCycles,
    ),
    defaultFreeMode:
      candidate.defaultFreeMode === 'free_work' || candidate.defaultFreeMode === 'free_study'
        ? candidate.defaultFreeMode
        : DEFAULT_STUDY_FOCUS_PREFERENCES.defaultFreeMode,
    soundOnFinish:
      typeof candidate.soundOnFinish === 'boolean'
        ? candidate.soundOnFinish
        : DEFAULT_STUDY_FOCUS_PREFERENCES.soundOnFinish,
    autoLogNetHours:
      typeof candidate.autoLogNetHours === 'boolean'
        ? candidate.autoLogNetHours
        : DEFAULT_STUDY_FOCUS_PREFERENCES.autoLogNetHours,
    sm2DailyLimit: clampIntInRange(
      candidate.sm2DailyLimit,
      SM2_DAILY_LIMIT_PREF_RANGE.min,
      SM2_DAILY_LIMIT_PREF_RANGE.max,
      DEFAULT_STUDY_FOCUS_PREFERENCES.sm2DailyLimit,
    ),
    defaultMockFormat:
      candidate.defaultMockFormat === 'standard' || candidate.defaultMockFormat === 'cebraspe'
        ? candidate.defaultMockFormat
        : DEFAULT_STUDY_FOCUS_PREFERENCES.defaultMockFormat,
    defaultMockMode:
      candidate.defaultMockMode === 'training' || candidate.defaultMockMode === 'real_exam'
        ? candidate.defaultMockMode
        : DEFAULT_STUDY_FOCUS_PREFERENCES.defaultMockMode,
  };
}

export function createIdleFocusTimerState(
  idempotencyKey = '',
  mode: FocusTimerMode | DefaultFreeFocusMode = 'pomodoro',
): ActiveFocusTimerState {
  return {
    mode,
    status: 'idle',
    ...(mode === 'pomodoro' ? { phase: 'focus' as const } : {}),
    completedCycles: 0,
    startedAtMs: null,
    accumulatedMs: 0,
    idempotencyKey,
  };
}

export function normalizeActiveFocusTimerState(raw: unknown): ActiveFocusTimerState {
  if (!raw || typeof raw !== 'object') {
    return createIdleFocusTimerState('');
  }
  const candidate = raw as Partial<ActiveFocusTimerState>;
  const mode = isFocusTimerMode(candidate.mode) ? candidate.mode : 'pomodoro';
  const status =
    candidate.status === 'idle' || candidate.status === 'running' || candidate.status === 'paused'
      ? candidate.status
      : 'idle';
  const accumulatedMs =
    typeof candidate.accumulatedMs === 'number' &&
    Number.isFinite(candidate.accumulatedMs) &&
    candidate.accumulatedMs >= 0 &&
    candidate.accumulatedMs <= MAX_TIMER_ACCUMULATED_MS
      ? candidate.accumulatedMs
      : 0;
  const completedCycles =
    typeof candidate.completedCycles === 'number' &&
    Number.isInteger(candidate.completedCycles) &&
    candidate.completedCycles >= 0
      ? candidate.completedCycles
      : 0;
  const startedAtMs =
    typeof candidate.startedAtMs === 'number' &&
    Number.isFinite(candidate.startedAtMs) &&
    candidate.startedAtMs >= 0
      ? candidate.startedAtMs
      : null;

  if (status === 'running' && startedAtMs === null) {
    return createIdleFocusTimerState('');
  }

  const phase =
    mode === 'pomodoro'
      ? isPomodoroPhase(candidate.phase)
        ? candidate.phase
        : 'focus'
      : undefined;
  const subjectId =
    typeof candidate.subjectId === 'string' && candidate.subjectId.trim().length > 0
      ? candidate.subjectId.trim()
      : undefined;
  const idempotencyKey =
    typeof candidate.idempotencyKey === 'string' ? candidate.idempotencyKey.slice(0, 200) : '';

  return {
    mode,
    status,
    ...(phase ? { phase } : {}),
    completedCycles,
    ...(subjectId ? { subjectId } : {}),
    startedAtMs: status === 'running' ? startedAtMs : null,
    accumulatedMs,
    idempotencyKey,
  };
}

export interface StartTimerInput {
  readonly mode: FocusTimerMode;
  readonly phase?: PomodoroPhase;
  readonly completedCycles?: number;
  readonly subjectId?: EntityId;
  readonly nowMs: number;
  readonly idempotencyKey: string;
}

export function startTimer(input: StartTimerInput): ActiveFocusTimerState {
  const safeNowMs = Number.isFinite(input.nowMs) && input.nowMs >= 0 ? input.nowMs : 0;
  const phase = input.mode === 'pomodoro' ? (input.phase ?? 'focus') : undefined;
  return {
    mode: input.mode,
    status: 'running',
    ...(phase ? { phase } : {}),
    completedCycles: Math.max(0, Math.floor(input.completedCycles ?? 0)),
    ...(input.subjectId ? { subjectId: input.subjectId } : {}),
    startedAtMs: safeNowMs,
    accumulatedMs: 0,
    idempotencyKey: input.idempotencyKey,
  };
}

export function pauseTimer(state: ActiveFocusTimerState, nowMs: number): ActiveFocusTimerState {
  if (state.status !== 'running') {
    return state;
  }
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : state.startedAtMs ?? 0;
  const delta =
    state.startedAtMs !== null && Number.isFinite(state.startedAtMs)
      ? Math.max(0, safeNowMs - state.startedAtMs)
      : 0;
  const nextAccumulated = Math.min(MAX_TIMER_ACCUMULATED_MS, state.accumulatedMs + delta);
  return {
    ...state,
    status: 'paused',
    startedAtMs: null,
    accumulatedMs: nextAccumulated,
  };
}

export function resumeTimer(state: ActiveFocusTimerState, nowMs: number): ActiveFocusTimerState {
  if (state.status !== 'paused') {
    return state;
  }
  const safeNowMs = Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : 0;
  return {
    ...state,
    status: 'running',
    startedAtMs: safeNowMs,
  };
}

export function getElapsedMs(state: ActiveFocusTimerState, nowMs: number): number {
  const base =
    typeof state.accumulatedMs === 'number' &&
    Number.isFinite(state.accumulatedMs) &&
    state.accumulatedMs >= 0
      ? state.accumulatedMs
      : 0;
  if (state.status === 'idle') {
    return 0;
  }
  if (state.status === 'paused') {
    return base;
  }
  if (state.startedAtMs === null || !Number.isFinite(state.startedAtMs) || !Number.isFinite(nowMs)) {
    return base;
  }
  return Math.min(MAX_TIMER_ACCUMULATED_MS, base + Math.max(0, nowMs - state.startedAtMs));
}

export function getPomodoroPhaseDurationMs(
  phase: PomodoroPhase,
  prefs: StudyFocusPreferences,
): number {
  if (phase === 'short_break') {
    return prefs.pomodoroShortBreakMin * 60_000;
  }
  if (phase === 'long_break') {
    return prefs.pomodoroLongBreakMin * 60_000;
  }
  return prefs.pomodoroFocusMin * 60_000;
}

export function getPomodoroRemainingMs(
  state: ActiveFocusTimerState,
  prefs: StudyFocusPreferences,
  nowMs: number,
): number {
  const phase = state.phase ?? 'focus';
  const durationMs = getPomodoroPhaseDurationMs(phase, prefs);
  if (state.status === 'idle') {
    return durationMs;
  }
  return Math.max(0, durationMs - getElapsedMs(state, nowMs));
}

export interface AdvancePomodoroResult {
  readonly nextState: ActiveFocusTimerState;
  readonly finishedPhase: PomodoroPhase;
  readonly shouldLogFocus: boolean;
  readonly elapsedMs: number;
}

export function advancePomodoroPhase(
  state: ActiveFocusTimerState,
  prefs: StudyFocusPreferences,
  nowMs: number,
  nextIdempotencyKey: string,
): AdvancePomodoroResult {
  const finishedPhase: PomodoroPhase = state.phase ?? 'focus';
  const elapsedMs = getElapsedMs(state, nowMs);
  const safeNowMs = Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : 0;

  if (finishedPhase === 'focus') {
    const nextCycles = state.completedCycles + 1;
    const isLongBreak = nextCycles % Math.max(1, prefs.pomodoroCycles) === 0;
    const nextPhase: PomodoroPhase = isLongBreak ? 'long_break' : 'short_break';
    return {
      finishedPhase,
      shouldLogFocus: true,
      elapsedMs,
      nextState: {
        mode: 'pomodoro',
        status: 'running',
        phase: nextPhase,
        completedCycles: nextCycles,
        ...(state.subjectId ? { subjectId: state.subjectId } : {}),
        startedAtMs: safeNowMs,
        accumulatedMs: 0,
        idempotencyKey: nextIdempotencyKey,
      },
    };
  }

  return {
    finishedPhase,
    shouldLogFocus: false,
    elapsedMs,
    nextState: {
      mode: 'pomodoro',
      status: 'paused',
      phase: 'focus',
      completedCycles: state.completedCycles,
      ...(state.subjectId ? { subjectId: state.subjectId } : {}),
      startedAtMs: null,
      accumulatedMs: 0,
      idempotencyKey: nextIdempotencyKey,
    },
  };
}

export function shouldPersistSession(elapsedMs: number): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= MIN_NET_SESSION_MS;
}

export function formatFocusClock(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatFocusMinutesLabel(totalMinutes: number): string {
  const safe = Number.isFinite(totalMinutes) && totalMinutes > 0 ? Math.floor(totalMinutes) : 0;
  if (safe === 0) {
    return '0 min';
  }
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) {
    return `${mins} min`;
  }
  if (mins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${mins}min`;
}

function getLogDurationSeconds(log: BackupSessionLogRecord): number {
  if (
    typeof log.durationSeconds === 'number' &&
    Number.isFinite(log.durationSeconds) &&
    log.durationSeconds >= 0
  ) {
    return Math.floor(log.durationSeconds);
  }
  if (
    typeof log.durationMinutes === 'number' &&
    Number.isFinite(log.durationMinutes) &&
    log.durationMinutes >= 0
  ) {
    return Math.floor(log.durationMinutes * 60);
  }
  return 0;
}

export function computeWeeklyFocusSummary(
  logs: readonly BackupSessionLogRecord[],
  weekStartCivilDate: string,
  accountId?: AccountId,
): WeeklyFocusSummary {
  if (!isValidCivilDate(weekStartCivilDate)) {
    return {
      weekStartCivilDate,
      studyMinutes: 0,
      workMinutes: 0,
      totalMinutes: 0,
      bySubjectId: {},
    };
  }
  const weekEndCivilDate = addDaysToCivilDate(weekStartCivilDate, 6);
  let studySeconds = 0;
  let workSeconds = 0;
  const secondsBySubject: Record<string, number> = {};

  for (const log of logs) {
    if (log.deletedAt) {
      continue;
    }
    if (accountId !== undefined && log.accountId !== accountId) {
      continue;
    }
    const logDate = typeof log.startedAt === 'string' ? log.startedAt.slice(0, 10) : '';
    if (!isValidCivilDate(logDate) || logDate < weekStartCivilDate || logDate > weekEndCivilDate) {
      continue;
    }

    const durationSec = getLogDurationSeconds(log);
    if (durationSec <= 0) {
      continue;
    }

    const isWork =
      log.mode === 'free_work' ||
      (log.mode === 'manual_external' && log.focusCategory === 'work');
    if (isWork) {
      workSeconds += durationSec;
    } else {
      studySeconds += durationSec;
    }

    if (typeof log.subjectId === 'string' && log.subjectId.trim().length > 0) {
      secondsBySubject[log.subjectId] = (secondsBySubject[log.subjectId] ?? 0) + durationSec;
    }
  }

  const studyMinutes = Math.floor(studySeconds / 60);
  const workMinutes = Math.floor(workSeconds / 60);
  const bySubjectId: Record<EntityId, number> = {};
  for (const [subjectId, sec] of Object.entries(secondsBySubject)) {
    bySubjectId[subjectId] = Math.floor(sec / 60);
  }

  return {
    weekStartCivilDate,
    studyMinutes,
    workMinutes,
    totalMinutes: studyMinutes + workMinutes,
    bySubjectId,
  };
}

import type { EntityId } from '../ports';

export const FOCUS_TIMER_MODES = ['pomodoro', 'free_study', 'free_work'] as const;
export type FocusTimerMode = (typeof FOCUS_TIMER_MODES)[number];

export const FOCUS_SESSION_LOG_MODES = [
  'pomodoro',
  'free_study',
  'free_work',
  'manual_external',
] as const;
export type FocusSessionLogMode = (typeof FOCUS_SESSION_LOG_MODES)[number];

export const POMODORO_PHASES = ['focus', 'short_break', 'long_break'] as const;
export type PomodoroPhase = (typeof POMODORO_PHASES)[number];

export type FocusTimerStatus = 'idle' | 'running' | 'paused';
export type FocusCategory = 'study' | 'work';
export type DefaultFreeFocusMode = 'free_study' | 'free_work';
export type DefaultMockFormatPref = 'standard' | 'cebraspe';
export type DefaultMockModePref = 'training' | 'real_exam';

export const MIN_NET_SESSION_MS = 60_000;
export const MANUAL_FOCUS_MIN_MINUTES = 1;
export const MANUAL_FOCUS_MAX_MINUTES = 720;
export const MAX_TIMER_ACCUMULATED_MS = 30 * 24 * 60 * 60 * 1000;

export const FOCUS_TIMER_ACTIVE_SETTING_KEY = 'focus_timer_active';
export const STUDY_FOCUS_PREFS_SETTING_KEY = 'study_focus_prefs';

export const SHORT_SESSION_DISCARDED_MESSAGE = 'Sessão menor que 1 minuto não foi registrada';

export const POMODORO_FOCUS_RANGE = { min: 15, max: 90, default: 25 } as const;
export const POMODORO_SHORT_BREAK_RANGE = { min: 3, max: 20, default: 5 } as const;
export const POMODORO_LONG_BREAK_RANGE = { min: 5, max: 45, default: 15 } as const;
export const POMODORO_CYCLES_RANGE = { min: 2, max: 8, default: 4 } as const;
export const SM2_DAILY_LIMIT_PREF_RANGE = { min: 5, max: 200, default: 20 } as const;

export interface ActiveFocusTimerState {
  readonly mode: FocusTimerMode;
  readonly status: FocusTimerStatus;
  readonly phase?: PomodoroPhase;
  readonly completedCycles: number;
  readonly subjectId?: EntityId;
  readonly startedAtMs: number | null;
  readonly accumulatedMs: number;
  readonly idempotencyKey: string;
}

export interface StudyFocusPreferences {
  readonly pomodoroFocusMin: number;
  readonly pomodoroShortBreakMin: number;
  readonly pomodoroLongBreakMin: number;
  readonly pomodoroCycles: number;
  readonly defaultFreeMode: DefaultFreeFocusMode;
  readonly soundOnFinish: boolean;
  readonly autoLogNetHours: boolean;
  readonly sm2DailyLimit: number;
  readonly defaultMockFormat: DefaultMockFormatPref;
  readonly defaultMockMode: DefaultMockModePref;
}

export interface WeeklyFocusSummary {
  readonly weekStartCivilDate: string;
  readonly studyMinutes: number;
  readonly workMinutes: number;
  readonly totalMinutes: number;
  readonly bySubjectId: Record<EntityId, number>;
}

export const DEFAULT_STUDY_FOCUS_PREFERENCES: StudyFocusPreferences = {
  pomodoroFocusMin: POMODORO_FOCUS_RANGE.default,
  pomodoroShortBreakMin: POMODORO_SHORT_BREAK_RANGE.default,
  pomodoroLongBreakMin: POMODORO_LONG_BREAK_RANGE.default,
  pomodoroCycles: POMODORO_CYCLES_RANGE.default,
  defaultFreeMode: 'free_study',
  soundOnFinish: true,
  autoLogNetHours: true,
  sm2DailyLimit: SM2_DAILY_LIMIT_PREF_RANGE.default,
  defaultMockFormat: 'cebraspe',
  defaultMockMode: 'real_exam',
};

export const FOCUS_TIMER_MODE_LABELS: Readonly<Record<FocusTimerMode, string>> = {
  pomodoro: 'Pomodoro',
  free_study: 'Estudo livre',
  free_work: 'Trabalho livre',
};

export const POMODORO_PHASE_LABELS: Readonly<Record<PomodoroPhase, string>> = {
  focus: 'Foco',
  short_break: 'Pausa curta',
  long_break: 'Pausa longa',
};

export function isFocusTimerMode(value: unknown): value is FocusTimerMode {
  return value === 'pomodoro' || value === 'free_study' || value === 'free_work';
}

export function isFocusSessionLogMode(value: unknown): value is FocusSessionLogMode {
  return (
    value === 'pomodoro' ||
    value === 'free_study' ||
    value === 'free_work' ||
    value === 'manual_external'
  );
}

export function isPomodoroPhase(value: unknown): value is PomodoroPhase {
  return value === 'focus' || value === 'short_break' || value === 'long_break';
}

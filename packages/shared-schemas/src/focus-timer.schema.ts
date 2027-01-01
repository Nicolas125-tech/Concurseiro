import { z } from 'zod';
import {
  DEFAULT_STUDY_FOCUS_PREFERENCES,
  MANUAL_FOCUS_MAX_MINUTES,
  MANUAL_FOCUS_MIN_MINUTES,
  MAX_TIMER_ACCUMULATED_MS,
  POMODORO_CYCLES_RANGE,
  POMODORO_FOCUS_RANGE,
  POMODORO_LONG_BREAK_RANGE,
  POMODORO_SHORT_BREAK_RANGE,
  SM2_DAILY_LIMIT_PREF_RANGE,
  createIdleFocusTimerState,
  isValidCivilDate,
  type ActiveFocusTimerState,
  type StudyFocusPreferences,
} from '@guara/core';

export const FocusTimerModeSchema = z.enum(['pomodoro', 'free_study', 'free_work']);
export const PomodoroPhaseSchema = z.enum(['focus', 'short_break', 'long_break']);
export const FocusTimerStatusSchema = z.enum(['idle', 'running', 'paused']);
export const FocusCategorySchema = z.enum(['study', 'work']);

export const StudyFocusPreferencesSchema = z
  .object({
    pomodoroFocusMin: z
      .number()
      .int('Use minutos inteiros no tempo de foco.')
      .min(POMODORO_FOCUS_RANGE.min, `Foco deve estar entre ${POMODORO_FOCUS_RANGE.min} e ${POMODORO_FOCUS_RANGE.max} min.`)
      .max(POMODORO_FOCUS_RANGE.max, `Foco deve estar entre ${POMODORO_FOCUS_RANGE.min} e ${POMODORO_FOCUS_RANGE.max} min.`),
    pomodoroShortBreakMin: z
      .number()
      .int('Use minutos inteiros na pausa curta.')
      .min(POMODORO_SHORT_BREAK_RANGE.min, `Pausa curta deve estar entre ${POMODORO_SHORT_BREAK_RANGE.min} e ${POMODORO_SHORT_BREAK_RANGE.max} min.`)
      .max(POMODORO_SHORT_BREAK_RANGE.max, `Pausa curta deve estar entre ${POMODORO_SHORT_BREAK_RANGE.min} e ${POMODORO_SHORT_BREAK_RANGE.max} min.`),
    pomodoroLongBreakMin: z
      .number()
      .int('Use minutos inteiros na pausa longa.')
      .min(POMODORO_LONG_BREAK_RANGE.min, `Pausa longa deve estar entre ${POMODORO_LONG_BREAK_RANGE.min} e ${POMODORO_LONG_BREAK_RANGE.max} min.`)
      .max(POMODORO_LONG_BREAK_RANGE.max, `Pausa longa deve estar entre ${POMODORO_LONG_BREAK_RANGE.min} e ${POMODORO_LONG_BREAK_RANGE.max} min.`),
    pomodoroCycles: z
      .number()
      .int('Use um número inteiro de ciclos.')
      .min(POMODORO_CYCLES_RANGE.min, `Ciclos até pausa longa deve estar entre ${POMODORO_CYCLES_RANGE.min} e ${POMODORO_CYCLES_RANGE.max}.`)
      .max(POMODORO_CYCLES_RANGE.max, `Ciclos até pausa longa deve estar entre ${POMODORO_CYCLES_RANGE.min} e ${POMODORO_CYCLES_RANGE.max}.`),
    defaultFreeMode: z.enum(['free_study', 'free_work']),
    soundOnFinish: z.boolean(),
    autoLogNetHours: z.boolean(),
    sm2DailyLimit: z
      .number()
      .int('O limite diário SM-2 deve ser um número inteiro.')
      .min(SM2_DAILY_LIMIT_PREF_RANGE.min, `Limite diário SM-2 deve estar entre ${SM2_DAILY_LIMIT_PREF_RANGE.min} e ${SM2_DAILY_LIMIT_PREF_RANGE.max}.`)
      .max(SM2_DAILY_LIMIT_PREF_RANGE.max, `Limite diário SM-2 deve estar entre ${SM2_DAILY_LIMIT_PREF_RANGE.min} e ${SM2_DAILY_LIMIT_PREF_RANGE.max}.`),
    defaultMockFormat: z.enum(['standard', 'cebraspe']),
    defaultMockMode: z.enum(['training', 'real_exam']),
  })
  .strict();

export const ActiveFocusTimerSchema = z
  .object({
    mode: FocusTimerModeSchema,
    status: FocusTimerStatusSchema,
    phase: PomodoroPhaseSchema.optional(),
    completedCycles: z.number().int().min(0).max(10_000),
    subjectId: z.string().min(1).max(160).optional(),
    startedAtMs: z.number().finite().nonnegative().nullable(),
    accumulatedMs: z.number().finite().nonnegative().max(MAX_TIMER_ACCUMULATED_MS),
    idempotencyKey: z.string().max(200),
  })
  .strict()
  .refine((state) => state.status !== 'running' || state.startedAtMs !== null, {
    message: 'Cronômetro em execução precisa de startedAtMs válido.',
  });

export const ManualFocusLogSchema = z
  .object({
    subjectId: z.string().min(1).max(160).optional(),
    minutes: z
      .number()
      .int('Informe minutos inteiros.')
      .min(
        MANUAL_FOCUS_MIN_MINUTES,
        `Informe entre ${MANUAL_FOCUS_MIN_MINUTES} e ${MANUAL_FOCUS_MAX_MINUTES} minutos.`,
      )
      .max(
        MANUAL_FOCUS_MAX_MINUTES,
        `Informe entre ${MANUAL_FOCUS_MIN_MINUTES} e ${MANUAL_FOCUS_MAX_MINUTES} minutos.`,
      ),
    category: FocusCategorySchema,
    civilDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe uma data válida no formato AAAA-MM-DD.')
      .refine((value) => isValidCivilDate(value), {
        message: 'Informe uma data de calendário válida.',
      }),
  })
  .strict();

export function parseStudyFocusPreferencesJson(raw: string | null): StudyFocusPreferences {
  if (!raw) {
    return { ...DEFAULT_STUDY_FOCUS_PREFERENCES };
  }
  try {
    const parsed = StudyFocusPreferencesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { ...DEFAULT_STUDY_FOCUS_PREFERENCES };
  } catch {
    return { ...DEFAULT_STUDY_FOCUS_PREFERENCES };
  }
}

export function parseActiveFocusTimerJson(raw: string | null): ActiveFocusTimerState {
  if (!raw) {
    return createIdleFocusTimerState('');
  }
  try {
    const decoded: unknown = JSON.parse(raw);
    const parsed = ActiveFocusTimerSchema.safeParse(decoded);
    if (!parsed.success) {
      return createIdleFocusTimerState('');
    }
    return {
      mode: parsed.data.mode,
      status: parsed.data.status,
      ...(parsed.data.phase ? { phase: parsed.data.phase } : {}),
      completedCycles: parsed.data.completedCycles,
      ...(parsed.data.subjectId ? { subjectId: parsed.data.subjectId } : {}),
      startedAtMs: parsed.data.startedAtMs,
      accumulatedMs: parsed.data.accumulatedMs,
      idempotencyKey: parsed.data.idempotencyKey,
    };
  } catch {
    return createIdleFocusTimerState('');
  }
}

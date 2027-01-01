import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STUDY_FOCUS_PREFERENCES,
  createIdleFocusTimerState,
} from '@guara/core';
import { BackupSessionLogSchema } from './backup.schema';
import {
  ActiveFocusTimerSchema,
  ManualFocusLogSchema,
  StudyFocusPreferencesSchema,
  parseActiveFocusTimerJson,
  parseStudyFocusPreferencesJson,
} from './focus-timer.schema';

describe('shared-schemas: focus-timer', () => {
  it('valida StudyFocusPreferencesSchema estrito e rejeita faixas inválidas', () => {
    expect(StudyFocusPreferencesSchema.safeParse(DEFAULT_STUDY_FOCUS_PREFERENCES).success).toBe(
      true,
    );
    expect(
      StudyFocusPreferencesSchema.safeParse({
        ...DEFAULT_STUDY_FOCUS_PREFERENCES,
        pomodoroFocusMin: 5,
      }).success,
    ).toBe(false);
    expect(
      StudyFocusPreferencesSchema.safeParse({
        ...DEFAULT_STUDY_FOCUS_PREFERENCES,
        sm2DailyLimit: 500,
      }).success,
    ).toBe(false);
    expect(
      StudyFocusPreferencesSchema.safeParse({
        ...DEFAULT_STUDY_FOCUS_PREFERENCES,
        sm2DailyLimit: 0,
      }).success,
    ).toBe(false);
    expect(
      StudyFocusPreferencesSchema.safeParse({
        ...DEFAULT_STUDY_FOCUS_PREFERENCES,
        extra: true,
      }).success,
    ).toBe(false);

    expect(parseStudyFocusPreferencesJson('{invalido')).toEqual(DEFAULT_STUDY_FOCUS_PREFERENCES);
  });

  it('valida ActiveFocusTimerSchema e ManualFocusLogSchema com fallback seguro', () => {
    expect(ActiveFocusTimerSchema.safeParse(createIdleFocusTimerState('k1')).success).toBe(true);
    expect(
      ActiveFocusTimerSchema.safeParse({
        mode: 'pomodoro',
        status: 'running',
        phase: 'focus',
        completedCycles: 0,
        startedAtMs: 'abc',
        accumulatedMs: 0,
        idempotencyKey: 'k1',
      }).success,
    ).toBe(false);
    expect(parseActiveFocusTimerJson('{"startedAtMs":"abc"}').status).toBe('idle');

    expect(
      ManualFocusLogSchema.safeParse({
        minutes: 60,
        category: 'study',
        civilDate: '2027-01-06',
      }).success,
    ).toBe(true);
    expect(
      ManualFocusLogSchema.safeParse({
        minutes: 0,
        category: 'study',
        civilDate: '2027-01-06',
      }).success,
    ).toBe(false);
    expect(
      ManualFocusLogSchema.safeParse({
        minutes: 999,
        category: 'work',
        civilDate: '2027-01-06',
      }).success,
    ).toBe(false);
    expect(
      ManualFocusLogSchema.safeParse({
        minutes: -10,
        category: 'work',
        civilDate: '2027-01-06',
      }).success,
    ).toBe(false);
    expect(
      ManualFocusLogSchema.safeParse({
        minutes: 30,
        category: 'study',
        civilDate: '2027-02-31',
      }).success,
    ).toBe(false);
  });

  it('permite totalQuestions = 0 em BackupSessionLogSchema somente para modos de foco', () => {
    const base = {
      id: 'sess-focus-1',
      accountId: 'local',
      createdAt: '2027-01-06T12:00:00.000Z',
      updatedAt: '2027-01-06T12:00:00.000Z',
      deletedAt: null,
      revision: 1,
      startedAt: '2027-01-06T11:30:00.000Z',
      idempotencyKey: 'focus:1',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Direito Administrativo',
      subjectId: 'subj-adm',
      mode: 'pomodoro',
      durationSeconds: 1500,
      durationMinutes: 25,
    };
    expect(BackupSessionLogSchema.safeParse(base).success).toBe(true);
    expect(
      BackupSessionLogSchema.safeParse({ ...base, mode: 'manual_external', focusCategory: 'work' })
        .success,
    ).toBe(true);
    expect(BackupSessionLogSchema.safeParse({ ...base, mode: 'standard' }).success).toBe(false);
  });
});

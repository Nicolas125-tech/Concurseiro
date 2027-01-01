import { describe, expect, it } from 'vitest';
import {
  DailyTrailStateSchema,
  DayClosingSummarySchema,
  parseDailyTrailStateJson,
} from './daily-trail.schema';

function makeValidState() {
  return {
    accountId: 'local',
    examProfileId: 'exam-trf',
    civilDate: '2026-12-30',
    currentStepKey: 'micro_lesson' as const,
    steps: [
      {
        key: 'reviews' as const,
        order: 1 as const,
        label: 'Revisões',
        status: 'completed' as const,
        pendingCount: 0,
        autoCompletedReason: 'no_due_reviews' as const,
        targetRoute: '/revisar',
      },
      {
        key: 'micro_lesson' as const,
        order: 2 as const,
        label: 'Micro-lição',
        status: 'current' as const,
        pendingCount: 0,
        targetRoute: '/estudar/aprender',
      },
      {
        key: 'real_questions' as const,
        order: 3 as const,
        label: 'Questões reais',
        status: 'pending' as const,
        pendingCount: 1,
        targetRoute: '/estudar/questoes',
      },
      {
        key: 'close_day' as const,
        order: 4 as const,
        label: 'Fechar o dia',
        status: 'pending' as const,
        pendingCount: 0,
        targetRoute: '/hoje',
      },
    ],
  };
}

describe('daily-trail.schema', () => {
  it('aceita estado e resumo de fechamento válidos', () => {
    expect(DailyTrailStateSchema.safeParse(makeValidState()).success).toBe(true);
    expect(
      DayClosingSummarySchema.safeParse({
        civilDate: '2026-12-30',
        totalMinutes: 45,
        totalQuestions: 20,
        correctQuestions: 16,
        accuracyPercent: 80,
        earnedXp: 160,
        streakDays: 4,
      }).success,
    ).toBe(true);
  });

  it('rejeita campo desconhecido (.strict), data civil inválida e currentStepKey desconhecido', () => {
    expect(
      DailyTrailStateSchema.safeParse({ ...makeValidState(), campoExtra: true }).success,
    ).toBe(false);
    expect(
      DailyTrailStateSchema.safeParse({ ...makeValidState(), civilDate: '2026-02-31' }).success,
    ).toBe(false);
    expect(
      DailyTrailStateSchema.safeParse({
        ...makeValidState(),
        currentStepKey: 'passo_desconhecido',
      }).success,
    ).toBe(false);
  });

  it('parseDailyTrailStateJson retorna ok: false em JSON corrompido ou formato inválido', () => {
    expect(parseDailyTrailStateJson('{invalido')).toEqual({ ok: false });
    expect(parseDailyTrailStateJson('{"steps":[]}')).toEqual({ ok: false });
    expect(parseDailyTrailStateJson(JSON.stringify(makeValidState())).ok).toBe(true);
  });
});

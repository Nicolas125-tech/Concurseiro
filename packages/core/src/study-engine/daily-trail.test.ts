import { describe, expect, it } from 'vitest';
import {
  buildDailyTrailSettingKey,
  buildDayClosingSummary,
  completeDayUseCase,
  getDailyTrailUseCase,
  getDayClosingSummaryUseCase,
  markTrailStepUseCase,
  resolveDailyTrailState,
  type DailyTrailState,
  type SessionLogLike,
} from './index';
import type { ClockPort, EntityRecord, IdGeneratorPort } from '../ports';
import type { BackupXpEventRecord } from '../settings/local-settings.types';
import type { StudyBlock } from '../study-plan/study-plan.types';
import { createSyllabusTestDeps } from '../syllabus/syllabus-fake-storage';

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

class FixedClockAdapter implements ClockPort {
  private iso: string;

  constructor(iso: string) {
    this.iso = iso;
  }

  setIso(iso: string) {
    this.iso = iso;
  }

  nowMs(): number {
    return Date.parse(this.iso);
  }

  nowIso(): string {
    return this.iso;
  }
}

function makeIds(prefix = 'dt'): IdGeneratorPort {
  let seq = 0;
  return {
    generate: () => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
  };
}

function makeSessionLog(
  overrides: Partial<SessionLogLike> & Pick<SessionLogLike, 'id' | 'accountId' | 'startedAt'>,
): SessionLogLike {
  return {
    createdAt: overrides.startedAt,
    updatedAt: overrides.startedAt,
    deletedAt: null,
    revision: 1,
    idempotencyKey: `idem-${overrides.id}`,
    totalQuestions: 10,
    correctQuestions: 8,
    subjectQuery: 'Direito Administrativo',
    ...overrides,
  };
}

function makeXpEvent(
  overrides: Partial<BackupXpEventRecord> & Pick<BackupXpEventRecord, 'id' | 'accountId' | 'createdAt' | 'points'>,
): BackupXpEventRecord {
  return {
    updatedAt: overrides.createdAt,
    deletedAt: null,
    revision: 1,
    idempotencyKey: `xp-${overrides.id}`,
    reason: 'quick-log',
    ...overrides,
  };
}

describe('study-engine: resolveDailyTrailState', () => {
  it('inicia em reviews quando dueReviews > 0', () => {
    const state = resolveDailyTrailState({
      accountId: 'local',
      examProfileId: 'exam-trf',
      civilDate: '2026-12-30',
      dueReviewsCount: 3,
    });

    expect(state.civilDate).toBe('2026-12-30');
    expect(state.currentStepKey).toBe('reviews');
    expect(state.steps).toHaveLength(4);
    expect(state.steps[0]).toMatchObject({
      key: 'reviews',
      order: 1,
      label: 'Revisões',
      status: 'current',
      pendingCount: 3,
      targetRoute: '/revisar',
    });
    expect(state.steps[0]?.autoCompletedReason).toBeUndefined();
    expect(state.steps[1]?.status).toBe('pending');
  });

  it('conclui passo 1 automaticamente quando dueReviews === 0 e avança para micro_lesson', () => {
    const state = resolveDailyTrailState({
      accountId: 'local',
      examProfileId: 'exam-trf',
      civilDate: '2026-12-30',
      dueReviewsCount: 0,
    });

    expect(state.currentStepKey).toBe('micro_lesson');
    expect(state.steps[0]).toMatchObject({
      key: 'reviews',
      status: 'completed',
      pendingCount: 0,
      autoCompletedReason: 'no_due_reviews',
    });
    expect(state.steps[1]).toMatchObject({
      key: 'micro_lesson',
      order: 2,
      label: 'Micro-lição',
      status: 'current',
      targetRoute: '/estudar/aprender',
    });
  });

  it('não bloqueia passos 2..4 quando leitura de revisões falha', () => {
    const state = resolveDailyTrailState({
      accountId: 'local',
      examProfileId: 'exam-trf',
      civilDate: '2026-12-30',
      dueReviewsCount: 0,
      reviewsReadFailed: true,
    });

    expect(state.steps[0]?.status).toBe('pending');
    expect(state.steps[0]?.autoCompletedReason).toBeUndefined();
    expect(state.currentStepKey).toBe('micro_lesson');
    expect(state.steps[1]?.status).toBe('current');
  });

  it('retoma exatamente na etapa em aberto e marca todas como completed quando completedAt existe', () => {
    const mid = resolveDailyTrailState({
      accountId: 'local',
      examProfileId: 'exam-trf',
      civilDate: '2026-12-30',
      dueReviewsCount: 2,
      completedStepKeys: ['reviews', 'micro_lesson'],
    });
    expect(mid.currentStepKey).toBe('real_questions');
    expect(mid.steps[2]?.status).toBe('current');

    const done = resolveDailyTrailState({
      accountId: 'local',
      examProfileId: 'exam-trf',
      civilDate: '2026-12-30',
      dueReviewsCount: 2,
      completedAt: '2026-12-30T21:00:00.000Z',
    });
    expect(done.currentStepKey).toBe('close_day');
    expect(done.steps.every((step) => step.status === 'completed')).toBe(true);
  });
});

describe('study-engine: buildDayClosingSummary', () => {
  it('trata dia com 0 sessões sem NaN ou Infinity', () => {
    const summary = buildDayClosingSummary({
      accountId: 'local',
      civilDate: '2026-12-30',
      sessionLogs: [],
      xpEvents: [],
    });

    expect(summary).toEqual({
      civilDate: '2026-12-30',
      totalMinutes: 0,
      totalQuestions: 0,
      correctQuestions: 0,
      accuracyPercent: 0,
      earnedXp: 0,
      streakDays: 0,
    });
  });

  it('agrega tempo, questões, acertos, XP e sequência filtrados estritamente por accountId e data civil', () => {
    const sessionLogs: SessionLogLike[] = [
      makeSessionLog({
        id: 's-1',
        accountId: 'local',
        startedAt: '2026-12-30T00:30:00.000Z',
        totalQuestions: 20,
        correctQuestions: 15,
        durationMinutes: 40,
      }),
      makeSessionLog({
        id: 's-2',
        accountId: 'local',
        startedAt: '2026-12-30T23:55:00.000Z',
        totalQuestions: 10,
        correctQuestions: 9,
        durationSeconds: 1200,
      }),
      makeSessionLog({
        id: 's-prev-1',
        accountId: 'local',
        startedAt: '2026-12-29T18:00:00.000Z',
        totalQuestions: 15,
        correctQuestions: 12,
      }),
      makeSessionLog({
        id: 's-prev-2',
        accountId: 'local',
        startedAt: '2026-12-28T18:00:00.000Z',
        totalQuestions: 10,
        correctQuestions: 6,
      }),
      makeSessionLog({
        id: 's-deleted',
        accountId: 'local',
        startedAt: '2026-12-30T10:00:00.000Z',
        deletedAt: '2026-12-30T11:00:00.000Z',
        totalQuestions: 100,
        correctQuestions: 100,
        durationMinutes: 99,
      }),
      makeSessionLog({
        id: 's-other-account',
        accountId: 'acc-2',
        startedAt: '2026-12-30T12:00:00.000Z',
        totalQuestions: 50,
        correctQuestions: 50,
        durationMinutes: 120,
      }),
    ];

    const xpEvents: BackupXpEventRecord[] = [
      makeXpEvent({
        id: 'x-1',
        accountId: 'local',
        createdAt: '2026-12-30T08:00:00.000Z',
        points: 150,
      }),
      makeXpEvent({
        id: 'x-2',
        accountId: 'local',
        createdAt: '2026-12-30T20:00:00.000Z',
        points: 90,
      }),
      makeXpEvent({
        id: 'x-prev',
        accountId: 'local',
        createdAt: '2026-12-29T18:00:00.000Z',
        points: 300,
      }),
      makeXpEvent({
        id: 'x-other-account',
        accountId: 'acc-2',
        createdAt: '2026-12-30T12:00:00.000Z',
        points: 999,
      }),
    ];

    const summary = buildDayClosingSummary({
      accountId: 'local',
      civilDate: '2026-12-30',
      sessionLogs,
      xpEvents,
    });

    expect(summary).toEqual({
      civilDate: '2026-12-30',
      totalMinutes: 60,
      totalQuestions: 30,
      correctQuestions: 24,
      accuracyPercent: 80,
      earnedXp: 240,
      streakDays: 3,
    });
  });
});

describe('study-engine: use cases e isolamento', () => {
  it('não contamina o dia seguinte na virada de data civil (FixedClockAdapter)', async () => {
    const { storage } = createSyllabusTestDeps();
    const clock = new FixedClockAdapter('2026-12-30T23:50:00.000Z');
    const idGenerator = makeIds();

    await markTrailStepUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: 'exam-trf',
      stepKey: 'reviews',
      dueReviewsCount: 3,
    });

    const day1 = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-trf',
      dueReviewsPort: { getDueCount: async () => 3 },
    });
    expect(day1.state.civilDate).toBe('2026-12-30');
    expect(day1.state.currentStepKey).toBe('micro_lesson');

    clock.setIso('2026-12-31T00:05:00.000Z');
    const day2 = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-trf',
      dueReviewsPort: { getDueCount: async () => 2 },
    });
    expect(day2.state.civilDate).toBe('2026-12-31');
    expect(day2.state.currentStepKey).toBe('reviews');
    expect(day2.state.steps[0]?.status).toBe('current');
  });

  it('isola contas (local vs acc-2) e concursos (TRF vs TSE) em app_settings', async () => {
    const { storage } = createSyllabusTestDeps();
    const clock = new FixedClockAdapter('2026-12-30T12:00:00.000Z');
    const idGenerator = makeIds();

    await markTrailStepUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: 'exam-trf',
      stepKey: 'reviews',
      dueReviewsCount: 1,
    });
    await markTrailStepUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: 'exam-trf',
      stepKey: 'micro_lesson',
      dueReviewsCount: 1,
    });

    const localTrf = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-trf',
      dueReviewsPort: { getDueCount: async () => 1 },
    });
    const localTse = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-tse',
      dueReviewsPort: { getDueCount: async () => 1 },
    });
    const otherAccTrf = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'acc-2',
      examProfileId: 'exam-trf',
      dueReviewsPort: { getDueCount: async () => 1 },
    });

    expect(localTrf.state.currentStepKey).toBe('real_questions');
    expect(localTse.state.currentStepKey).toBe('reviews');
    expect(otherAccTrf.state.currentStepKey).toBe('reviews');
  });

  it('faz fallback determinístico quando app_settings contém JSON corrompido ou currentStepKey inválido', async () => {
    const { storage } = createSyllabusTestDeps();
    const clock = new FixedClockAdapter('2026-12-30T12:00:00.000Z');
    const key = buildDailyTrailSettingKey('exam-trf', '2026-12-30');

    const corruptRecord: AppSettingRecord = {
      id: 'set-corrupt',
      accountId: 'local',
      createdAt: clock.nowIso(),
      updatedAt: clock.nowIso(),
      deletedAt: null,
      revision: 1,
      key,
      value: '{corrompido',
    };
    await storage.put('app_settings', corruptRecord);

    const recovered1 = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-trf',
      dueReviewsPort: { getDueCount: async () => 0 },
    });
    expect(recovered1.recoveredFromCorruption).toBe(true);
    expect(recovered1.state.currentStepKey).toBe('micro_lesson');

    const invalidStep: AppSettingRecord = {
      ...corruptRecord,
      revision: 2,
      value: JSON.stringify({
        accountId: 'local',
        examProfileId: 'exam-trf',
        civilDate: '2026-12-30',
        currentStepKey: 'passo_inexistente',
        steps: [],
      }),
    };
    await storage.put('app_settings', invalidStep);

    const recovered2 = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-trf',
      dueReviewsPort: { getDueCount: async () => 2 },
    });
    expect(recovered2.recoveredFromCorruption).toBe(true);
    expect(recovered2.state.currentStepKey).toBe('reviews');
  });

  it('lida com rejeição em DueReviewsSummaryPort sem bloquear passos 2..4 e lê blocos de hoje', async () => {
    const { storage } = createSyllabusTestDeps();
    const clock = new FixedClockAdapter('2026-12-30T12:00:00.000Z');
    const idGenerator = makeIds();

    const todayBlock: StudyBlock = {
      id: 'blk-today',
      accountId: 'local',
      createdAt: clock.nowIso(),
      updatedAt: clock.nowIso(),
      deletedAt: null,
      revision: 1,
      examProfileId: 'exam-trf',
      subjectId: 'subj-adm',
      title: 'Direito Administrativo: Atos',
      plannedDate: '2026-12-30',
      plannedMinutes: 45,
      weight: 'high',
      status: 'pending',
      source: 'generated_auto',
      orderIndex: 0,
    };
    const tomorrowBlock: StudyBlock = {
      ...todayBlock,
      id: 'blk-tomorrow',
      plannedDate: '2026-12-31',
    };
    await storage.putMany('study_blocks', [todayBlock, tomorrowBlock]);

    const trail = await getDailyTrailUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: 'exam-trf',
      dueReviewsPort: {
        getDueCount: async () => {
          throw new Error('timeout');
        },
      },
    });

    expect(trail.reviewsReadFailed).toBe(true);
    expect(trail.reviewsError).toBeTruthy();
    expect(trail.state.currentStepKey).toBe('micro_lesson');
    expect(trail.todayBlocks.map((b) => b.id)).toEqual(['blk-today']);

    const closed = await completeDayUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: 'exam-trf',
    });
    expect(closed.state.completedAt).toBe('2026-12-30T12:00:00.000Z');
    expect(closed.summary.accuracyPercent).toBe(0);

    const summaryOnly = await getDayClosingSummaryUseCase({
      storage,
      clock,
      accountId: 'local',
    });
    expect(summaryOnly.earnedXp).toBe(0);

    const persistedRaw = (
      await storage.list<AppSettingRecord>('app_settings', { accountId: 'local' })
    ).find((item) => item.key === buildDailyTrailSettingKey('exam-trf', '2026-12-30'));
    expect(persistedRaw).toBeTruthy();
    const persisted = JSON.parse(persistedRaw!.value) as DailyTrailState;
    expect(persisted.steps.every((step) => step.status === 'completed')).toBe(true);
  });
});

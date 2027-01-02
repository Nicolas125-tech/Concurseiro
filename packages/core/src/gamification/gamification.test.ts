import { describe, expect, it } from 'vitest';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  MigrationRecord,
  OutboxEntry,
  StoragePort,
  StorageQueryOptions,
} from '@guara/core/ports';
import type { ErrorEntry } from '../error-notebook/error-notebook.types';
import type { Flashcard } from '../flashcards/flashcards.types';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import type { QuestionAttempt } from '../study-engine/question-session.types';
import type { Subject } from '../syllabus/syllabus.types';
import {
  DEFAULT_GAMIFICATION_PREFS,
  GAMIFICATION_PREFS_SETTING_KEY,
  XP_SOURCE_MAX_AMOUNTS,
  calculateLevelFromXp,
  calculateXpForSource,
  claimMissionBonusUseCase,
  computeSubjectMasteryBadges,
  evaluateDailyStreak,
  evaluateMissions,
  getGamificationPrefsUseCase,
  getGamificationSnapshotUseCase,
  getIsoWeekKey,
  grantXpUseCase,
  saveGamificationPrefsUseCase,
  type XpEvent,
} from './index';

class FakeGamificationStorage implements StoragePort {
  private readonly tables = new Map<string, Map<string, EntityRecord>>();

  private getTable(name: string): Map<string, EntityRecord> {
    let table = this.tables.get(name);
    if (!table) {
      table = new Map();
      this.tables.set(name, table);
    }
    return table;
  }

  async getById<T extends EntityRecord>(
    collection: string,
    accountId: AccountId,
    id: EntityId,
  ): Promise<T | null> {
    const rec = this.getTable(collection).get(id);
    if (!rec || rec.accountId !== accountId || rec.deletedAt) return null;
    return { ...rec } as T;
  }

  async list<T extends EntityRecord>(
    collection: string,
    options: StorageQueryOptions,
  ): Promise<readonly T[]> {
    const out: T[] = [];
    for (const rec of this.getTable(collection).values()) {
      if (rec.accountId !== options.accountId) continue;
      if (!options.includeDeleted && rec.deletedAt) continue;
      out.push({ ...rec } as T);
    }
    return out;
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const table = this.getTable(collection);
    if (collection === 'xp_events') {
      const incomingKey = (record as { idempotencyKey?: unknown }).idempotencyKey;
      if (typeof incomingKey === 'string' && incomingKey.length > 0) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            (existing as { idempotencyKey?: unknown }).idempotencyKey === incomingKey
          ) {
            return { ...existing } as T;
          }
        }
      }
    }
    if (collection === 'app_settings') {
      const key = (record as { key?: unknown }).key;
      if (typeof key === 'string' && key.length > 0) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            (existing as { key?: unknown }).key === key
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged };
          }
        }
      }
    }
    table.set(record.id, { ...record });
    return { ...record };
  }

  async putMany<T extends EntityRecord>(
    collection: string,
    records: readonly T[],
  ): Promise<readonly T[]> {
    const out: T[] = [];
    for (const rec of records) {
      out.push(await this.put(collection, rec));
    }
    return out;
  }

  async softDelete(
    collection: string,
    accountId: AccountId,
    id: EntityId,
    deletedAt: string,
  ): Promise<void> {
    const table = this.getTable(collection);
    const existing = table.get(id);
    if (!existing || existing.accountId !== accountId) return;
    table.set(id, { ...existing, deletedAt, updatedAt: deletedAt });
  }

  async enqueueOutbox(): Promise<void> {}
  async listPendingOutbox(): Promise<readonly OutboxEntry[]> {
    return [];
  }
  async markOutboxStatus(): Promise<void> {}
  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> {
    return [];
  }
  async clearAccountData(accountId: AccountId): Promise<void> {
    for (const table of this.tables.values()) {
      for (const [id, rec] of table.entries()) {
        if (rec.accountId === accountId) table.delete(id);
      }
    }
  }
  async close(): Promise<void> {}
}

function makeDeps(initialIso = '2027-01-06T12:00:00.000Z') {
  let iso = initialIso;
  let seq = 0;
  const storage = new FakeGamificationStorage();
  const clock: ClockPort = {
    nowMs: () => Date.parse(iso),
    nowIso: () => iso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `gm-${seq}`;
    },
  };
  return {
    storage,
    clock,
    idGenerator,
    setIso: (next: string) => {
      iso = next;
    },
  };
}

function makeSession(
  overrides: Partial<BackupSessionLogRecord> & Pick<BackupSessionLogRecord, 'id' | 'startedAt'>,
): BackupSessionLogRecord {
  return {
    accountId: 'local',
    createdAt: overrides.startedAt,
    updatedAt: overrides.startedAt,
    deletedAt: null,
    revision: 1,
    idempotencyKey: `sess-${overrides.id}`,
    totalQuestions: 0,
    correctQuestions: 0,
    subjectQuery: 'Geral',
    ...overrides,
  };
}

function makeAttempt(
  overrides: Partial<QuestionAttempt> & Pick<QuestionAttempt, 'id' | 'createdAt' | 'isCorrect'>,
): QuestionAttempt {
  return {
    accountId: 'local',
    updatedAt: overrides.createdAt,
    deletedAt: null,
    revision: 1,
    sessionId: 'qs-1',
    examProfileId: 'exam-1',
    questionId: `q-${overrides.id}`,
    struckOptions: [],
    elapsedMs: 12_000,
    idempotencyKey: `att-${overrides.id}`,
    ...overrides,
  };
}

describe('gamification: xp-levels', () => {
  it('calcula XP determinístico e limitado por fonte', () => {
    expect(calculateXpForSource({ source: 'study_block_completed' })).toBe(25);
    expect(calculateXpForSource({ source: 'question_answered', isCorrect: false })).toBe(5);
    expect(calculateXpForSource({ source: 'question_answered', isCorrect: true })).toBe(10);
    expect(calculateXpForSource({ source: 'quick_log', correctQuestions: 0 })).toBe(15);
    expect(calculateXpForSource({ source: 'quick_log', correctQuestions: 22 })).toBe(59);
    expect(calculateXpForSource({ source: 'quick_log', correctQuestions: 500 })).toBe(
      XP_SOURCE_MAX_AMOUNTS.quick_log,
    );
    expect(calculateXpForSource({ source: 'error_reviewed', graduated: false })).toBe(10);
    expect(calculateXpForSource({ source: 'error_reviewed', graduated: true })).toBe(30);
    expect(calculateXpForSource({ source: 'flashcard_reviewed' })).toBe(5);
    expect(calculateXpForSource({ source: 'mock_exam_completed' })).toBe(100);
    expect(calculateXpForSource({ source: 'micro_lesson_completed', comboCount: 3 })).toBe(45);
    expect(calculateXpForSource({ source: 'micro_lesson_completed', comboCount: 99 })).toBe(
      XP_SOURCE_MAX_AMOUNTS.micro_lesson_completed,
    );
    expect(calculateXpForSource({ source: 'mission_bonus', rewardXp: 999 })).toBe(
      XP_SOURCE_MAX_AMOUNTS.mission_bonus,
    );
  });

  it('mapeia níveis com precisão sem NaN, Infinity ou progresso acima de 100%', () => {
    expect(calculateLevelFromXp(0)).toEqual({
      totalXp: 0,
      level: 1,
      currentLevelXp: 0,
      nextLevelXp: 100,
      progressPercent: 0,
    });
    expect(calculateLevelFromXp(50)).toMatchObject({
      level: 1,
      currentLevelXp: 50,
      nextLevelXp: 100,
      progressPercent: 50,
    });
    expect(calculateLevelFromXp(100)).toEqual({
      totalXp: 100,
      level: 2,
      currentLevelXp: 0,
      nextLevelXp: 150,
      progressPercent: 0,
    });
    expect(calculateLevelFromXp(250)).toEqual({
      totalXp: 250,
      level: 3,
      currentLevelXp: 0,
      nextLevelXp: 200,
      progressPercent: 0,
    });

    for (const bad of [-100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const progress = calculateLevelFromXp(bad);
      expect(Number.isFinite(progress.totalXp)).toBe(true);
      expect(Number.isFinite(progress.progressPercent)).toBe(true);
      expect(progress.level).toBe(1);
      expect(progress.progressPercent).toBeGreaterThanOrEqual(0);
      expect(progress.progressPercent).toBeLessThanOrEqual(100);
    }
  });
});

describe('gamification: streak-shields', () => {
  it('calcula chave de semana ISO em UTC civil', () => {
    expect(getIsoWeekKey('2027-01-01')).toBe('2026-W53');
    expect(getIsoWeekKey('2027-01-04')).toBe('2027-W01');
    expect(getIsoWeekKey('2027-01-10')).toBe('2027-W01');
    expect(getIsoWeekKey('2027-01-11')).toBe('2027-W02');
  });

  it('soma 3 dias seguidos estudados corretamente e gera janela de 28 dias', () => {
    const result = evaluateDailyStreak({
      activeDates: ['2027-01-04', '2027-01-05', '2027-01-06'],
      todayCivilDate: '2027-01-06',
      weeklyShieldLimit: 2,
    });

    expect(result.currentStreakDays).toBe(3);
    expect(result.bestStreakDays).toBe(3);
    expect(result.shieldsUsedThisWeek).toBe(0);
    expect(result.shieldsRemainingThisWeek).toBe(2);
    expect(result.shieldedDates).toEqual([]);
    expect(result.last28Days).toHaveLength(28);
    expect(result.last28Days[27]).toEqual({ date: '2027-01-06', status: 'active' });
  });

  it('consome 1 escudo semanal ao faltar 1 dia e preserva a sequência', () => {
    const result = evaluateDailyStreak({
      activeDates: ['2027-01-04', '2027-01-06'],
      todayCivilDate: '2027-01-06',
      weeklyShieldLimit: 2,
    });

    expect(result.currentStreakDays).toBe(2);
    expect(result.shieldsUsedThisWeek).toBe(1);
    expect(result.shieldsRemainingThisWeek).toBe(1);
    expect(result.shieldedDates).toEqual(['2027-01-05']);
    expect(result.last28Days[26]).toEqual({ date: '2027-01-05', status: 'shielded' });
  });

  it('reinicia a sequência ao faltar dia sem escudo disponível', () => {
    const noShields = evaluateDailyStreak({
      activeDates: ['2027-01-04', '2027-01-06'],
      todayCivilDate: '2027-01-06',
      weeklyShieldLimit: 0,
    });
    expect(noShields.currentStreakDays).toBe(1);
    expect(noShields.bestStreakDays).toBe(1);
    expect(noShields.shieldedDates).toEqual([]);

    const exhausted = evaluateDailyStreak({
      activeDates: ['2027-01-04'],
      todayCivilDate: '2027-01-07',
      weeklyShieldLimit: 1,
    });
    expect(exhausted.currentStreakDays).toBe(0);
    expect(exhausted.shieldsUsedThisWeek).toBe(1);
    expect(exhausted.shieldsRemainingThisWeek).toBe(0);
  });
});

describe('gamification: missions, badges e use-cases idempotentes', () => {
  it('deduplica grantXpUseCase por &[accountId+idempotencyKey] e isola contas', async () => {
    const deps = makeDeps();

    const first = await grantXpUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      source: 'quick_log',
      amount: 40,
      idempotencyKey: 'xp:shared-1',
    });
    const dupSameAccount = await grantXpUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      source: 'quick_log',
      amount: 40,
      idempotencyKey: 'xp:shared-1',
    });
    const otherAccount = await grantXpUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'acc-2',
      source: 'quick_log',
      amount: 40,
      idempotencyKey: 'xp:shared-1',
    });

    expect(first.ok && dupSameAccount.ok && otherAccount.ok).toBe(true);
    if (!first.ok || !dupSameAccount.ok || !otherAccount.ok) return;
    expect(first.duplicated).toBe(false);
    expect(dupSameAccount.duplicated).toBe(true);
    expect(dupSameAccount.event.id).toBe(first.event.id);
    expect(otherAccount.duplicated).toBe(false);
    expect(otherAccount.event.id).not.toBe(first.event.id);

    const localSnap = await getGamificationSnapshotUseCase({
      storage: deps.storage,
      clock: deps.clock,
      accountId: 'local',
    });
    const acc2Snap = await getGamificationSnapshotUseCase({
      storage: deps.storage,
      clock: deps.clock,
      accountId: 'acc-2',
    });
    expect(localSnap.level.totalXp).toBe(40);
    expect(acc2Snap.level.totalXp).toBe(40);
  });

  it('rejeita amount inválido, não inteiro ou acima do teto da fonte', async () => {
    const deps = makeDeps();
    for (const bad of [0, -10, 12.5, Number.NaN, 9999]) {
      const res = await grantXpUseCase({
        storage: deps.storage,
        clock: deps.clock,
        idGenerator: deps.idGenerator,
        accountId: 'local',
        source: 'flashcard_reviewed',
        amount: bad,
        idempotencyKey: `bad-${String(bad)}`,
      });
      expect(res.ok).toBe(false);
    }
  });

  it('credita bônus de missão exatamente 1 vez mesmo após múltiplas reivindicações', async () => {
    const deps = makeDeps('2027-01-06T12:00:00.000Z');
    await deps.storage.put(
      'session_logs',
      makeSession({
        id: 'ql-1',
        startedAt: '2027-01-06T09:00:00.000Z',
        totalQuestions: 20,
        correctQuestions: 16,
        subjectQuery: 'Direito Administrativo',
      }),
    );

    const missionsBefore = evaluateMissions({
      accountId: 'local',
      todayCivilDate: '2027-01-06',
      prefs: DEFAULT_GAMIFICATION_PREFS,
      sessionLogs: await deps.storage.list<BackupSessionLogRecord>('session_logs', {
        accountId: 'local',
      }),
      questionAttempts: [],
      errorEntries: [],
      flashcards: [],
      xpEvents: [],
    });
    const dailyQ = missionsBefore.find((m) => m.id === 'daily_questions');
    expect(dailyQ?.completed).toBe(true);
    expect(dailyQ?.claimed).toBe(false);
    expect(dailyQ?.idempotencyKey).toBe('mission:2027-01-06:daily_questions');

    const claim1 = await claimMissionBonusUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      missionId: 'daily_questions',
    });
    const claim2 = await claimMissionBonusUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      missionId: 'daily_questions',
    });
    expect(claim1.ok && claim2.ok).toBe(true);
    if (!claim1.ok || !claim2.ok) return;
    expect(claim1.alreadyClaimed).toBe(false);
    expect(claim2.alreadyClaimed).toBe(true);

    const snap = await getGamificationSnapshotUseCase({
      storage: deps.storage,
      clock: deps.clock,
      accountId: 'local',
    });
    expect(snap.level.totalXp).toBe(dailyQ?.rewardXp);
    expect(snap.missions.find((m) => m.id === 'daily_questions')?.claimed).toBe(true);
  });

  it('deriva selos de domínio Bronze/Prata/Ouro apenas com volume real mínimo', () => {
    const subjects: Subject[] = [
      {
        id: 's-gold',
        accountId: 'local',
        createdAt: '2027-01-01T00:00:00.000Z',
        updatedAt: '2027-01-01T00:00:00.000Z',
        deletedAt: null,
        revision: 1,
        canonicalKey: 'direito-administrativo',
        weight: 'high',
        name: 'Direito Administrativo',
      },
      {
        id: 's-silver',
        accountId: 'local',
        createdAt: '2027-01-01T00:00:00.000Z',
        updatedAt: '2027-01-01T00:00:00.000Z',
        deletedAt: null,
        revision: 1,
        canonicalKey: 'portugues',
        weight: 'medium',
        name: 'Português',
      },
      {
        id: 's-bronze',
        accountId: 'local',
        createdAt: '2027-01-01T00:00:00.000Z',
        updatedAt: '2027-01-01T00:00:00.000Z',
        deletedAt: null,
        revision: 1,
        canonicalKey: 'raciocinio-logico',
        weight: 'medium',
        name: 'Raciocínio Lógico',
      },
      {
        id: 's-low-volume',
        accountId: 'local',
        createdAt: '2027-01-01T00:00:00.000Z',
        updatedAt: '2027-01-01T00:00:00.000Z',
        deletedAt: null,
        revision: 1,
        canonicalKey: 'informatica',
        weight: 'low',
        name: 'Informática',
      },
    ];

    const attempts: QuestionAttempt[] = [
      ...Array.from({ length: 60 }, (_, i) =>
        makeAttempt({
          id: `g-${i}`,
          subjectId: 's-gold',
          createdAt: '2027-01-05T10:00:00.000Z',
          isCorrect: i < 54,
        }),
      ),
      ...Array.from({ length: 30 }, (_, i) =>
        makeAttempt({
          id: `sv-${i}`,
          subjectId: 's-silver',
          createdAt: '2027-01-05T10:00:00.000Z',
          isCorrect: i < 24,
        }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeAttempt({
          id: `br-${i}`,
          subjectId: 's-bronze',
          createdAt: '2027-01-05T10:00:00.000Z',
          isCorrect: i < 6,
        }),
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        makeAttempt({
          id: `lv-${i}`,
          subjectId: 's-low-volume',
          createdAt: '2027-01-05T10:00:00.000Z',
          isCorrect: true,
        }),
      ),
    ];

    const badges = computeSubjectMasteryBadges({
      accountId: 'local',
      subjects,
      questionAttempts: attempts,
      sessionLogs: [],
    });

    expect(badges.map((b) => [b.subjectId, b.tierLabel, b.accuracyPercent])).toEqual([
      ['s-gold', 'Ouro', 90],
      ['s-silver', 'Prata', 80],
      ['s-bronze', 'Bronze', 60],
    ]);
  });

  it('recupera gamification_prefs corrompidas e descarta xp_events inválidos no snapshot', async () => {
    const deps = makeDeps('2027-01-06T12:00:00.000Z');
    await deps.storage.put('app_settings', {
      id: 'bad-prefs',
      accountId: 'local',
      createdAt: '2027-01-06T12:00:00.000Z',
      updatedAt: '2027-01-06T12:00:00.000Z',
      deletedAt: null,
      revision: 1,
      key: GAMIFICATION_PREFS_SETTING_KEY,
      value: '{json-quebrado',
    } as EntityRecord);

    const prefs = await getGamificationPrefsUseCase({
      storage: deps.storage,
      accountId: 'local',
    });
    expect(prefs).toEqual(DEFAULT_GAMIFICATION_PREFS);

    const rejected = await saveGamificationPrefsUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      prefs: { weeklyShieldLimit: 99, dailyQuestionsGoal: 20, weeklyHoursGoal: 10 },
    });
    expect(rejected.ok).toBe(false);

    await deps.storage.put('xp_events', {
      id: 'bad-xp-neg',
      accountId: 'local',
      createdAt: '2027-01-06T12:00:00.000Z',
      updatedAt: '2027-01-06T12:00:00.000Z',
      deletedAt: null,
      revision: 1,
      source: 'quick_log',
      amount: -50,
      civilDate: '2027-01-06',
      idempotencyKey: 'bad-neg',
    } as XpEvent);
    await deps.storage.put('xp_events', {
      id: 'bad-xp-str',
      accountId: 'local',
      createdAt: '2027-01-06T12:00:00.000Z',
      updatedAt: '2027-01-06T12:00:00.000Z',
      deletedAt: null,
      revision: 1,
      source: 'quick_log',
      amount: 'abc' as unknown as number,
      civilDate: '2027-99-99',
      idempotencyKey: 'bad-str',
    } as XpEvent);
    await deps.storage.put('error_entries', {
      id: 'err-rev-1',
      accountId: 'local',
      createdAt: '2027-01-05T10:00:00.000Z',
      updatedAt: '2027-01-06T10:00:00.000Z',
      deletedAt: null,
      revision: 2,
      subjectId: 's-1',
      topicId: 't-1',
      promptSummary: 'Atos',
      reason: 'theory_gap',
      status: 'active',
      cadenceStep: 1,
      consecutiveHits: 1,
      nextReviewDate: '2027-01-09',
      lastReviewedAt: '2027-01-06T10:00:00.000Z',
      idempotencyKey: 'err-1',
    } as ErrorEntry);
    await deps.storage.put('flashcards', {
      id: 'fc-rev-1',
      accountId: 'local',
      createdAt: '2027-01-05T10:00:00.000Z',
      updatedAt: '2027-01-06T11:00:00.000Z',
      deletedAt: null,
      revision: 2,
      deckId: 'd-1',
      front: 'F',
      back: 'V',
      sm2: {
        repetitions: 1,
        intervalDays: 1,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-07',
        lastReviewedAt: '2027-01-06T11:00:00.000Z',
      },
      nextReviewDate: '2027-01-07',
      idempotencyKey: 'fc-1',
    } as Flashcard);

    const snap = await getGamificationSnapshotUseCase({
      storage: deps.storage,
      clock: deps.clock,
      accountId: 'local',
    });
    expect(snap.level.totalXp).toBe(0);
    expect(snap.corruptedEventsCount).toBe(2);
    expect(snap.missions.find((m) => m.id === 'daily_review')?.current).toBe(2);
  });
});

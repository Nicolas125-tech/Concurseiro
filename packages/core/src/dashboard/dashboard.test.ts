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
import type {
  BackupSessionLogRecord,
  MockExamRun,
  QuestionAttempt,
  Subject,
} from '../index';
import {
  DEFAULT_HOME_LAYOUT_PREFS,
  HOME_LAYOUT_PREFS_SETTING_KEY,
  classifyAccuracyTone,
  computeOverallAccuracy,
  computeSubjectAccuracyStats,
  getHomeLayoutPrefsUseCase,
  getOrderedHomeBlocks,
  getPerformanceSnapshotUseCase,
  moveHomeBlock,
  normalizeHomeLayoutPrefs,
  resetHomeLayoutPrefs,
  resetHomeLayoutPrefsUseCase,
  saveHomeLayoutPrefsUseCase,
  toggleHomeBlock,
} from './index';

class FakeDashboardStorage implements StoragePort {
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
    const saved: T[] = [];
    for (const record of records) {
      saved.push(await this.put(collection, record));
    }
    return saved;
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
    table.set(id, { ...existing, deletedAt, updatedAt: deletedAt, revision: existing.revision + 1 });
  }

  async enqueueOutbox(): Promise<void> {}
  async listPendingOutbox(): Promise<readonly OutboxEntry[]> { return []; }
  async markOutboxStatus(): Promise<void> {}
  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> { return []; }
  async clearAccountData(accountId: AccountId): Promise<void> {
    for (const table of this.tables.values()) {
      for (const [id, rec] of table.entries()) {
        if (rec.accountId === accountId) table.delete(id);
      }
    }
  }
  async close(): Promise<void> {}
  async deleteDatabase(): Promise<void> { this.tables.clear(); }
}

function makeHarness(nowIso = '2027-01-06T12:00:00.000Z') {
  let seq = 0;
  const storage = new FakeDashboardStorage();
  const clock: ClockPort = {
    nowMs: () => Date.parse(nowIso),
    nowIso: () => nowIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `dash-test-${seq}`;
    },
  };
  return { storage, clock, idGenerator, nowIso };
}

function makeSubject(
  id: string,
  name: string,
  accountId = 'local',
  deletedAt: string | null = null,
): Subject {
  return {
    id,
    accountId,
    createdAt: '2027-01-01T10:00:00.000Z',
    updatedAt: '2027-01-01T10:00:00.000Z',
    deletedAt,
    revision: 1,
    canonicalKey: `subj-${id}`,
    weight: 'high',
    name,
  };
}

function makeAttempt(
  overrides: Partial<QuestionAttempt> & { readonly id: string; readonly questionId: string },
): QuestionAttempt {
  return {
    accountId: 'local',
    createdAt: '2027-01-06T10:00:00.000Z',
    updatedAt: '2027-01-06T10:00:00.000Z',
    deletedAt: null,
    revision: 1,
    sessionId: 'sess-1',
    examProfileId: 'exam-1',
    isCorrect: true,
    struckOptions: [],
    elapsedMs: 5000,
    idempotencyKey: `idem-${overrides.id}`,
    ...overrides,
  };
}

describe('home-layout (funções puras)', () => {
  it('expõe 4 blocos padrão visíveis com ordens únicas 0..3', () => {
    expect(DEFAULT_HOME_LAYOUT_PREFS.blocks).toHaveLength(4);
    expect(DEFAULT_HOME_LAYOUT_PREFS.blocks.map((b) => b.key)).toEqual([
      'consistency_28d',
      'weekly_goals',
      'exam_countdown',
      'subject_accuracy',
    ]);
    expect(DEFAULT_HOME_LAYOUT_PREFS.blocks.every((b) => b.visible)).toBe(true);
    expect(DEFAULT_HOME_LAYOUT_PREFS.blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);
  });

  it('oculta e exibe blocos mantendo invariante de ordem 0..3 sem duplicatas', () => {
    const hidden = toggleHomeBlock(DEFAULT_HOME_LAYOUT_PREFS, 'weekly_goals');
    expect(hidden.blocks.find((b) => b.key === 'weekly_goals')?.visible).toBe(false);
    expect(hidden.blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);

    const shownAgain = toggleHomeBlock(hidden, 'weekly_goals', true);
    expect(shownAgain.blocks.find((b) => b.key === 'weekly_goals')?.visible).toBe(true);
    expect(shownAgain.blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);
    expect(new Set(shownAgain.blocks.map((b) => b.key)).size).toBe(4);
  });

  it('reordena blocos para cima e para baixo respeitando bordas e restaurando padrão', () => {
    const movedUp = moveHomeBlock(DEFAULT_HOME_LAYOUT_PREFS, 'subject_accuracy', 'up');
    expect(getOrderedHomeBlocks(movedUp).map((b) => b.key)).toEqual([
      'consistency_28d',
      'weekly_goals',
      'subject_accuracy',
      'exam_countdown',
    ]);
    expect(movedUp.blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);

    const movedEdge = moveHomeBlock(movedUp, 'consistency_28d', 'up');
    expect(movedEdge.blocks.map((b) => b.key)).toEqual([
      'consistency_28d',
      'weekly_goals',
      'subject_accuracy',
      'exam_countdown',
    ]);

    const movedDown = moveHomeBlock(movedUp, 'consistency_28d', 'down');
    expect(movedDown.blocks.map((b) => b.key)).toEqual([
      'weekly_goals',
      'consistency_28d',
      'subject_accuracy',
      'exam_countdown',
    ]);

    const reset = resetHomeLayoutPrefs();
    expect(reset).toEqual(DEFAULT_HOME_LAYOUT_PREFS);
    expect(reset.blocks).not.toBe(DEFAULT_HOME_LAYOUT_PREFS.blocks);
  });

  it('recupera estados parciais, duplicados, corrompidos ou com chaves desconhecidas', () => {
    expect(normalizeHomeLayoutPrefs(null)).toEqual(DEFAULT_HOME_LAYOUT_PREFS);
    expect(normalizeHomeLayoutPrefs('invalido')).toEqual(DEFAULT_HOME_LAYOUT_PREFS);
    expect(
      normalizeHomeLayoutPrefs({
        blocks: [{ key: 'hack', visible: false, order: 99 }],
      }),
    ).toEqual(DEFAULT_HOME_LAYOUT_PREFS);

    const partial = normalizeHomeLayoutPrefs({
      blocks: [
        { key: 'subject_accuracy', visible: false, order: 0 },
        { key: 'hack', visible: true, order: 1 },
        { key: 'subject_accuracy', visible: true, order: 2 },
        { key: 'exam_countdown', visible: 'not-bool', order: 1 },
      ],
    });

    expect(partial.blocks).toHaveLength(4);
    expect(partial.blocks.map((b) => b.key)).toEqual([
      'subject_accuracy',
      'exam_countdown',
      'consistency_28d',
      'weekly_goals',
    ]);
    expect(partial.blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);
    expect(partial.blocks.find((b) => b.key === 'subject_accuracy')?.visible).toBe(false);
    expect(partial.blocks.find((b) => b.key === 'exam_countdown')?.visible).toBe(true);
    expect(partial.blocks.find((b) => b.key === 'consistency_28d')?.visible).toBe(true);
  });
});

describe('performance-summary (funções puras)', () => {
  it('ignora questões anuladas (isCorrect === null), evita divisão por zero e isola por accountId', () => {
    const subjects: Subject[] = [
      makeSubject('subj-adm', 'Direito Administrativo', 'local'),
      makeSubject('subj-port', 'Português', 'local'),
      makeSubject('subj-other', 'Matéria de outra conta', 'other-acc'),
      makeSubject('subj-del', 'Excluída', 'local', '2027-01-02T00:00:00.000Z'),
    ];

    const attempts: QuestionAttempt[] = [
      makeAttempt({ id: 'a1', questionId: 'q1', subjectId: 'subj-adm', isCorrect: true }),
      makeAttempt({ id: 'a2', questionId: 'q2', subjectId: 'subj-adm', isCorrect: true }),
      makeAttempt({ id: 'a3', questionId: 'q3', subjectId: 'subj-adm', isCorrect: false }),
      makeAttempt({ id: 'a4', questionId: 'q4', subjectId: 'subj-adm', isCorrect: null }),
      makeAttempt({ id: 'a5', questionId: 'q5', subjectId: 'subj-port', isCorrect: null }),
      makeAttempt({
        id: 'a6',
        questionId: 'q6',
        subjectId: 'subj-adm',
        accountId: 'other-acc',
        isCorrect: false,
      }),
      makeAttempt({
        id: 'a7',
        questionId: 'q7',
        subjectId: 'subj-adm',
        isCorrect: false,
        deletedAt: '2027-01-06T11:00:00.000Z',
      }),
    ];

    const stats = computeSubjectAccuracyStats(attempts, subjects, 'local');
    expect(stats).toEqual([
      {
        subjectId: 'subj-adm',
        subjectName: 'Direito Administrativo',
        totalAnswered: 3,
        correctCount: 2,
        accuracyPercent: 67,
      },
      {
        subjectId: 'subj-port',
        subjectName: 'Português',
        totalAnswered: 0,
        correctCount: 0,
        accuracyPercent: 0,
      },
    ]);

    const overall = computeOverallAccuracy(stats);
    expect(overall).toEqual({
      totalAnswered: 3,
      correctCount: 2,
      accuracyPercent: 67,
    });

    expect(computeOverallAccuracy([])).toEqual({
      totalAnswered: 0,
      correctCount: 0,
      accuracyPercent: 0,
    });

    expect(classifyAccuracyTone(70)).toBe('success');
    expect(classifyAccuracyTone(55)).toBe('warning');
    expect(classifyAccuracyTone(49)).toBe('danger');
  });
});

describe('dashboard use-cases (persistência escopada e falha parcial)', () => {
  it('salva, recupera e reseta home_layout_prefs escopado por accountId e recupera JSON corrompido', async () => {
    const h = makeHarness();

    const initial = await getHomeLayoutPrefsUseCase({
      storage: h.storage,
      accountId: 'local',
    });
    expect(initial).toEqual(DEFAULT_HOME_LAYOUT_PREFS);

    const custom = moveHomeBlock(
      toggleHomeBlock(initial, 'exam_countdown', false),
      'subject_accuracy',
      'up',
    );
    await saveHomeLayoutPrefsUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      prefs: custom,
    });

    const loadedLocal = await getHomeLayoutPrefsUseCase({
      storage: h.storage,
      accountId: 'local',
    });
    expect(loadedLocal).toEqual(custom);

    // Outra conta permanece no padrão
    const loadedOther = await getHomeLayoutPrefsUseCase({
      storage: h.storage,
      accountId: 'other-acc',
    });
    expect(loadedOther).toEqual(DEFAULT_HOME_LAYOUT_PREFS);

    // JSON corrompido em app_settings faz fallback seguro
    await h.storage.put('app_settings', {
      id: 'corrupt-home',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 2,
      key: HOME_LAYOUT_PREFS_SETTING_KEY,
      value: '{corrompido!',
    } as EntityRecord);
    const recovered = await getHomeLayoutPrefsUseCase({
      storage: h.storage,
      accountId: 'local',
    });
    expect(recovered).toEqual(DEFAULT_HOME_LAYOUT_PREFS);

    const reset = await resetHomeLayoutPrefsUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
    });
    expect(reset).toEqual(DEFAULT_HOME_LAYOUT_PREFS);
  });

  it('consolida métricas reais e isola rejeição de listMockHistoryUseCase sem quebrar demais blocos', async () => {
    const h = makeHarness('2027-01-06T12:00:00.000Z');
    await h.storage.put('subjects', makeSubject('subj-adm', 'Direito Administrativo'));
    await h.storage.put(
      'question_attempts',
      makeAttempt({ id: 'att-1', questionId: 'q1', subjectId: 'subj-adm', isCorrect: true }),
    );
    await h.storage.put('session_logs', {
      id: 'log-study',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      startedAt: '2027-01-06T09:00:00.000Z',
      idempotencyKey: 'study-1',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Estudo livre',
      mode: 'free_study',
      focusCategory: 'study',
      durationSeconds: 3600,
      durationMinutes: 60,
    } as BackupSessionLogRecord);
    await h.storage.put('session_logs', {
      id: 'log-work',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      startedAt: '2027-01-06T10:00:00.000Z',
      idempotencyKey: 'work-1',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Trabalho livre',
      mode: 'free_work',
      focusCategory: 'work',
      durationSeconds: 1800,
      durationMinutes: 30,
    } as BackupSessionLogRecord);
    await h.storage.put('mock_exam_runs', {
      id: 'mock-1',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      examProfileId: 'exam-1',
      format: 'cebraspe',
      mode: 'real_exam',
      status: 'completed',
      questionIds: ['q1'],
      answers: {},
      durationMs: 600_000,
      startedAt: '2027-01-05T10:00:00.000Z',
      targetEndAtMs: 0,
      finishedAt: '2027-01-05T10:10:00.000Z',
      score: {
        totalQuestions: 10,
        answeredCount: 10,
        correctCount: 8,
        wrongCount: 2,
        blankCount: 0,
        annulledCount: 0,
        netScore: 6,
        netPercent: 60,
        cutoffDiff: 1,
        avgSecondsPerQuestion: 60,
      },
      idempotencyKey: 'mock-run-1',
    } as MockExamRun);

    const healthy = await getPerformanceSnapshotUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      examProfileId: 'exam-1',
    });
    expect(healthy.overallAccuracyPercent).toBe(100);
    expect(healthy.weeklyFocus.studyMinutes).toBe(60);
    expect(healthy.weeklyFocus.workMinutes).toBe(30);
    expect(healthy.streak.currentStreakDays).toBe(1);
    expect(healthy.mockHistory).toHaveLength(1);
    expect(healthy.mockHistoryError).toBeNull();

    const failed = await getPerformanceSnapshotUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      examProfileId: 'exam-1',
      listMockHistory: async () => {
        throw new Error('indexeddb failure');
      },
    });
    expect(failed.mockHistory).toEqual([]);
    expect(failed.mockHistoryError).toBe(
      'Não foi possível carregar o histórico de simulados agora.',
    );
    expect(failed.weeklyFocus.studyMinutes).toBe(60);
    expect(failed.streak.currentStreakDays).toBe(1);
    expect(failed.overallAccuracyPercent).toBe(100);
  });
});

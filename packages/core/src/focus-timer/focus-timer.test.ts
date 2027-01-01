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
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import {
  DEFAULT_STUDY_FOCUS_PREFERENCES,
  FOCUS_TIMER_ACTIVE_SETTING_KEY,
  MIN_NET_SESSION_MS,
  SHORT_SESSION_DISCARDED_MESSAGE,
  STUDY_FOCUS_PREFS_SETTING_KEY,
  advancePomodoroPhase,
  computeWeeklyFocusSummary,
  createIdleFocusTimerState,
  finishFocusSessionUseCase,
  formatFocusClock,
  formatFocusMinutesLabel,
  getActiveFocusTimerUseCase,
  getElapsedMs,
  getPomodoroRemainingMs,
  getStudyFocusPrefsUseCase,
  logManualFocusTimeUseCase,
  pauseTimer,
  resumeTimer,
  saveActiveFocusTimerUseCase,
  saveStudyFocusPrefsUseCase,
  shouldPersistSession,
  startTimer,
} from './index';

class FakeStorage implements StoragePort {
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
    const items = Array.from(this.getTable(collection).values()).filter(
      (rec) => rec.accountId === options.accountId && (options.includeDeleted || !rec.deletedAt),
    );
    return items.map((rec) => ({ ...rec }) as T);
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const table = this.getTable(collection);
    if (collection === 'session_logs') {
      const idemKey = (record as { readonly idempotencyKey?: string }).idempotencyKey;
      if (idemKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            (existing as { readonly idempotencyKey?: string }).idempotencyKey === idemKey
          ) {
            return { ...existing } as T;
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
    for (const r of records) {
      out.push(await this.put(collection, r));
    }
    return out;
  }

  async softDelete(): Promise<void> {}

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
        if (rec.accountId === accountId) {
          table.delete(id);
        }
      }
    }
  }

  async close(): Promise<void> {}
}

function makeHarness(initialIso = '2027-01-06T12:00:00.000Z') {
  let currentMs = Date.parse(initialIso);
  let seq = 0;
  const clock: ClockPort = {
    nowMs: () => currentMs,
    nowIso: () => new Date(currentMs).toISOString(),
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `ft-${seq}`;
    },
  };
  return {
    storage: new FakeStorage(),
    clock,
    idGenerator,
    advanceMs: (deltaMs: number) => {
      currentMs += deltaMs;
    },
  };
}

describe('focus-timer engine (pure, zero drift)', () => {
  it('calcula getElapsedMs exato em start -> 90s -> pause -> 60s -> resume -> 30s = 120_000 ms', () => {
    const t0 = Date.parse('2027-01-06T12:00:00.000Z');
    const started = startTimer({
      mode: 'free_study',
      subjectId: 'subj-adm',
      nowMs: t0,
      idempotencyKey: 'sess:1',
    });

    expect(getElapsedMs(started, t0 + 90_000)).toBe(90_000);
    const paused = pauseTimer(started, t0 + 90_000);
    expect(paused.status).toBe('paused');
    expect(getElapsedMs(paused, t0 + 150_000)).toBe(90_000);

    const resumed = resumeTimer(paused, t0 + 150_000);
    expect(resumed.status).toBe('running');
    expect(getElapsedMs(resumed, t0 + 180_000)).toBe(120_000);
  });

  it('aplica piso mínimo de 60_000 ms em shouldPersistSession', () => {
    expect(MIN_NET_SESSION_MS).toBe(60_000);
    expect(shouldPersistSession(59_999)).toBe(false);
    expect(shouldPersistSession(60_000)).toBe(true);
    expect(shouldPersistSession(Number.NaN)).toBe(false);
    expect(shouldPersistSession(-1000)).toBe(false);
  });

  it('avança ciclos Pomodoro de focus -> short_break -> focus -> long_break', () => {
    const prefs = { ...DEFAULT_STUDY_FOCUS_PREFERENCES, pomodoroCycles: 2, pomodoroFocusMin: 25 };
    const t0 = 1_700_000_000_000;
    const s0 = startTimer({
      mode: 'pomodoro',
      phase: 'focus',
      subjectId: 'subj-con',
      nowMs: t0,
      idempotencyKey: 'pomo:1',
    });
    expect(getPomodoroRemainingMs(s0, prefs, t0 + 60_000)).toBe(24 * 60_000);

    const step1 = advancePomodoroPhase(s0, prefs, t0 + 25 * 60_000, 'pomo:break1');
    expect(step1.finishedPhase).toBe('focus');
    expect(step1.shouldLogFocus).toBe(true);
    expect(step1.nextState.phase).toBe('short_break');
    expect(step1.nextState.completedCycles).toBe(1);

    const step2 = advancePomodoroPhase(step1.nextState, prefs, t0 + 30 * 60_000, 'pomo:2');
    expect(step2.finishedPhase).toBe('short_break');
    expect(step2.shouldLogFocus).toBe(false);
    expect(step2.nextState.phase).toBe('focus');
    expect(step2.nextState.status).toBe('paused');

    const s2Run = resumeTimer(step2.nextState, t0 + 31 * 60_000);
    const step3 = advancePomodoroPhase(s2Run, prefs, t0 + 56 * 60_000, 'pomo:long');
    expect(step3.nextState.phase).toBe('long_break');
    expect(step3.nextState.completedCycles).toBe(2);
  });

  it('computeWeeklyFocusSummary separa studyMinutes e workMinutes, soma por subjectId e filtra por accountId', () => {
    const base: Omit<
      BackupSessionLogRecord,
      'id' | 'accountId' | 'startedAt' | 'idempotencyKey' | 'mode' | 'subjectId' | 'durationSeconds' | 'durationMinutes' | 'focusCategory'
    > = {
      createdAt: '2027-01-06T12:00:00.000Z',
      updatedAt: '2027-01-06T12:00:00.000Z',
      deletedAt: null,
      revision: 1,
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Estudo',
    };
    const logs: BackupSessionLogRecord[] = [
      {
        ...base,
        id: 'l1',
        accountId: 'local',
        startedAt: '2027-01-04T09:00:00.000Z', // segunda-feira
        idempotencyKey: 'k1',
        mode: 'pomodoro',
        subjectId: 'subj-adm',
        durationSeconds: 1500,
        durationMinutes: 25,
      },
      {
        ...base,
        id: 'l2',
        accountId: 'local',
        startedAt: '2027-01-06T10:00:00.000Z',
        idempotencyKey: 'k2',
        mode: 'free_study',
        subjectId: 'subj-adm',
        durationSeconds: 900,
        durationMinutes: 15,
      },
      {
        ...base,
        id: 'l3',
        accountId: 'local',
        startedAt: '2027-01-06T14:00:00.000Z',
        idempotencyKey: 'k3',
        mode: 'free_work',
        subjectId: 'subj-proj',
        durationSeconds: 1800,
        durationMinutes: 30,
      },
      {
        ...base,
        id: 'l4',
        accountId: 'local',
        startedAt: '2027-01-07T08:00:00.000Z',
        idempotencyKey: 'k4',
        mode: 'manual_external',
        focusCategory: 'work',
        subjectId: 'subj-proj',
        durationSeconds: 600,
        durationMinutes: 10,
      },
      {
        ...base,
        id: 'l5',
        accountId: 'local',
        startedAt: '2027-01-03T23:59:59.000Z', // semana anterior
        idempotencyKey: 'k5',
        mode: 'free_study',
        subjectId: 'subj-adm',
        durationSeconds: 3600,
        durationMinutes: 60,
      },
      {
        ...base,
        id: 'l6',
        accountId: 'acc-2', // outra conta
        startedAt: '2027-01-06T11:00:00.000Z',
        idempotencyKey: 'k6',
        mode: 'free_study',
        subjectId: 'subj-adm',
        durationSeconds: 3600,
        durationMinutes: 60,
      },
    ];

    const summary = computeWeeklyFocusSummary(logs, '2027-01-04', 'local');
    expect(summary).toEqual({
      weekStartCivilDate: '2027-01-04',
      studyMinutes: 40,
      workMinutes: 40,
      totalMinutes: 80,
      bySubjectId: {
        'subj-adm': 40,
        'subj-proj': 40,
      },
    });
  });

  it('formata relógio e resumo semanal em PT-BR sem NaN', () => {
    expect(formatFocusClock(0)).toBe('00:00');
    expect(formatFocusClock(95_000)).toBe('01:35');
    expect(formatFocusClock(3_665_000)).toBe('01:01:05');
    expect(formatFocusClock(Number.NaN)).toBe('00:00');
    expect(formatFocusMinutesLabel(0)).toBe('0 min');
    expect(formatFocusMinutesLabel(45)).toBe('45 min');
    expect(formatFocusMinutesLabel(60)).toBe('1h');
    expect(formatFocusMinutesLabel(85)).toBe('1h 25min');
  });
});

describe('focus-timer use-cases', () => {
  it('descarta sessão < 60s sem poluir session_logs e grava sessão >= 60s com idempotência', async () => {
    const h = makeHarness();
    const t0 = h.clock.nowMs();
    const shortTimer = startTimer({
      mode: 'free_study',
      subjectId: 'subj-adm',
      nowMs: t0,
      idempotencyKey: 'short-1',
    });

    h.advanceMs(59_999);
    const shortRes = await finishFocusSessionUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      timer: shortTimer,
      subjectLabel: 'Direito Administrativo',
      autoLogNetHours: true,
    });
    expect(shortRes.persisted).toBe(false);
    expect(shortRes.message).toBe(SHORT_SESSION_DISCARDED_MESSAGE);
    expect(await h.storage.list('session_logs', { accountId: 'local' })).toHaveLength(0);

    const longTimer = startTimer({
      mode: 'free_work',
      subjectId: 'subj-dir',
      nowMs: h.clock.nowMs(),
      idempotencyKey: 'long-1',
    });
    h.advanceMs(125_000);
    const okRes = await finishFocusSessionUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      timer: longTimer,
      subjectLabel: 'Trabalho técnico',
      autoLogNetHours: true,
    });
    expect(okRes.persisted).toBe(true);
    const savedLogs = await h.storage.list<BackupSessionLogRecord>('session_logs', {
      accountId: 'local',
    });
    expect(savedLogs).toHaveLength(1);
    expect(savedLogs[0]?.mode).toBe('free_work');
    expect(savedLogs[0]?.durationSeconds).toBe(125);
    expect(savedLogs[0]?.durationMinutes).toBe(2);

    // Reenvio idempotente não duplica
    await finishFocusSessionUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      timer: longTimer,
      subjectLabel: 'Trabalho técnico',
      autoLogNetHours: true,
    });
    expect(await h.storage.list('session_logs', { accountId: 'local' })).toHaveLength(1);
  });

  it('valida lançamento manual externo (1..720 min) e recupera defaults quando storage está corrompido', async () => {
    const h = makeHarness();

    const badLow = await logManualFocusTimeUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { minutes: 0, category: 'study', civilDate: '2027-01-06' },
    });
    expect(badLow.ok).toBe(false);

    const badHigh = await logManualFocusTimeUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { minutes: 721, category: 'work', civilDate: '2027-01-06' },
    });
    expect(badHigh.ok).toBe(false);

    const good = await logManualFocusTimeUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        minutes: 90,
        category: 'study',
        civilDate: '2027-01-06',
        subjectId: 'subj-port',
        subjectLabel: 'Português',
      },
    });
    expect(good.ok).toBe(true);
    const logs = await h.storage.list<BackupSessionLogRecord>('session_logs', {
      accountId: 'local',
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.mode).toBe('manual_external');
    expect(logs[0]?.focusCategory).toBe('study');
    expect(logs[0]?.durationMinutes).toBe(90);

    // Corrupção em app_settings cai para defaults seguros
    await h.storage.put('app_settings', {
      id: 'bad-prefs',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      key: STUDY_FOCUS_PREFS_SETTING_KEY,
      value: '{corrompido!',
    });
    await h.storage.put('app_settings', {
      id: 'bad-timer',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      key: FOCUS_TIMER_ACTIVE_SETTING_KEY,
      value: '{"startedAtMs":"abc"}',
    });
    const prefs = await getStudyFocusPrefsUseCase({ storage: h.storage, accountId: 'local' });
    expect(prefs).toEqual(DEFAULT_STUDY_FOCUS_PREFERENCES);
    const timer = await getActiveFocusTimerUseCase({ storage: h.storage, accountId: 'local' });
    expect(timer.status).toBe('idle');
    expect(timer.accumulatedMs).toBe(0);

    // Persistência de preferências e sincronização da chave sm2_daily_limit
    const saveRes = await saveStudyFocusPrefsUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      prefs: {
        ...DEFAULT_STUDY_FOCUS_PREFERENCES,
        pomodoroFocusMin: 50,
        sm2DailyLimit: 35,
        defaultMockFormat: 'standard',
        defaultMockMode: 'training',
      },
    });
    expect(saveRes.ok).toBe(true);
    const reloaded = await getStudyFocusPrefsUseCase({ storage: h.storage, accountId: 'local' });
    expect(reloaded.pomodoroFocusMin).toBe(50);
    expect(reloaded.sm2DailyLimit).toBe(35);
    expect(reloaded.defaultMockFormat).toBe('standard');
    expect(reloaded.defaultMockMode).toBe('training');

    // Salva e recupera timer ativo sem perder segundos
    const active = startTimer({
      mode: 'free_study',
      nowMs: h.clock.nowMs(),
      idempotencyKey: 'persist-1',
    });
    await saveActiveFocusTimerUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      timer: active,
    });
    const recovered = await getActiveFocusTimerUseCase({ storage: h.storage, accountId: 'local' });
    expect(recovered.idempotencyKey).toBe('persist-1');
    expect(recovered.status).toBe('running');
    expect(createIdleFocusTimerState('').status).toBe('idle');
  });
});

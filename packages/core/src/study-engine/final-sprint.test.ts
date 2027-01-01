import { describe, expect, it } from 'vitest';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  IsoTimestamp,
  StoragePort,
  StorageQueryOptions,
} from '../ports';
import {
  FINAL_SPRINT_THRESHOLD_DAYS,
  buildFinalSprintSettingKey,
  getFinalSprintManualEnabledUseCase,
  parseFinalSprintManualValue,
  resolveFinalSprintStatus,
  setFinalSprintManualEnabledUseCase,
} from './final-sprint';

function createFakeSettingsStorage(): StoragePort {
  const settings = new Map<string, EntityRecord>();
  return {
    async getById<T extends EntityRecord>(_c: string, accountId: AccountId, id: EntityId) {
      const rec = settings.get(id);
      if (!rec || rec.accountId !== accountId || rec.deletedAt) return null;
      return { ...rec } as T;
    },
    async list<T extends EntityRecord>(_c: string, options: StorageQueryOptions) {
      return Array.from(settings.values())
        .filter((rec) => rec.accountId === options.accountId && (options.includeDeleted || !rec.deletedAt))
        .map((rec) => ({ ...rec }) as T);
    },
    async put<T extends EntityRecord>(_c: string, record: T) {
      settings.set(record.id, { ...record });
      return { ...record };
    },
    async putMany<T extends EntityRecord>(c: string, records: readonly T[]) {
      const out: T[] = [];
      for (const r of records) out.push(await this.put(c, r));
      return out;
    },
    async softDelete(_c: string, accountId: AccountId, id: EntityId, deletedAt: IsoTimestamp) {
      const rec = settings.get(id);
      if (rec && rec.accountId === accountId) {
        settings.set(id, { ...rec, deletedAt, updatedAt: deletedAt, revision: rec.revision + 1 });
      }
    },
    async enqueueOutbox() {},
    async listPendingOutbox() {
      return [];
    },
    async markOutboxStatus() {},
    async getAppliedMigrations() {
      return [];
    },
    async clearAccountData(accountId: AccountId) {
      for (const [id, rec] of settings.entries()) {
        if (rec.accountId === accountId) settings.delete(id);
      }
    },
    async close() {},
  };
}

const TODAY_ISO = '2027-01-01T15:00:00.000Z';

describe('final-sprint', () => {
  it('usa limiar de 15 dias para ativação automática e singular/hoje', () => {
    expect(FINAL_SPRINT_THRESHOLD_DAYS).toBe(15);

    expect(resolveFinalSprintStatus('2027-01-16', TODAY_ISO, false)).toEqual({
      active: true,
      mode: 'auto',
      daysRemaining: 15,
      label: 'Reta Final · 15 dias',
    });

    expect(resolveFinalSprintStatus('2027-01-02', TODAY_ISO, false)).toEqual({
      active: true,
      mode: 'auto',
      daysRemaining: 1,
      label: 'Reta Final · 1 dia',
    });

    expect(resolveFinalSprintStatus('2027-01-01', TODAY_ISO, false)).toEqual({
      active: true,
      mode: 'auto',
      daysRemaining: 0,
      label: 'Reta Final · Hoje',
    });
  });

  it('controla ativação manual quando > 15 dias ou sem data', () => {
    expect(resolveFinalSprintStatus('2027-01-17', TODAY_ISO, false)).toEqual({
      active: false,
      mode: 'off',
      daysRemaining: 16,
      label: 'Reta Final desligada',
    });

    expect(resolveFinalSprintStatus('2027-01-17', TODAY_ISO, true)).toEqual({
      active: true,
      mode: 'manual',
      daysRemaining: 16,
      label: 'Reta Final (manual)',
    });

    expect(resolveFinalSprintStatus(null, TODAY_ISO, true)).toEqual({
      active: true,
      mode: 'manual',
      daysRemaining: null,
      label: 'Reta Final (manual)',
    });
  });

  it('retorna off para prova passada, inválida ou arquivada sem produzir NaN', () => {
    const pastOff = resolveFinalSprintStatus('2026-12-31', TODAY_ISO, false);
    expect(pastOff).toEqual({
      active: false,
      mode: 'off',
      daysRemaining: -1,
      label: 'Reta Final desligada',
    });

    const pastManual = resolveFinalSprintStatus('2026-12-31', TODAY_ISO, true);
    expect(pastManual.active).toBe(false);
    expect(pastManual.mode).toBe('off');

    const invalidDate = resolveFinalSprintStatus('2027-02-31', TODAY_ISO, false);
    expect(invalidDate.active).toBe(false);
    expect(invalidDate.daysRemaining).toBeNull();
    expect(invalidDate.label).not.toContain('NaN');

    const archived = resolveFinalSprintStatus('2027-01-05', TODAY_ISO, true, 'archived');
    expect(archived.active).toBe(false);
    expect(archived.mode).toBe('off');
  });

  it('faz fallback seguro para false quando o valor em app_settings está corrompido', () => {
    expect(parseFinalSprintManualValue('true')).toBe(true);
    expect(parseFinalSprintManualValue('false')).toBe(false);
    expect(parseFinalSprintManualValue('{corrompido')).toBe(false);
    expect(parseFinalSprintManualValue('1')).toBe(false);
    expect(parseFinalSprintManualValue('sim')).toBe(false);
    expect(parseFinalSprintManualValue(null)).toBe(false);
    expect(parseFinalSprintManualValue(undefined)).toBe(false);
  });

  it('persiste final_sprint_manual:<examProfileId> escopado por accountId', async () => {
    const storage = createFakeSettingsStorage();
    const clock: ClockPort = { nowMs: () => Date.parse(TODAY_ISO), nowIso: () => TODAY_ISO };
    let seq = 0;
    const idGenerator: IdGeneratorPort = { generate: () => `fs-${(seq += 1)}` };

    expect(buildFinalSprintSettingKey('exam-1')).toBe('final_sprint_manual:exam-1');

    await setFinalSprintManualEnabledUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: 'exam-1',
      enabled: true,
    });

    expect(
      await getFinalSprintManualEnabledUseCase({
        storage,
        accountId: 'local',
        examProfileId: 'exam-1',
      }),
    ).toBe(true);

    // Outra conta permanece isolada
    expect(
      await getFinalSprintManualEnabledUseCase({
        storage,
        accountId: 'acc-2',
        examProfileId: 'exam-1',
      }),
    ).toBe(false);

    // Valor corrompido devolve false sem exceção
    await storage.put('app_settings', {
      id: 'corrupted-1',
      accountId: 'local',
      createdAt: TODAY_ISO,
      updatedAt: TODAY_ISO,
      deletedAt: null,
      revision: 1,
      key: 'final_sprint_manual:exam-bad',
      value: '{INVALID_JSON',
    });
    expect(
      await getFinalSprintManualEnabledUseCase({
        storage,
        accountId: 'local',
        examProfileId: 'exam-bad',
      }),
    ).toBe(false);
  });
});

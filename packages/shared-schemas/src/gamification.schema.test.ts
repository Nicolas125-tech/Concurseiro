import { describe, expect, it } from 'vitest';
import {
  GamificationPrefsSchema,
  XpEventSchema,
  parseGamificationPrefsJson,
  validateXpEventRecord,
} from './gamification.schema';
import { BackupEnvelopeSchema } from './backup.schema';

describe('gamification.schema', () => {
  it('valida XpEventSchema estrito e rejeita valores negativos, texto ou campos extras', () => {
    const valid = XpEventSchema.safeParse({
      id: 'xp-1',
      accountId: 'local',
      createdAt: '2027-01-06T12:00:00.000Z',
      updatedAt: '2027-01-06T12:00:00.000Z',
      deletedAt: null,
      revision: 1,
      source: 'quick_log',
      amount: 35,
      civilDate: '2027-01-06',
      referenceId: 'sess-1',
      idempotencyKey: 'xp:quick-log:sess-1',
      points: 35,
      reason: 'quick_log',
    });
    expect(valid.success).toBe(true);

    expect(
      validateXpEventRecord({
        id: 'xp-bad-neg',
        accountId: 'local',
        createdAt: '2027-01-06T12:00:00.000Z',
        updatedAt: '2027-01-06T12:00:00.000Z',
        revision: 1,
        source: 'quick_log',
        amount: -50,
        civilDate: '2027-01-06',
        idempotencyKey: 'xp:bad',
      }).ok,
    ).toBe(false);

    expect(
      validateXpEventRecord({
        id: 'xp-bad-cap',
        accountId: 'local',
        createdAt: '2027-01-06T12:00:00.000Z',
        updatedAt: '2027-01-06T12:00:00.000Z',
        revision: 1,
        source: 'flashcard_reviewed',
        amount: 90,
        civilDate: '2027-01-06',
        idempotencyKey: 'xp:bad-cap',
      }).ok,
    ).toBe(false);

    expect(
      validateXpEventRecord({
        id: 'xp-bad-date',
        accountId: 'local',
        createdAt: '2027-01-06T12:00:00.000Z',
        updatedAt: '2027-01-06T12:00:00.000Z',
        revision: 1,
        source: 'quick_log',
        amount: 20,
        civilDate: '2027-13-40',
        idempotencyKey: 'xp:bad-date',
      }).ok,
    ).toBe(false);
  });

  it('valida GamificationPrefsSchema (.strict()) e faz fallback seguro em JSON corrompido', () => {
    expect(
      GamificationPrefsSchema.safeParse({
        weeklyShieldLimit: 2,
        dailyQuestionsGoal: 20,
        weeklyHoursGoal: 10,
      }).success,
    ).toBe(true);

    expect(
      GamificationPrefsSchema.safeParse({
        weeklyShieldLimit: -1,
        dailyQuestionsGoal: 20,
        weeklyHoursGoal: 10,
      }).success,
    ).toBe(false);

    expect(
      GamificationPrefsSchema.safeParse({
        weeklyShieldLimit: 99,
        dailyQuestionsGoal: 20,
        weeklyHoursGoal: 10,
      }).success,
    ).toBe(false);

    expect(
      GamificationPrefsSchema.safeParse({
        weeklyShieldLimit: 2,
        dailyQuestionsGoal: 0,
        weeklyHoursGoal: 10,
      }).success,
    ).toBe(false);

    expect(
      GamificationPrefsSchema.safeParse({
        weeklyShieldLimit: 2,
        dailyQuestionsGoal: 20,
        weeklyHoursGoal: 10,
        extra: true,
      }).success,
    ).toBe(false);

    expect(parseGamificationPrefsJson('{corrompido')).toEqual({
      weeklyShieldLimit: 2,
      dailyQuestionsGoal: 20,
      weeklyHoursGoal: 10,
    });
  });

  it('preserva compatibilidade do backup C-08 com campos de gamificação em xpEvents', () => {
    const parsed = BackupEnvelopeSchema.safeParse({
      format: 'guara-backup',
      schemaVersion: 1,
      exportedAt: '2027-01-06T12:00:00.000Z',
      accountScope: 'local',
      checksumSha256: 'a'.repeat(64),
      data: {
        profile: null,
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [
          {
            id: 'xp-old',
            accountId: 'local',
            createdAt: '2027-01-06T12:00:00.000Z',
            updatedAt: '2027-01-06T12:00:00.000Z',
            deletedAt: null,
            revision: 1,
            idempotencyKey: 'xp:old',
            points: 20,
            reason: 'quick-log',
          },
          {
            id: 'xp-new',
            accountId: 'local',
            createdAt: '2027-01-06T12:00:00.000Z',
            updatedAt: '2027-01-06T12:00:00.000Z',
            deletedAt: null,
            revision: 1,
            idempotencyKey: 'xp:new',
            points: 35,
            reason: 'quick_log',
            source: 'quick_log',
            amount: 35,
            civilDate: '2027-01-06',
            referenceId: 'sess-1',
          },
        ],
      },
    });
    expect(parsed.success).toBe(true);
  });
});

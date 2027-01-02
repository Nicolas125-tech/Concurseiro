import { describe, expect, it } from 'vitest';
import {
  BackupEnvelopeSchema,
  ExamProfileSettingsSchema,
  MAX_BACKUP_BYTES,
  UserProfileLocalSchema,
  findSuspiciousSecretKeys,
  parseAndValidateBackupJson,
} from './index';

const VALID_TIMESTAMP = '2026-12-31T14:00:00.000Z';
const VALID_CHECKSUM = 'a'.repeat(64);

function buildValidEnvelope() {
  return {
    format: 'guara-backup',
    schemaVersion: 1,
    exportedAt: VALID_TIMESTAMP,
    accountScope: 'local',
    checksumSha256: VALID_CHECKSUM,
    data: {
      profile: {
        displayName: 'Ana Silva',
        timezone: 'America/Sao_Paulo',
        updatedAt: VALID_TIMESTAMP,
      },
      examProfiles: [
        {
          id: 'exam-1',
          accountId: 'local',
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
          revision: 1,
          name: 'Receita Federal',
          category: 'Fiscal',
          questionFormat: 'a-e',
          targetExam: 'Auditor-Fiscal da Receita Federal',
          level: 'superior',
          aiGuidelines: 'Focar em legislação tributária seca.',
          radarArea: 'Fiscal',
          radarKeywords: ['auditor', 'receita'],
          board: 'FGV',
          examDate: '2027-06-20',
          status: 'active',
        },
      ],
      sessionLogs: [
        {
          id: 'sess-1',
          accountId: 'local',
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
          revision: 1,
          startedAt: VALID_TIMESTAMP,
          idempotencyKey: 'quick-log:sess-1',
          totalQuestions: 30,
          correctQuestions: 24,
          subjectQuery: 'adm',
          board: 'cebraspe',
        },
      ],
      xpEvents: [
        {
          id: 'xp-1',
          accountId: 'local',
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
          revision: 1,
          idempotencyKey: 'xp:quick-log:sess-1',
          points: 240,
          reason: 'quick-log',
        },
      ],
    },
  };
}

describe('shared-schemas: profile-settings e backup', () => {
  it('valida UserProfileLocalSchema estrito e rejeita campos desconhecidos', () => {
    const ok = UserProfileLocalSchema.safeParse({
      displayName: 'Marcos',
      timezone: 'America/Manaus',
      updatedAt: VALID_TIMESTAMP,
    });
    expect(ok.success).toBe(true);

    const extra = UserProfileLocalSchema.safeParse({
      displayName: 'Marcos',
      timezone: 'America/Manaus',
      updatedAt: VALID_TIMESTAMP,
      apiKey: 'should-fail',
    });
    expect(extra.success).toBe(false);
  });

  it('valida ExamProfileSettingsSchema estrito com formatos suportados', () => {
    const ok = ExamProfileSettingsSchema.safeParse({
      name: 'Polícia Federal',
      category: 'Policial',
      questionFormat: 'cebraspe',
      targetExam: 'Agente de Polícia Federal',
      level: 'superior',
      aiGuidelines: 'Priorizar informática e contabilidade.',
      radarArea: 'Policial',
      radarKeywords: ['pf', 'agente'],
      board: 'Cebraspe',
      examDate: '2027-08-10',
    });
    expect(ok.success).toBe(true);

    const invalidFormat = ExamProfileSettingsSchema.safeParse({
      name: 'Polícia Federal',
      category: 'Policial',
      questionFormat: 'dissertativa',
      targetExam: 'Agente',
      level: 'superior',
      aiGuidelines: '',
      radarArea: 'Policial',
      radarKeywords: [],
    });
    expect(invalidFormat.success).toBe(false);
  });

  it('aceita envelope válido e rejeita campos extras no modo .strict()', () => {
    expect(BackupEnvelopeSchema.safeParse(buildValidEnvelope()).success).toBe(true);

    const withExtraTop = { ...buildValidEnvelope(), unknownField: true };
    expect(BackupEnvelopeSchema.safeParse(withExtraTop).success).toBe(false);

    const withExtraInData = buildValidEnvelope();
    const parsed = BackupEnvelopeSchema.safeParse({
      ...withExtraInData,
      data: { ...withExtraInData.data, injected: 123 },
    });
    expect(parsed.success).toBe(false);
  });

  it('detecta chaves suspeitas de segredo sem bloquear idempotencyKey', () => {
    expect(findSuspiciousSecretKeys({ idempotencyKey: 'abc', nested: { ok: 1 } })).toEqual([]);
    expect(
      findSuspiciousSecretKeys({
        apiKey: 'k',
        nested: [{ token: 't', recoveryCode: 'r', authorization: 'Bearer x' }],
      }),
    ).toEqual(expect.arrayContaining(['apiKey', 'nested[0].token', 'nested[0].recoveryCode', 'nested[0].authorization']));
  });

  it('aceita learningLessonCache/learningProgress válidos no backup e rejeita origin: real_exam', () => {
    const base = buildValidEnvelope();
    const validLesson = {
      id: 'll-1',
      accountId: 'local',
      createdAt: VALID_TIMESTAMP,
      updatedAt: VALID_TIMESTAMP,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-1',
      topicId: 'top-1',
      kind: 'core',
      title: 'LIMPE',
      estimatedMinutes: 4,
      cacheKey: 'core:subj-1:top-1:v1',
      cards: [{ id: 'c1', title: 'T', body: 'B' }],
      exercises: [
        {
          id: 'e1',
          origin: 'learning_fixation',
          format: 'true_false',
          prompt: 'Afirmação?',
          options: ['Certo', 'Errado'],
          correctAnswer: 'Certo',
          hint: 'Dica',
          explanationDetailed: 'Detalhado',
          explanationConcise: 'Conciso',
        },
      ],
    };
    const validProg = {
      id: 'lp-1',
      accountId: 'local',
      createdAt: VALID_TIMESTAMP,
      updatedAt: VALID_TIMESTAMP,
      deletedAt: null,
      revision: 1,
      topicId: 'top-1',
      subjectId: 'subj-1',
      masteryLevel: 'beginner',
      completedLessonsCount: 1,
      firstTryAccuracyPercent: 50,
      lastCompletedAt: VALID_TIMESTAMP,
    };

    expect(
      BackupEnvelopeSchema.safeParse({
        ...base,
        data: {
          ...base.data,
          learningLessonCache: [validLesson],
          learningProgress: [validProg],
        },
      }).success,
    ).toBe(true);

    expect(
      BackupEnvelopeSchema.safeParse({
        ...base,
        data: {
          ...base.data,
          learningLessonCache: [
            {
              ...validLesson,
              exercises: [{ ...validLesson.exercises[0], origin: 'real_exam' }],
            },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it('parseAndValidateBackupJson rejeita JSON corrompido, segredos e arquivo > 10 MB', () => {
    const broken = parseAndValidateBackupJson('{quebrado');
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.error).toMatch(/JSON/i);
    }

    const withSecret = { ...buildValidEnvelope(), data: { ...buildValidEnvelope().data, apiKey: 'sk-123' } };
    const secretResult = parseAndValidateBackupJson(JSON.stringify(withSecret));
    expect(secretResult.ok).toBe(false);
    if (!secretResult.ok) {
      expect(secretResult.error).toMatch(/sensível|segurança|chave/i);
    }

    const oversized = parseAndValidateBackupJson('a'.repeat(MAX_BACKUP_BYTES + 1));
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.error).toMatch(/10 MB/i);
    }

    const validResult = parseAndValidateBackupJson(JSON.stringify(buildValidEnvelope()));
    expect(validResult.ok).toBe(true);
  });

  it('aceita taxonomy_aliases opcional no backup C-08 mantendo compatibilidade com backups v13', () => {
    const base = buildValidEnvelope();
    expect(BackupEnvelopeSchema.safeParse(base).success).toBe(true);

    const withAliases = {
      ...base,
      data: {
        ...base.data,
        taxonomy_aliases: [
          {
            id: 'alias-cespe',
            accountId: 'local',
            createdAt: VALID_TIMESTAMP,
            updatedAt: VALID_TIMESTAMP,
            deletedAt: null,
            revision: 1,
            dimension: 'board',
            aliasKey: 'cespe-unb',
            canonicalKey: 'cebraspe',
            displayLabel: 'CEBRASPE',
          },
        ],
      },
    };
    expect(BackupEnvelopeSchema.safeParse(withAliases).success).toBe(true);
  });
});

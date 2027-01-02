import { describe, expect, it } from 'vitest';
import { exportBackupEnvelope } from './backup-export';
import { computeBackupImportPreview } from './backup-import-preview';

const NOW = '2026-12-31T14:30:00.000Z';

function makeExam(id: string, name: string) {
  return {
    id,
    accountId: 'local',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    revision: 1,
    name,
    category: 'Fiscal',
    questionFormat: 'a-e' as const,
    targetExam: name,
    level: 'superior' as const,
    aiGuidelines: '',
    radarArea: 'Fiscal',
    radarKeywords: ['fiscal'],
    status: 'active' as const,
  };
}

function makeSession(id: string, idemKey: string) {
  return {
    id,
    accountId: 'local',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    revision: 1,
    startedAt: NOW,
    idempotencyKey: idemKey,
    totalQuestions: 20,
    correctQuestions: 16,
    subjectQuery: 'adm',
  };
}

function makeXp(id: string, idemKey: string) {
  return {
    id,
    accountId: 'local',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    revision: 1,
    idempotencyKey: idemKey,
    points: 160,
    reason: 'quick-log',
  };
}

describe('backup-import-preview', () => {
  it('conta corretamente itens novos vs duplicados por id e idempotencyKey', async () => {
    const existingExam = makeExam('exam-1', 'Receita Federal');
    const existingSession = makeSession('sess-1', 'quick-log:sess-1');
    const existingXp = makeXp('xp-1', 'xp:quick-log:sess-1');

    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: {
        profile: {
          displayName: 'Ana',
          timezone: 'America/Sao_Paulo',
          updatedAt: NOW,
        },
        examProfiles: [existingExam, makeExam('exam-2', 'SEFAZ SP')],
        sessionLogs: [
          existingSession,
          makeSession('sess-2', 'quick-log:sess-2'),
          makeSession('sess-dup-key', 'quick-log:sess-1'),
        ],
        xpEvents: [existingXp, makeXp('xp-2', 'xp:quick-log:sess-2')],
      },
    });

    const preview = await computeBackupImportPreview(envelope, {
      profile: null,
      examProfiles: [existingExam],
      sessionLogs: [existingSession],
      xpEvents: [existingXp],
    });

    expect(preview.profile.action).toBe('create');
    expect(preview.examProfiles).toEqual({ newItems: 1, duplicateItems: 1, invalidItems: 0 });
    expect(preview.sessionLogs).toEqual({ newItems: 1, duplicateItems: 2, invalidItems: 0 });
    expect(preview.xpEvents).toEqual({ newItems: 1, duplicateItems: 1, invalidItems: 0 });
    expect(preview.totals).toEqual({ newItems: 3, duplicateItems: 4, invalidItems: 0 });
    expect(preview.newRecords.examProfiles.map((e) => e.id)).toEqual(['exam-2']);
    expect(preview.newRecords.sessionLogs.map((s) => s.id)).toEqual(['sess-2']);
    expect(preview.newRecords.xpEvents.map((x) => x.id)).toEqual(['xp-2']);
  });

  it('rejeita formato inválido', async () => {
    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: { profile: null, examProfiles: [], sessionLogs: [], xpEvents: [] },
    });

    await expect(
      computeBackupImportPreview(
        { ...envelope, format: 'outro-formato' } as unknown as typeof envelope,
        { profile: null, examProfiles: [], sessionLogs: [], xpEvents: [] },
      ),
    ).rejects.toThrow(/formato/i);
  });

  it('rejeita campos desconhecidos (.strict)', async () => {
    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: { profile: null, examProfiles: [], sessionLogs: [], xpEvents: [] },
    });

    await expect(
      computeBackupImportPreview(
        { ...envelope, campoExtra: 'x' } as unknown as typeof envelope,
        { profile: null, examProfiles: [], sessionLogs: [], xpEvents: [] },
      ),
    ).rejects.toThrow(/desconhecido|inválido/i);
  });

  it('rejeita checksum adulterado', async () => {
    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: {
        profile: { displayName: 'Ana', timezone: 'America/Sao_Paulo', updatedAt: NOW },
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [],
      },
    });

    await expect(
      computeBackupImportPreview(
        { ...envelope, checksumSha256: '0'.repeat(64) },
        { profile: null, examProfiles: [], sessionLogs: [], xpEvents: [] },
      ),
    ).rejects.toThrow(/integridade|checksum/i);
  });

  it('valida learningLessonCache e learningProgress no backup, deduplica por cacheKey/topicId e rejeita origin: real_exam', async () => {
    const validLesson = {
      id: 'll-1',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      topicId: 'top-limpe',
      kind: 'core' as const,
      title: 'LIMPE',
      estimatedMinutes: 4,
      cacheKey: 'core:subj-adm:top-limpe:v1',
      cards: [{ id: 'c1', title: 'Base', body: 'Resumo.' }],
      exercises: [
        {
          id: 'e1',
          origin: 'learning_fixation' as const,
          format: 'true_false' as const,
          prompt: 'Publicidade é regra.',
          options: ['Certo', 'Errado'],
          correctAnswer: 'Certo',
          hint: 'Transparência.',
          explanationDetailed: 'Detalhado',
          explanationConcise: 'Conciso',
        },
      ],
    };
    const badLesson = {
      ...validLesson,
      id: 'll-bad',
      cacheKey: 'core:subj-adm:top-limpe:bad',
      exercises: [
        {
          ...validLesson.exercises[0]!,
          origin: 'real_exam' as unknown as 'learning_fixation',
        },
      ],
    };
    const prog = {
      id: 'lp-1',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      topicId: 'top-limpe',
      subjectId: 'subj-adm',
      masteryLevel: 'practicing' as const,
      completedLessonsCount: 1,
      firstTryAccuracyPercent: 80,
      lastCompletedAt: NOW,
    };

    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: {
        profile: null,
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [],
        learningLessonCache: [validLesson, badLesson],
        learningProgress: [prog],
      },
    });

    const preview = await computeBackupImportPreview(envelope, {
      profile: null,
      examProfiles: [],
      sessionLogs: [],
      xpEvents: [],
      learningLessonCache: [{ ...validLesson, id: 'll-existing' }],
      learningProgress: [],
    });

    expect(preview.learningLessonCache).toEqual({
      newItems: 0,
      duplicateItems: 1,
      invalidItems: 1,
    });
    expect(preview.learningProgress).toEqual({
      newItems: 1,
      duplicateItems: 0,
      invalidItems: 0,
    });
    expect(preview.newRecords.learningLessonCache).toEqual([]);
    expect(preview.newRecords.learningProgress.map((p) => p.id)).toEqual(['lp-1']);
  });

  it('valida taxonomy_aliases opcional no backup C-08 e deduplica por dimension+aliasKey', async () => {
    const existingAlias = {
      id: 'alias-existing',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      dimension: 'board' as const,
      aliasKey: 'cespe-unb',
      canonicalKey: 'cebraspe',
      displayLabel: 'CEBRASPE',
    };
    const dupAlias = {
      ...existingAlias,
      id: 'alias-dup-key',
    };
    const freshAlias = {
      ...existingAlias,
      id: 'alias-fresh',
      dimension: 'agency' as const,
      aliasKey: 'tribunal-regional-federal-da-3a-regiao',
      canonicalKey: 'trf-3',
      displayLabel: 'TRF-3',
    };
    const invalidAlias = {
      ...existingAlias,
      id: 'alias-bad',
      dimension: 'invalid' as unknown as 'board',
    };

    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: {
        profile: null,
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [],
        taxonomy_aliases: [dupAlias, freshAlias, invalidAlias],
      },
    });

    const preview = await computeBackupImportPreview(envelope, {
      profile: null,
      examProfiles: [],
      sessionLogs: [],
      xpEvents: [],
      taxonomy_aliases: [existingAlias],
    });

    expect(preview.taxonomy_aliases).toEqual({
      newItems: 1,
      duplicateItems: 1,
      invalidItems: 1,
    });
    expect(preview.newRecords.taxonomy_aliases.map((item) => item.id)).toEqual(['alias-fresh']);
  });
});

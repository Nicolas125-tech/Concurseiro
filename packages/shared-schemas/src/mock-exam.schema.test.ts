import { describe, expect, it } from 'vitest';
import {
  GuaraBackupDataSchema,
  MockExamAnswerSchema,
  MockExamConfigSchema,
  MockExamRunSchema,
} from './index';

const NOW_ISO = '2027-01-01T12:00:00.000Z';

describe('mock-exam.schema', () => {
  it('valida config estrita de T-25 e rejeita campos desconhecidos ou valores inválidos', () => {
    const valid = MockExamConfigSchema.safeParse({
      examProfileId: 'exam-1',
      format: 'cebraspe',
      mode: 'real_exam',
      subjectIds: ['subj-1'],
      questionCount: 20,
      durationMinutes: 60,
    });
    expect(valid.success).toBe(true);

    const unknownField = MockExamConfigSchema.safeParse({
      examProfileId: 'exam-1',
      format: 'standard',
      mode: 'training',
      subjectIds: [],
      questionCount: 10,
      durationMinutes: 30,
      extra: true,
    });
    expect(unknownField.success).toBe(false);

    const zeroQuestions = MockExamConfigSchema.safeParse({
      examProfileId: 'exam-1',
      format: 'standard',
      mode: 'training',
      subjectIds: [],
      questionCount: 0,
      durationMinutes: 30,
    });
    expect(zeroQuestions.success).toBe(false);
  });

  it('valida resposta estrita de T-26 e run completa compatível com backup C-08', () => {
    const validAnswer = MockExamAnswerSchema.safeParse({
      questionId: 'q-1',
      selectedOption: null,
      isBlank: true,
      flaggedForReview: true,
      struckOptions: ['B'],
      answeredAt: NOW_ISO,
    });
    expect(validAnswer.success).toBe(true);

    const badAnswer = MockExamAnswerSchema.safeParse({
      questionId: 'q-1',
      selectedOption: 'A',
      isBlank: false,
      flaggedForReview: false,
      officialAnswer: 'A', // proibido no schema de resposta
    });
    expect(badAnswer.success).toBe(false);

    const validRun = {
      id: 'run-1',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 2,
      examProfileId: 'exam-1',
      format: 'cebraspe' as const,
      mode: 'real_exam' as const,
      status: 'completed' as const,
      questionIds: ['q-1', 'q-2'],
      answers: {
        'q-1': {
          questionId: 'q-1',
          selectedOption: 'C_TF',
          isBlank: false,
          flaggedForReview: false,
          answeredAt: NOW_ISO,
        },
      },
      durationMs: 1_800_000,
      startedAt: NOW_ISO,
      targetEndAtMs: Date.parse(NOW_ISO) + 1_800_000,
      finishedAt: NOW_ISO,
      score: {
        totalQuestions: 2,
        answeredCount: 1,
        correctCount: 1,
        wrongCount: 0,
        blankCount: 1,
        annulledCount: 0,
        netScore: 1,
        netPercent: 50,
        cutoffDiff: null,
        avgSecondsPerQuestion: 15,
      },
      idempotencyKey: 'mock-exam:run-1',
    };
    expect(MockExamRunSchema.safeParse(validRun).success).toBe(true);

    const backupCompat = GuaraBackupDataSchema.safeParse({
      profile: null,
      examProfiles: [],
      sessionLogs: [],
      xpEvents: [],
      mockExamRuns: [validRun],
    });
    expect(backupCompat.success).toBe(true);

    const badScore = MockExamRunSchema.safeParse({
      ...validRun,
      score: {
        ...validRun.score,
        netPercent: -10,
      },
    });
    expect(badScore.success).toBe(false);
  });
});

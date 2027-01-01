import { describe, expect, it } from 'vitest';
import {
  QuestionAttemptRecordSchema,
  QuestionReportInputSchema,
  QuestionReportReasonSchema,
  QuestionReportRecordSchema,
  QuestionsFilterSchema,
} from './question-session.schema';

const NOW = '2027-01-01T12:00:00.000Z';

describe('question-session.schema', () => {
  it('aceita filtros válidos e rejeita volume fora de 5/10/20/30 e campos extras', () => {
    const valid = QuestionsFilterSchema.safeParse({
      mode: 'weighted',
      subjectId: 'subj-1',
      topicId: 'topic-1',
      board: 'FGV',
      year: 2025,
      volume: 10,
      targetAccuracyPercent: 70,
    });
    expect(valid.success).toBe(true);

    const invalidVolume = QuestionsFilterSchema.safeParse({
      mode: 'weighted',
      volume: 15,
    });
    expect(invalidVolume.success).toBe(false);

    const extraKey = QuestionsFilterSchema.safeParse({
      mode: 'weighted',
      volume: 5,
      extra: true,
    });
    expect(extraKey.success).toBe(false);
  });

  it('valida estritamente os 4 motivos de reporte e limite de 500 chars', () => {
    for (const reason of [
      'wrong_answer_key',
      'confusing_or_no_passage',
      'off_topic_or_syllabus',
      'duplicate_question',
    ]) {
      expect(QuestionReportReasonSchema.safeParse(reason).success).toBe(true);
    }

    expect(QuestionReportReasonSchema.safeParse('other_reason').success).toBe(false);
    expect(
      QuestionReportInputSchema.safeParse({
        questionId: 'q-1',
        reason: 'wrong_answer_key',
        details: 'Gabarito oficial diverge da alternativa B.',
      }).success,
    ).toBe(true);

    expect(
      QuestionReportInputSchema.safeParse({
        questionId: 'q-1',
        reason: 'wrong_answer_key',
        details: 'a'.repeat(501),
      }).success,
    ).toBe(false);

    expect(
      QuestionReportInputSchema.safeParse({
        questionId: 'q-1',
        reason: 'duplicate_question',
        extraField: 123,
      }).success,
    ).toBe(false);
  });

  it('valida registros estritos de question_attempts e question_reports', () => {
    expect(
      QuestionAttemptRecordSchema.safeParse({
        id: 'att-1',
        accountId: 'local',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        revision: 1,
        sessionId: 'sess-1',
        examProfileId: 'exam-1',
        questionId: 'q-1',
        subjectId: 'subj-1',
        topicId: 'topic-1',
        selectedOption: 'A',
        isCorrect: null,
        struckOptions: ['B', 'C'],
        elapsedMs: 12500,
        idempotencyKey: 'sess-1:q-1',
      }).success,
    ).toBe(true);

    expect(
      QuestionReportRecordSchema.safeParse({
        id: 'rep-1',
        accountId: 'local',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        revision: 1,
        questionId: 'q-1',
        reason: 'off_topic_or_syllabus',
        details: 'Tema não consta no edital.',
        status: 'open',
      }).success,
    ).toBe(true);

    expect(
      QuestionReportRecordSchema.safeParse({
        id: 'rep-2',
        accountId: 'local',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        revision: 1,
        questionId: 'q-1',
        reason: 'motivo_invalido',
        status: 'open',
      }).success,
    ).toBe(false);
  });
});

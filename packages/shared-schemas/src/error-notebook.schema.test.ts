import { describe, expect, it } from 'vitest';
import {
  CreateErrorEntryInputSchema,
  ErrorEntrySchema,
  ErrorNotebookFilterSchema,
  validateErrorEntryRecord,
} from './error-notebook.schema';

describe('error-notebook.schema', () => {
  it('aceita os 5 motivos fixos e rejeita motivo desconhecido ou campos extras', () => {
    const reasons = [
      'theory_gap',
      'lack_of_attention',
      'interpretation',
      'exam_trap',
      'time_management',
    ] as const;

    for (const reason of reasons) {
      const ok = CreateErrorEntryInputSchema.safeParse({
        subjectId: 'subj-1',
        topicId: 'top-1',
        promptSummary: 'Questão sobre atos administrativos.',
        reason,
        note: 'Revisar exceção da lei.',
      });
      expect(ok.success).toBe(true);
    }

    const badReason = CreateErrorEntryInputSchema.safeParse({
      subjectId: 'subj-1',
      topicId: 'top-1',
      promptSummary: 'Questão sobre atos administrativos.',
      reason: 'distracao_aleatoria',
    });
    expect(badReason.success).toBe(false);

    const extraKey = CreateErrorEntryInputSchema.safeParse({
      subjectId: 'subj-1',
      topicId: 'top-1',
      promptSummary: 'Questão sobre atos administrativos.',
      reason: 'theory_gap',
      secretToken: 'should-fail',
    });
    expect(extraKey.success).toBe(false);
  });

  it('valida limites de tamanho, data civil UTC e formato estrito de ErrorEntry', () => {
    const validEntry = {
      id: 'err-1',
      accountId: 'local',
      createdAt: '2027-01-10T10:00:00.000Z',
      updatedAt: '2027-01-10T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'Anulação vs revogação de atos administrativos.',
      expectedAnswerSummary: 'Certo',
      reason: 'exam_trap',
      note: 'Atenção à palavra exclusivamente.',
      status: 'active',
      cadenceStep: 1,
      consecutiveHits: 1,
      nextReviewDate: '2027-01-13',
      idempotencyKey: 'manual:err-1',
    };
    expect(ErrorEntrySchema.safeParse(validEntry).success).toBe(true);
    expect(validateErrorEntryRecord(validEntry).ok).toBe(true);

    expect(
      ErrorEntrySchema.safeParse({ ...validEntry, nextReviewDate: '2027-02-30' }).success,
    ).toBe(false);
    expect(
      CreateErrorEntryInputSchema.safeParse({
        subjectId: 'subj-1',
        topicId: 'top-1',
        promptSummary: 'ab',
        reason: 'theory_gap',
      }).success,
    ).toBe(false);
    expect(
      CreateErrorEntryInputSchema.safeParse({
        subjectId: 'subj-1',
        topicId: 'top-1',
        promptSummary: 'x'.repeat(301),
        reason: 'theory_gap',
      }).success,
    ).toBe(false);
    expect(
      ErrorNotebookFilterSchema.safeParse({
        reason: 'all',
        status: 'due_today',
      }).success,
    ).toBe(true);
  });
});

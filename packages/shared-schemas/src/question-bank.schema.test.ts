import { describe, expect, it } from 'vitest';
import {
  ManualQuestionFormSchema,
  OfficialQuestionMetadataSchema,
  QuestionAssetSchema,
  QuestionBatchItemSchema,
  QuestionSchema,
  TaxonomyAliasSchema,
  parseAiQuestionsJson,
} from './question-bank.schema';

describe('question-bank.schema', () => {
  it('rejeita campos extras (.strict) e exige metadados oficiais válidos', () => {
    const valid = OfficialQuestionMetadataSchema.safeParse({
      title: 'TRF-3 Analista 2025',
      board: 'FGV',
      year: 2025,
      agency: 'TRF-3',
      role: 'Analista Judiciário',
      level: 'superior',
      format: 'multiple_choice_4',
    });
    expect(valid.success).toBe(true);

    const extraField = OfficialQuestionMetadataSchema.safeParse({
      title: 'TRF-3 Analista 2025',
      board: 'FGV',
      year: 2025,
      agency: 'TRF-3',
      role: 'Analista Judiciário',
      level: 'superior',
      format: 'multiple_choice_4',
      hacked: true,
    });
    expect(extraField.success).toBe(false);

    const badYear = OfficialQuestionMetadataSchema.safeParse({
      title: 'Prova Antiga',
      board: 'FGV',
      year: 1980,
      agency: 'TRF-3',
      role: 'Analista',
      level: 'superior',
      format: 'multiple_choice_4',
    });
    expect(badYear.success).toBe(false);
  });

  it('valida QuestionAsset estrito em image/webp com altText obrigatório <= 160 chars', () => {
    const ok = QuestionAssetSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
      accountId: 'local',
      createdAt: '2026-12-31T20:00:00.000Z',
      updatedAt: '2026-12-31T20:00:00.000Z',
      revision: 1,
      objectKey: `${'f'.repeat(64)}.webp`,
      mimeType: 'image/webp',
      byteSize: 2048,
      width: 800,
      height: 600,
      altText: 'Figura da questão 1',
    });
    expect(ok.success).toBe(true);

    const badMime = QuestionAssetSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
      accountId: 'local',
      createdAt: '2026-12-31T20:00:00.000Z',
      updatedAt: '2026-12-31T20:00:00.000Z',
      revision: 1,
      objectKey: `${'f'.repeat(64)}.png`,
      mimeType: 'image/png',
      byteSize: 2048,
      width: 800,
      height: 600,
      altText: 'Figura inválida',
    });
    expect(badMime.success).toBe(false);

    const longAlt = QuestionAssetSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
      accountId: 'local',
      createdAt: '2026-12-31T20:00:00.000Z',
      updatedAt: '2026-12-31T20:00:00.000Z',
      revision: 1,
      objectKey: `${'f'.repeat(64)}.webp`,
      mimeType: 'image/webp',
      byteSize: 2048,
      width: 800,
      height: 600,
      altText: 'a'.repeat(161),
    });
    expect(longAlt.success).toBe(false);
  });

  it('força origin real_exam e rejeita questão manual incompleta', () => {
    const fakeOrigin = QuestionSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
      accountId: 'local',
      createdAt: '2026-12-31T20:00:00.000Z',
      updatedAt: '2026-12-31T20:00:00.000Z',
      revision: 1,
      examPackageId: '22222222-2222-4222-8222-222222222222',
      statement: 'Enunciado válido',
      alternatives: [],
      answerStatus: 'annulled',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'PF',
      role: 'Agente',
      assetIds: [],
      contentHash: 'a'.repeat(64),
      origin: 'learning_fixation',
    });
    expect(fakeOrigin.success).toBe(false);

    const incompleteManual = ManualQuestionFormSchema.safeParse({
      board: '',
      year: 2025,
      agency: 'TRF-3',
      role: 'Técnico',
      level: 'medio',
      format: 'multiple_choice_4',
      statement: 'Enunciado curto',
      answerStatus: 'valid',
      officialAnswer: '',
      alternatives: [],
    });
    expect(incompleteManual.success).toBe(false);
  });

  it('valida JSON retornado pela IA em pdf_question_extract', () => {
    const parsed = parseAiQuestionsJson(
      '```json\n{"questions":[{"questionNumber":1,"statement":"Enunciado real","alternatives":[{"letter":"A","text":"Um"}],"officialAnswer":"A","answerStatus":"valid"}]}\n```',
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.questions).toHaveLength(1);
    }

    const invalid = parseAiQuestionsJson('não é json');
    expect(invalid.ok).toBe(false);
  });

  it('estende QuestionSchema com chaves *Key opcionais e valida TaxonomyAliasSchema e QuestionBatchItemSchema', () => {
    const withKeys = QuestionSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
      accountId: 'local',
      createdAt: '2026-12-31T20:00:00.000Z',
      updatedAt: '2026-12-31T20:00:00.000Z',
      revision: 1,
      examPackageId: '22222222-2222-4222-8222-222222222222',
      statement: 'Enunciado válido',
      alternatives: [],
      answerStatus: 'annulled',
      board: 'CEBRASPE',
      boardKey: 'cebraspe',
      year: 2025,
      agency: 'TRF-3',
      agencyKey: 'trf-3',
      role: 'Analista Judiciário',
      roleKey: 'analista-judiciario',
      subjectKey: 'direito-administrativo',
      topicKey: 'atos-administrativos',
      assetIds: [],
      contentHash: 'a'.repeat(64),
      origin: 'real_exam',
    });
    expect(withKeys.success).toBe(true);

    const aliasOk = TaxonomyAliasSchema.safeParse({
      id: 'alias-cespe-1',
      accountId: 'local',
      createdAt: '2027-01-02T12:00:00.000Z',
      updatedAt: '2027-01-02T12:00:00.000Z',
      revision: 1,
      dimension: 'board',
      aliasKey: 'cespe-unb',
      canonicalKey: 'cebraspe',
      displayLabel: 'CEBRASPE',
    });
    expect(aliasOk.success).toBe(true);

    const aliasBad = TaxonomyAliasSchema.safeParse({
      id: 'alias-bad',
      accountId: 'local',
      createdAt: '2027-01-02T12:00:00.000Z',
      updatedAt: '2027-01-02T12:00:00.000Z',
      revision: 1,
      dimension: 'unknown',
      aliasKey: 'x',
      canonicalKey: 'y',
      displayLabel: 'Z',
    });
    expect(aliasBad.success).toBe(false);

    expect(
      QuestionBatchItemSchema.safeParse({
        statement: 'Questão real importada em lote.',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        officialAnswer: 'A',
        origin: 'real_exam',
      }).success,
    ).toBe(true);

    expect(
      QuestionBatchItemSchema.safeParse({
        statement: 'Exercício de fixação proibido.',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        officialAnswer: 'A',
        origin: 'learning_fixation',
      }).success,
    ).toBe(false);

    expect(
      QuestionBatchItemSchema.safeParse({
        statement: '<script>alert(1)</script>',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        officialAnswer: 'A',
      }).success,
    ).toBe(false);
  });
});

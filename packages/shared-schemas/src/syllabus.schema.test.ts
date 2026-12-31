import { describe, expect, it } from 'vitest';
import {
  BackupEnvelopeSchema,
  SubjectFormSchema,
  SyllabusExamProfileFormSchema,
  TopicFormSchema,
  TopicNotesSchema,
} from './index';

describe('shared-schemas: syllabus', () => {
  it('valida SyllabusExamProfileFormSchema com trim, ISO real e cutoffScore 0..100', () => {
    const valid = SyllabusExamProfileFormSchema.safeParse({
      name: '  TRF 4ª Região  ',
      board: '  FCC  ',
      examDate: '2027-05-15',
      cutoffScore: 76.5,
      scoringMode: 'standard',
      level: 'superior',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.name).toBe('TRF 4ª Região');
      expect(valid.data.board).toBe('FCC');
    }

    expect(
      SyllabusExamProfileFormSchema.safeParse({
        name: '   ',
        scoringMode: 'standard',
        level: 'superior',
      }).success,
    ).toBe(false);

    expect(
      SyllabusExamProfileFormSchema.safeParse({
        name: 'A'.repeat(121),
        scoringMode: 'standard',
        level: 'superior',
      }).success,
    ).toBe(false);

    expect(
      SyllabusExamProfileFormSchema.safeParse({
        name: 'TRF',
        examDate: '2027-02-31',
        scoringMode: 'standard',
        level: 'superior',
      }).success,
    ).toBe(false);

    expect(
      SyllabusExamProfileFormSchema.safeParse({
        name: 'TRF',
        cutoffScore: -1,
        scoringMode: 'standard',
        level: 'superior',
      }).success,
    ).toBe(false);

    expect(
      SyllabusExamProfileFormSchema.safeParse({
        name: 'TRF',
        cutoffScore: 101,
        scoringMode: 'standard',
        level: 'superior',
      }).success,
    ).toBe(false);

    expect(
      SyllabusExamProfileFormSchema.safeParse({
        name: 'TRF',
        scoringMode: 'standard',
        level: 'superior',
        extraField: true,
      }).success,
    ).toBe(false);
  });

  it('valida SubjectFormSchema, TopicFormSchema e TopicNotesSchema estritos', () => {
    expect(SubjectFormSchema.safeParse({ name: '  Direito Administrativo ', weight: 'high' }).success).toBe(true);
    expect(SubjectFormSchema.safeParse({ name: '', weight: 'high' }).success).toBe(false);
    expect(SubjectFormSchema.safeParse({ name: 'X'.repeat(121), weight: 'medium' }).success).toBe(false);

    expect(
      TopicFormSchema.safeParse({
        subjectName: 'Direito Administrativo',
        name: 'Atos Administrativos',
        weight: 'high',
      }).success,
    ).toBe(true);
    expect(
      TopicFormSchema.safeParse({
        subjectName: '',
        name: 'Atos Administrativos',
        weight: 'low',
      }).success,
    ).toBe(false);

    expect(TopicNotesSchema.safeParse({ notes: 'Resumo limpo.' }).success).toBe(true);
    expect(TopicNotesSchema.safeParse({ notes: 'A'.repeat(5001) }).success).toBe(false);
  });

  it('preserva compatibilidade de BackupEnvelopeSchema com cutoffScore e scoringMode opcionais', () => {
    const now = '2026-12-31T14:00:00.000Z';
    const withNewFields = {
      format: 'guara-backup',
      schemaVersion: 1,
      exportedAt: now,
      accountScope: 'local',
      checksumSha256: 'a'.repeat(64),
      data: {
        profile: null,
        examProfiles: [
          {
            id: 'exam-1',
            accountId: 'local',
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            revision: 1,
            name: 'TRF',
            category: 'Tribunais',
            questionFormat: 'cebraspe',
            scoringMode: 'cebraspe',
            cutoffScore: 72,
            targetExam: 'Analista Judiciário',
            level: 'superior',
            aiGuidelines: '',
            radarArea: 'Tribunais',
            radarKeywords: ['trf'],
            board: 'Cebraspe',
            examDate: '2027-07-01',
            status: 'active',
          },
        ],
        sessionLogs: [],
        xpEvents: [],
      },
    };
    expect(BackupEnvelopeSchema.safeParse(withNewFields).success).toBe(true);
  });
});

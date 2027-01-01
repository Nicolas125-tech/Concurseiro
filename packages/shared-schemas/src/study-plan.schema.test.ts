import { describe, expect, it } from 'vitest';
import {
  StudyBlockManualFormSchema,
  PlanImportCommitSchema,
  parseAiPlanGenerateJson,
  BackupEnvelopeSchema,
} from './index';

describe('shared-schemas: study-plan', () => {
  it('valida bloco manual estrito com minutos entre 15..240 e sem campos extras', () => {
    const ok = StudyBlockManualFormSchema.safeParse({
      subjectId: 'subj-1',
      topicId: 'top-1',
      title: 'Direito Administrativo: Atos',
      plannedDate: '2026-12-31',
      plannedMinutes: 60,
      weight: 'high',
      notes: 'Focar em anulação e revogação.',
    });
    expect(ok.success).toBe(true);

    expect(
      StudyBlockManualFormSchema.safeParse({
        subjectId: 'subj-1',
        title: '',
        plannedDate: '2026-12-31',
        plannedMinutes: 60,
        weight: 'high',
      }).success,
    ).toBe(false);

    expect(
      StudyBlockManualFormSchema.safeParse({
        subjectId: 'subj-1',
        title: 'Bloco curto',
        plannedDate: '2026-12-31',
        plannedMinutes: 10,
        weight: 'medium',
      }).success,
    ).toBe(false);

    expect(
      StudyBlockManualFormSchema.safeParse({
        subjectId: 'subj-1',
        title: 'Bloco longo',
        plannedDate: '2026-12-31',
        plannedMinutes: 250,
        weight: 'low',
      }).success,
    ).toBe(false);

    expect(
      StudyBlockManualFormSchema.safeParse({
        subjectId: 'subj-1',
        title: 'Extra',
        plannedDate: '2026-12-31',
        plannedMinutes: 45,
        weight: 'medium',
        extraField: true,
      }).success,
    ).toBe(false);
  });

  it('rejeita fórmula CSV suspeita e mais de 200 linhas em PlanImportCommitSchema', () => {
    expect(
      PlanImportCommitSchema.safeParse({
        rows: [
          {
            plannedDate: '2026-12-31',
            subjectId: 'subj-1',
            title: '=cmd|calc',
            plannedMinutes: 60,
            weight: 'high',
          },
        ],
      }).success,
    ).toBe(false);

    const tooMany = Array.from({ length: 201 }, (_, i) => ({
      plannedDate: '2026-12-31',
      subjectId: 'subj-1',
      title: `Bloco ${i + 1}`,
      plannedMinutes: 30,
      weight: 'medium' as const,
    }));
    expect(PlanImportCommitSchema.safeParse({ rows: tooMany }).success).toBe(false);
  });

  it('valida saída opcional de IA (plan_generate) estrita', () => {
    const valid = parseAiPlanGenerateJson(
      '```json\n{"orderedBlockIds":["b2","b1"],"summary":"Alternância equilibrada."}\n```',
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.orderedBlockIds).toEqual(['b2', 'b1']);
    }

    expect(parseAiPlanGenerateJson('invalido').ok).toBe(false);
    expect(parseAiPlanGenerateJson('{"orderedBlockIds":["b1"],"hack":true}').ok).toBe(false);
  });

  it('mantém compatibilidade de backup C-08 incluindo studyBlocks opcional', () => {
    const now = '2026-12-31T14:00:00.000Z';
    const ok = BackupEnvelopeSchema.safeParse({
      format: 'guara-backup',
      schemaVersion: 1,
      exportedAt: now,
      accountScope: 'local',
      checksumSha256: 'a'.repeat(64),
      data: {
        profile: null,
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [],
        studyBlocks: [
          {
            id: 'blk-1',
            accountId: 'local',
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            revision: 1,
            examProfileId: 'exam-1',
            subjectId: 'subj-1',
            title: 'Direito Constitucional: Controle',
            plannedDate: '2026-12-31',
            plannedMinutes: 60,
            weight: 'high',
            status: 'pending',
            source: 'manual',
            orderIndex: 0,
          },
        ],
      },
    });
    expect(ok.success).toBe(true);
  });
});

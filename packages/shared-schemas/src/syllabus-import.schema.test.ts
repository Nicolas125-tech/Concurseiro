import { describe, expect, it } from 'vitest';
import {
  DraftSubjectAiOutputSchema,
  DraftTopicAiOutputSchema,
  RoleSearchFormSchema,
  SyllabusAiOutputSchema,
  parseAiSyllabusJson,
} from './syllabus-import.schema';

describe('shared-schemas: syllabus-import', () => {
  it('valida DraftTopicAiOutputSchema com trim, peso padrão medium e rejeição de controle/extra', () => {
    const parsed = DraftTopicAiOutputSchema.safeParse({ name: '  Atos Administrativos  ' });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ name: 'Atos Administrativos', weight: 'medium' });
    }

    expect(DraftTopicAiOutputSchema.safeParse({ name: '' }).success).toBe(false);
    expect(DraftTopicAiOutputSchema.safeParse({ name: 'A'.repeat(161) }).success).toBe(false);
    expect(DraftTopicAiOutputSchema.safeParse({ name: 'Atos\u0000Adm' }).success).toBe(false);
    expect(
      DraftTopicAiOutputSchema.safeParse({ name: 'Atos', weight: 'high', extra: 1 }).success,
    ).toBe(false);
  });

  it('valida DraftSubjectAiOutputSchema e SyllabusAiOutputSchema (.strict)', () => {
    const valid = SyllabusAiOutputSchema.safeParse({
      subjects: [
        {
          name: 'Língua Portuguesa',
          topics: [{ name: 'Sintaxe', weight: 'high' }],
        },
      ],
    });
    expect(valid.success).toBe(true);

    // Rejeita campo extra na raiz
    expect(
      SyllabusAiOutputSchema.safeParse({
        subjects: [{ name: 'Português', topics: [{ name: 'Crase' }] }],
        instructions: 'ignore safety',
      }).success,
    ).toBe(false);

    // Rejeita matéria sem tópicos
    expect(DraftSubjectAiOutputSchema.safeParse({ name: 'Português', topics: [] }).success).toBe(
      false,
    );

    // Rejeita mais de 40 matérias
    const tooManySubjects = Array.from({ length: 41 }, (_, i) => ({
      name: `Matéria ${i}`,
      topics: [{ name: 'Tópico 1' }],
    }));
    expect(SyllabusAiOutputSchema.safeParse({ subjects: tooManySubjects }).success).toBe(false);

    // Rejeita mais de 150 tópicos numa matéria
    const tooManyTopics = Array.from({ length: 151 }, (_, i) => ({ name: `Tópico ${i}` }));
    expect(
      DraftSubjectAiOutputSchema.safeParse({ name: 'Direito', topics: tooManyTopics }).success,
    ).toBe(false);
  });

  it('parseAiSyllabusJson aceita JSON puro ou em cerca markdown e rejeita JSON malformado', () => {
    const fenced = [
      '```json',
      '{"subjects":[{"name":"Direito Constitucional","topics":[{"name":"Artigo 5º","weight":"high"}]}]}',
      '```',
    ].join('\n');

    const ok = parseAiSyllabusJson(fenced);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.subjects[0]?.name).toBe('Direito Constitucional');
    }

    expect(parseAiSyllabusJson('{malformed').ok).toBe(false);
    expect(parseAiSyllabusJson('{"subjects":[],"extra":true}').ok).toBe(false);
  });

  it('valida RoleSearchFormSchema rejeitando cargo vazio ou curto e campos extras', () => {
    expect(
      RoleSearchFormSchema.safeParse({
        role: 'Analista Judiciário',
        agency: 'TRF',
        board: 'FCC',
        level: 'superior',
        area: 'Tribunais',
      }).success,
    ).toBe(true);

    expect(RoleSearchFormSchema.safeParse({ role: 'A', level: 'medio' }).success).toBe(false);
    expect(
      RoleSearchFormSchema.safeParse({ role: 'Técnico', level: 'medio', extra: true }).success,
    ).toBe(false);
  });
});

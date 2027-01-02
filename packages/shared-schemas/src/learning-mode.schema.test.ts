import { describe, expect, it } from 'vitest';
import {
  MicroLessonPayloadSchema,
  MicroLessonSchema,
  TopicMasteryStateSchema,
  validateMicroLessonRecord,
  validateTopicMasteryState,
} from './learning-mode.schema';

const NOW = '2027-01-06T12:00:00.000Z';

function makeValidLesson() {
  return {
    id: 'lesson-1',
    accountId: 'local',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    topicId: 'top-limpe',
    kind: 'core' as const,
    title: 'Princípios LIMPE',
    estimatedMinutes: 4,
    cacheKey: 'core:subj-adm:top-limpe:v1',
    cards: [{ id: 'c1', title: 'Legalidade', body: 'A Administração só age segundo a lei.' }],
    exercises: [
      {
        id: 'e1',
        origin: 'learning_fixation' as const,
        format: 'mcq_commented' as const,
        prompt: 'Qual princípio veda favorecimento?',
        options: ['Impessoalidade', 'Sigilo'],
        correctAnswer: 'Impessoalidade',
        hint: 'Tratamento isonômico.',
        explanationDetailed: 'Detalhado',
        explanationConcise: 'Conciso',
      },
      {
        id: 'e2',
        origin: 'learning_fixation' as const,
        format: 'fill_blank_chips' as const,
        prompt: 'A ___ é regra.',
        chips: ['publicidade', 'sigilo'],
        correctAnswer: 'publicidade',
        hint: 'Transparência.',
        explanationDetailed: 'Detalhado',
        explanationConcise: 'Conciso',
      },
    ],
  };
}

describe('learning-mode schemas (NIC-71, SEC-03, AC-72)', () => {
  it('aceita micro-lição válida e preserva texto HTML para escape seguro em JSX', () => {
    const valid = makeValidLesson();
    const res = validateMicroLessonRecord(valid);
    expect(res.ok).toBe(true);

    const xssPayload = {
      title: 'Teste <script>window.__xss=1</script>',
      estimatedMinutes: 3,
      cards: [{ id: 'c1', title: 'Card', body: '<img src=x onerror="window.__xss=2">' }],
      exercises: [
        {
          id: 'e1',
          origin: 'learning_fixation',
          format: 'true_false',
          prompt: 'Texto <script>alert(1)</script>',
          options: ['Certo', 'Errado'],
          correctAnswer: 'Certo',
          hint: 'Dica',
          explanationDetailed: 'Explicação detalhada',
          explanationConcise: 'Resumo',
        },
      ],
    };
    const parsed = MicroLessonPayloadSchema.safeParse(xssPayload);
    expect(parsed.success).toBe(true);
  });

  it('rejeita origin: real_exam, campos extras (.strict) e duração fora de 3..5 min', () => {
    const withRealExam = makeValidLesson();
    const bad = {
      ...withRealExam,
      exercises: [{ ...withRealExam.exercises[0], origin: 'real_exam' }],
    };
    expect(MicroLessonSchema.safeParse(bad).success).toBe(false);
    expect(validateMicroLessonRecord(bad).ok).toBe(false);

    expect(
      MicroLessonSchema.safeParse({ ...makeValidLesson(), extraField: 'nope' }).success,
    ).toBe(false);
    expect(
      MicroLessonSchema.safeParse({ ...makeValidLesson(), estimatedMinutes: 10 }).success,
    ).toBe(false);
    expect(
      MicroLessonSchema.safeParse({ ...makeValidLesson(), estimatedMinutes: 2 }).success,
    ).toBe(false);
  });

  it('valida TopicMasteryState estrito e rejeita NaN ou precisão acima de 100', () => {
    const valid = {
      id: 'prog-1',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      topicId: 'top-limpe',
      subjectId: 'subj-adm',
      masteryLevel: 'practicing' as const,
      completedLessonsCount: 2,
      firstTryAccuracyPercent: 75,
      lastCompletedAt: NOW,
    };
    expect(validateTopicMasteryState(valid).ok).toBe(true);
    expect(
      TopicMasteryStateSchema.safeParse({ ...valid, firstTryAccuracyPercent: Number.NaN }).success,
    ).toBe(false);
    expect(
      TopicMasteryStateSchema.safeParse({ ...valid, firstTryAccuracyPercent: 120 }).success,
    ).toBe(false);
    expect(TopicMasteryStateSchema.safeParse({ ...valid, hack: true }).success).toBe(false);
  });
});

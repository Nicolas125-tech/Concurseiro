import { z } from 'zod';
import {
  LEARNING_EXERCISE_FORMATS,
  LEARNING_FIXATION_ORIGIN,
  LEARNING_LESSON_KINDS,
  MASTERY_LEVELS,
  MAX_LESSON_MINUTES,
  MIN_LESSON_MINUTES,
  type MicroLesson,
  type TopicMasteryState,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const LOCAL_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

export const LearningExerciseFormatSchema = z.enum(LEARNING_EXERCISE_FORMATS);
export const MasteryLevelSchema = z.enum(MASTERY_LEVELS);
export const LearningLessonKindSchema = z.enum(LEARNING_LESSON_KINDS);

export const MicroCardSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    title: z.string().trim().min(1).max(140),
    body: z.string().trim().min(1).max(2000),
  })
  .strict();

export const MiniExerciseSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    origin: z.literal(LEARNING_FIXATION_ORIGIN),
    format: LearningExerciseFormatSchema,
    prompt: z.string().trim().min(1).max(1000),
    options: z.array(z.string().trim().min(1).max(300)).max(6).optional(),
    chips: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
    correctAnswer: z.string().trim().min(1).max(300),
    hint: z.string().trim().min(1).max(500),
    explanationDetailed: z.string().trim().min(1).max(1500),
    explanationConcise: z.string().trim().min(1).max(600),
  })
  .strict()
  .superRefine((exercise, ctx) => {
    if (exercise.format === 'mcq_commented') {
      if (!exercise.options || exercise.options.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['options'],
          message: 'Exercício de múltipla escolha exige pelo menos 2 alternativas.',
        });
      }
    }
    if (exercise.format === 'fill_blank_chips') {
      if (!exercise.chips || exercise.chips.length < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['chips'],
          message: 'Exercício de lacuna exige pelo menos 1 chip.',
        });
      }
    }
    if (exercise.format === 'true_false') {
      const normalized = exercise.correctAnswer.trim().toLowerCase();
      if (
        normalized !== 'certo' &&
        normalized !== 'errado' &&
        normalized !== 'true' &&
        normalized !== 'false'
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['correctAnswer'],
          message: 'Resposta de Certo/Errado deve ser Certo ou Errado.',
        });
      }
    }
  });

export const MicroLessonPayloadSchema = z
  .object({
    title: z.string().trim().min(1).max(180),
    estimatedMinutes: z
      .number()
      .finite()
      .int()
      .min(MIN_LESSON_MINUTES)
      .max(MAX_LESSON_MINUTES),
    cards: z.array(MicroCardSchema).min(1).max(6),
    exercises: z.array(MiniExerciseSchema).min(1).max(8),
  })
  .strict();

export const MicroLessonSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().trim().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    subjectId: LOCAL_ENTITY_ID_SCHEMA,
    topicId: LOCAL_ENTITY_ID_SCHEMA,
    kind: LearningLessonKindSchema,
    title: z.string().trim().min(1).max(180),
    estimatedMinutes: z
      .number()
      .finite()
      .int()
      .min(MIN_LESSON_MINUTES)
      .max(MAX_LESSON_MINUTES),
    cacheKey: z.string().trim().min(1).max(200),
    cards: z.array(MicroCardSchema).min(1).max(6),
    exercises: z.array(MiniExerciseSchema).min(1).max(8),
  })
  .strict();

export const TopicMasteryStateSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().trim().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    topicId: LOCAL_ENTITY_ID_SCHEMA,
    subjectId: LOCAL_ENTITY_ID_SCHEMA,
    masteryLevel: MasteryLevelSchema,
    completedLessonsCount: z.number().finite().int().nonnegative().max(1_000_000),
    firstTryAccuracyPercent: z.number().finite().min(0).max(100),
    lastCompletedAt: isoTimestampSchema.optional(),
  })
  .strict();

export function validateMicroLessonRecord(
  raw: unknown,
):
  | { readonly ok: true; readonly data: MicroLesson }
  | { readonly ok: false; readonly error: string } {
  const parsed = MicroLessonSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Micro-lição inválida ou corrompida.',
    };
  }
  const d = parsed.data;
  return {
    ok: true,
    data: {
      id: d.id,
      accountId: d.accountId,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
      revision: d.revision,
      subjectId: d.subjectId,
      topicId: d.topicId,
      kind: d.kind,
      title: d.title,
      estimatedMinutes: d.estimatedMinutes,
      cacheKey: d.cacheKey,
      cards: d.cards,
      exercises: d.exercises.map((ex) => ({
        id: ex.id,
        origin: ex.origin,
        format: ex.format,
        prompt: ex.prompt,
        ...(ex.options !== undefined ? { options: ex.options } : {}),
        ...(ex.chips !== undefined ? { chips: ex.chips } : {}),
        correctAnswer: ex.correctAnswer,
        hint: ex.hint,
        explanationDetailed: ex.explanationDetailed,
        explanationConcise: ex.explanationConcise,
      })),
    },
  };
}

export function validateTopicMasteryState(
  raw: unknown,
):
  | { readonly ok: true; readonly data: TopicMasteryState }
  | { readonly ok: false; readonly error: string } {
  const parsed = TopicMasteryStateSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Progresso de domínio inválido.',
    };
  }
  const d = parsed.data;
  return {
    ok: true,
    data: {
      id: d.id,
      accountId: d.accountId,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
      revision: d.revision,
      topicId: d.topicId,
      subjectId: d.subjectId,
      masteryLevel: d.masteryLevel,
      completedLessonsCount: d.completedLessonsCount,
      firstTryAccuracyPercent: d.firstTryAccuracyPercent,
      ...(d.lastCompletedAt !== undefined ? { lastCompletedAt: d.lastCompletedAt } : {}),
    },
  };
}

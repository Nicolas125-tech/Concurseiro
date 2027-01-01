import { z } from 'zod';
import {
  MOCK_EXAM_FORMATS,
  MOCK_EXAM_MAX_DURATION_MINUTES,
  MOCK_EXAM_MAX_QUESTIONS,
  MOCK_EXAM_MIN_DURATION_MINUTES,
  MOCK_EXAM_MIN_QUESTIONS,
  MOCK_EXAM_MODES,
  MOCK_EXAM_STATUSES,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const LOCAL_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

export const MockExamFormatSchema = z.enum(MOCK_EXAM_FORMATS);
export const MockExamModeSchema = z.enum(MOCK_EXAM_MODES);
export const MockExamStatusSchema = z.enum(MOCK_EXAM_STATUSES);

export const MockExamConfigSchema = z
  .object({
    examProfileId: LOCAL_ENTITY_ID_SCHEMA,
    format: MockExamFormatSchema,
    mode: MockExamModeSchema,
    subjectIds: z.array(LOCAL_ENTITY_ID_SCHEMA).max(100),
    questionCount: z
      .number()
      .int()
      .min(MOCK_EXAM_MIN_QUESTIONS)
      .max(MOCK_EXAM_MAX_QUESTIONS),
    durationMinutes: z
      .number()
      .int()
      .min(MOCK_EXAM_MIN_DURATION_MINUTES)
      .max(MOCK_EXAM_MAX_DURATION_MINUTES),
  })
  .strict();

export type MockExamConfigDto = z.infer<typeof MockExamConfigSchema>;

export const MockExamAnswerSchema = z
  .object({
    questionId: LOCAL_ENTITY_ID_SCHEMA,
    selectedOption: z.string().trim().min(1).max(20).nullable(),
    isBlank: z.boolean(),
    flaggedForReview: z.boolean(),
    struckOptions: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
    answeredAt: isoTimestampSchema.optional(),
  })
  .strict();

export type MockExamAnswerDto = z.infer<typeof MockExamAnswerSchema>;

export const MockExamScoreSchema = z
  .object({
    totalQuestions: z.number().int().nonnegative().max(1000),
    answeredCount: z.number().int().nonnegative().max(1000),
    correctCount: z.number().int().nonnegative().max(1000),
    wrongCount: z.number().int().nonnegative().max(1000),
    blankCount: z.number().int().nonnegative().max(1000),
    annulledCount: z.number().int().nonnegative().max(1000),
    netScore: z.number().finite(),
    netPercent: z.number().finite().min(0).max(100),
    cutoffDiff: z.number().finite().nullable(),
    avgSecondsPerQuestion: z.number().finite().min(0),
  })
  .strict();

export type MockExamScoreDto = z.infer<typeof MockExamScoreSchema>;

export const MockExamRunSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    examProfileId: LOCAL_ENTITY_ID_SCHEMA,
    format: MockExamFormatSchema,
    mode: MockExamModeSchema,
    status: MockExamStatusSchema,
    questionIds: z.array(LOCAL_ENTITY_ID_SCHEMA).max(MOCK_EXAM_MAX_QUESTIONS),
    answers: z.record(LOCAL_ENTITY_ID_SCHEMA, MockExamAnswerSchema),
    durationMs: z.number().int().positive().max(86_400_000),
    startedAt: isoTimestampSchema,
    targetEndAtMs: z.number().finite().nonnegative(),
    pausedRemainingMs: z.number().finite().nonnegative().nullable().optional(),
    finishedAt: isoTimestampSchema.optional(),
    score: MockExamScoreSchema.optional(),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();

export type MockExamRunDto = z.infer<typeof MockExamRunSchema>;

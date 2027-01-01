import { z } from 'zod';
import {
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  QUESTION_REPORT_MAX_DETAILS_LENGTH,
  QUESTION_REPORT_REASONS,
  QUESTION_REPORT_STATUSES,
  QUESTION_SESSION_MODES,
  QUESTION_SESSION_VOLUMES,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const LOCAL_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

function hasUnsafeControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    ) {
      return true;
    }
  }
  return false;
}

export const CountdownTimerStatusSchema = z.enum(['running', 'paused', 'finished']);

export const CountdownTimerStateSchema = z
  .object({
    durationMs: z.number().int().nonnegative().max(86_400_000),
    remainingMs: z.number().int().nonnegative().max(86_400_000),
    targetEndAtMs: z.number().finite().nonnegative().nullable(),
    status: CountdownTimerStatusSchema,
  })
  .strict();

export type CountdownTimerStateDto = z.infer<typeof CountdownTimerStateSchema>;

export const FinalSprintManualSettingSchema = z.enum(['true', 'false']);

export const QuestionSessionModeSchema = z.enum(QUESTION_SESSION_MODES);

export const QuestionSessionVolumeSchema = z.union([
  z.literal(QUESTION_SESSION_VOLUMES[0]),
  z.literal(QUESTION_SESSION_VOLUMES[1]),
  z.literal(QUESTION_SESSION_VOLUMES[2]),
  z.literal(QUESTION_SESSION_VOLUMES[3]),
]);

export const QuestionsFilterSchema = z
  .object({
    mode: QuestionSessionModeSchema,
    subjectId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    topicId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    board: z.string().trim().max(120).optional(),
    year: z.number().int().min(QUESTION_MIN_YEAR).max(QUESTION_MAX_YEAR).optional(),
    volume: QuestionSessionVolumeSchema,
    targetAccuracyPercent: z.number().int().min(0).max(100).optional(),
  })
  .strict();

export type QuestionsFilterDto = z.infer<typeof QuestionsFilterSchema>;

export const QuestionReportReasonSchema = z.enum(QUESTION_REPORT_REASONS);
export const QuestionReportStatusSchema = z.enum(QUESTION_REPORT_STATUSES);

export const QuestionReportInputSchema = z
  .object({
    questionId: LOCAL_ENTITY_ID_SCHEMA,
    reason: QuestionReportReasonSchema,
    details: z
      .string()
      .trim()
      .max(
        QUESTION_REPORT_MAX_DETAILS_LENGTH,
        `A observação deve ter no máximo ${QUESTION_REPORT_MAX_DETAILS_LENGTH} caracteres.`,
      )
      .refine((value) => !hasUnsafeControlChars(value), {
        message: 'Remova caracteres inválidos da observação.',
      })
      .optional(),
  })
  .strict();

export type QuestionReportInputDto = z.infer<typeof QuestionReportInputSchema>;

export const QuestionAttemptRecordSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    sessionId: LOCAL_ENTITY_ID_SCHEMA,
    examProfileId: LOCAL_ENTITY_ID_SCHEMA,
    questionId: LOCAL_ENTITY_ID_SCHEMA,
    subjectId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    topicId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    selectedOption: z.string().trim().min(1).max(20).optional(),
    isCorrect: z.boolean().nullable(),
    struckOptions: z.array(z.string().trim().min(1).max(20)).max(10),
    elapsedMs: z.number().int().nonnegative().max(86_400_000),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();

export type QuestionAttemptRecordDto = z.infer<typeof QuestionAttemptRecordSchema>;

export const QuestionReportRecordSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    questionId: LOCAL_ENTITY_ID_SCHEMA,
    reason: QuestionReportReasonSchema,
    details: z.string().trim().max(QUESTION_REPORT_MAX_DETAILS_LENGTH).optional(),
    status: QuestionReportStatusSchema,
  })
  .strict();

export type QuestionReportRecordDto = z.infer<typeof QuestionReportRecordSchema>;

import { z } from 'zod';
import {
  ERROR_ENTRY_STATUSES,
  ERROR_EXPECTED_ANSWER_MAX_LENGTH,
  ERROR_IDEMPOTENCY_KEY_MAX_LENGTH,
  ERROR_NOTE_MAX_LENGTH,
  ERROR_PROMPT_SUMMARY_MAX_LENGTH,
  ERROR_PROMPT_SUMMARY_MIN_LENGTH,
  ERROR_REASONS,
  isValidCivilDate,
  type ErrorEntry,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

const CIVIL_DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.')
  .refine((val) => isValidCivilDate(val), 'Data civil inválida.');

export const ErrorReasonSchema = z.enum(ERROR_REASONS, {
  message: 'Selecione um dos 5 motivos de erro obrigatórios.',
});

export const ErrorEntryStatusSchema = z.enum(ERROR_ENTRY_STATUSES);

export const ErrorCadenceStepSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
]);

export const ErrorEntrySchema = z
  .object({
    id: ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    examProfileId: ENTITY_ID_SCHEMA.optional(),
    questionId: ENTITY_ID_SCHEMA.optional(),
    subjectId: ENTITY_ID_SCHEMA,
    topicId: ENTITY_ID_SCHEMA,
    promptSummary: z
      .string()
      .trim()
      .min(
        ERROR_PROMPT_SUMMARY_MIN_LENGTH,
        `O resumo deve ter pelo menos ${ERROR_PROMPT_SUMMARY_MIN_LENGTH} caracteres.`,
      )
      .max(
        ERROR_PROMPT_SUMMARY_MAX_LENGTH,
        `O resumo deve ter no máximo ${ERROR_PROMPT_SUMMARY_MAX_LENGTH} caracteres.`,
      ),
    expectedAnswerSummary: z
      .string()
      .trim()
      .max(
        ERROR_EXPECTED_ANSWER_MAX_LENGTH,
        `A resposta esperada deve ter no máximo ${ERROR_EXPECTED_ANSWER_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    reason: ErrorReasonSchema,
    note: z
      .string()
      .trim()
      .max(
        ERROR_NOTE_MAX_LENGTH,
        `A anotação deve ter no máximo ${ERROR_NOTE_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    status: ErrorEntryStatusSchema,
    cadenceStep: ErrorCadenceStepSchema,
    consecutiveHits: z.number().int().nonnegative().max(1000),
    nextReviewDate: CIVIL_DATE_SCHEMA,
    lastReviewedAt: isoTimestampSchema.optional(),
    convertedFlashcardId: ENTITY_ID_SCHEMA.optional(),
    idempotencyKey: z.string().min(1).max(ERROR_IDEMPOTENCY_KEY_MAX_LENGTH),
  })
  .strict();

export const CreateErrorEntryInputSchema = z
  .object({
    examProfileId: ENTITY_ID_SCHEMA.optional(),
    questionId: ENTITY_ID_SCHEMA.optional(),
    subjectId: ENTITY_ID_SCHEMA.refine((v) => v.length > 0, 'Selecione uma matéria.'),
    topicId: ENTITY_ID_SCHEMA.refine((v) => v.length > 0, 'Selecione um tópico.'),
    promptSummary: z
      .string()
      .trim()
      .min(
        ERROR_PROMPT_SUMMARY_MIN_LENGTH,
        `O resumo deve ter pelo menos ${ERROR_PROMPT_SUMMARY_MIN_LENGTH} caracteres.`,
      )
      .max(
        ERROR_PROMPT_SUMMARY_MAX_LENGTH,
        `O resumo deve ter no máximo ${ERROR_PROMPT_SUMMARY_MAX_LENGTH} caracteres.`,
      ),
    expectedAnswerSummary: z
      .string()
      .trim()
      .max(
        ERROR_EXPECTED_ANSWER_MAX_LENGTH,
        `A resposta esperada deve ter no máximo ${ERROR_EXPECTED_ANSWER_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    reason: ErrorReasonSchema,
    note: z
      .string()
      .trim()
      .max(
        ERROR_NOTE_MAX_LENGTH,
        `A anotação deve ter no máximo ${ERROR_NOTE_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    idempotencyKey: z.string().trim().min(1).max(ERROR_IDEMPOTENCY_KEY_MAX_LENGTH).optional(),
  })
  .strict();

export const UpdateErrorEntryInputSchema = z
  .object({
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
    promptSummary: z
      .string()
      .trim()
      .min(
        ERROR_PROMPT_SUMMARY_MIN_LENGTH,
        `O resumo deve ter pelo menos ${ERROR_PROMPT_SUMMARY_MIN_LENGTH} caracteres.`,
      )
      .max(
        ERROR_PROMPT_SUMMARY_MAX_LENGTH,
        `O resumo deve ter no máximo ${ERROR_PROMPT_SUMMARY_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    expectedAnswerSummary: z
      .string()
      .trim()
      .max(
        ERROR_EXPECTED_ANSWER_MAX_LENGTH,
        `A resposta esperada deve ter no máximo ${ERROR_EXPECTED_ANSWER_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    reason: ErrorReasonSchema.optional(),
    note: z
      .string()
      .trim()
      .max(
        ERROR_NOTE_MAX_LENGTH,
        `A anotação deve ter no máximo ${ERROR_NOTE_MAX_LENGTH} caracteres.`,
      )
      .optional(),
  })
  .strict();

export const ErrorNotebookFilterSchema = z
  .object({
    subjectId: z.string().trim().max(160).optional(),
    topicId: z.string().trim().max(160).optional(),
    reason: z.union([z.literal('all'), ErrorReasonSchema]).optional(),
    status: z.enum(['all', 'active', 'due_today', 'graduated']).optional(),
    query: z.string().max(160).optional(),
  })
  .strict();

export function validateErrorEntryRecord(
  raw: unknown,
): { readonly ok: true; readonly data: ErrorEntry } | { readonly ok: false } {
  const result = ErrorEntrySchema.safeParse(raw);
  if (!result.success) {
    return { ok: false };
  }
  const d = result.data;
  const entry: ErrorEntry = {
    id: d.id,
    accountId: d.accountId,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
    revision: d.revision,
    ...(d.examProfileId !== undefined ? { examProfileId: d.examProfileId } : {}),
    ...(d.questionId !== undefined ? { questionId: d.questionId } : {}),
    subjectId: d.subjectId,
    topicId: d.topicId,
    promptSummary: d.promptSummary,
    ...(d.expectedAnswerSummary !== undefined
      ? { expectedAnswerSummary: d.expectedAnswerSummary }
      : {}),
    reason: d.reason,
    ...(d.note !== undefined ? { note: d.note } : {}),
    status: d.status,
    cadenceStep: d.cadenceStep,
    consecutiveHits: d.consecutiveHits,
    nextReviewDate: d.nextReviewDate,
    ...(d.lastReviewedAt !== undefined ? { lastReviewedAt: d.lastReviewedAt } : {}),
    ...(d.convertedFlashcardId !== undefined
      ? { convertedFlashcardId: d.convertedFlashcardId }
      : {}),
    idempotencyKey: d.idempotencyKey,
  };
  return { ok: true, data: entry };
}

export type ErrorEntryDto = z.infer<typeof ErrorEntrySchema>;
export type CreateErrorEntryInputDto = z.infer<typeof CreateErrorEntryInputSchema>;
export type UpdateErrorEntryInputDto = z.infer<typeof UpdateErrorEntryInputSchema>;
export type ErrorNotebookFilterDto = z.infer<typeof ErrorNotebookFilterSchema>;

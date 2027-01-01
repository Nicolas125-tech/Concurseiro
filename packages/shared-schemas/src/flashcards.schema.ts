import { z } from 'zod';
import {
  FLASHCARD_BACK_MAX_LENGTH,
  FLASHCARD_BACK_MIN_LENGTH,
  FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH,
  FLASHCARD_DECK_NAME_MAX_LENGTH,
  FLASHCARD_DECK_NAME_MIN_LENGTH,
  FLASHCARD_FRONT_MAX_LENGTH,
  FLASHCARD_FRONT_MIN_LENGTH,
  FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH,
  SM2_MAX_EASE_FACTOR,
  SM2_MIN_EASE_FACTOR,
  SM2_RATINGS,
  isValidCivilDate,
  type Flashcard,
  type FlashcardDeck,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

const CIVIL_DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.')
  .refine((value) => isValidCivilDate(value), 'Data civil inválida.');

export const Sm2RatingSchema = z.enum(SM2_RATINGS, {
  message: 'Avaliação SM-2 inválida.',
});

export const Sm2StateSchema = z
  .object({
    repetitions: z.number().int().nonnegative().max(100_000),
    intervalDays: z.number().int().nonnegative().max(36_500),
    easeFactor: z.number().finite().min(SM2_MIN_EASE_FACTOR).max(SM2_MAX_EASE_FACTOR),
    nextReviewDate: CIVIL_DATE_SCHEMA,
    lastReviewedAt: isoTimestampSchema.optional(),
  })
  .strict();

export const FlashcardDeckSchema = z
  .object({
    id: ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    name: z
      .string()
      .trim()
      .min(
        FLASHCARD_DECK_NAME_MIN_LENGTH,
        `O nome do baralho deve ter pelo menos ${FLASHCARD_DECK_NAME_MIN_LENGTH} caracteres.`,
      )
      .max(
        FLASHCARD_DECK_NAME_MAX_LENGTH,
        `O nome do baralho deve ter no máximo ${FLASHCARD_DECK_NAME_MAX_LENGTH} caracteres.`,
      ),
    description: z
      .string()
      .trim()
      .max(
        FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH,
        `A descrição deve ter no máximo ${FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
  })
  .strict();

export const CreateFlashcardDeckInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(
        FLASHCARD_DECK_NAME_MIN_LENGTH,
        `O nome do baralho deve ter pelo menos ${FLASHCARD_DECK_NAME_MIN_LENGTH} caracteres.`,
      )
      .max(
        FLASHCARD_DECK_NAME_MAX_LENGTH,
        `O nome do baralho deve ter no máximo ${FLASHCARD_DECK_NAME_MAX_LENGTH} caracteres.`,
      ),
    description: z
      .string()
      .trim()
      .max(
        FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH,
        `A descrição deve ter no máximo ${FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
  })
  .strict();

export const UpdateFlashcardDeckInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(
        FLASHCARD_DECK_NAME_MIN_LENGTH,
        `O nome do baralho deve ter pelo menos ${FLASHCARD_DECK_NAME_MIN_LENGTH} caracteres.`,
      )
      .max(
        FLASHCARD_DECK_NAME_MAX_LENGTH,
        `O nome do baralho deve ter no máximo ${FLASHCARD_DECK_NAME_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    description: z
      .string()
      .trim()
      .max(
        FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH,
        `A descrição deve ter no máximo ${FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
  })
  .strict();

export const FlashcardSchema = z
  .object({
    id: ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    deckId: ENTITY_ID_SCHEMA,
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
    front: z
      .string()
      .trim()
      .min(FLASHCARD_FRONT_MIN_LENGTH, 'Preencha a frente do cartão antes de salvar.')
      .max(
        FLASHCARD_FRONT_MAX_LENGTH,
        `A frente do cartão deve ter no máximo ${FLASHCARD_FRONT_MAX_LENGTH} caracteres.`,
      ),
    back: z
      .string()
      .trim()
      .min(FLASHCARD_BACK_MIN_LENGTH, 'Preencha o verso do cartão antes de salvar.')
      .max(
        FLASHCARD_BACK_MAX_LENGTH,
        `O verso do cartão deve ter no máximo ${FLASHCARD_BACK_MAX_LENGTH} caracteres.`,
      ),
    sm2: Sm2StateSchema,
    nextReviewDate: CIVIL_DATE_SCHEMA.optional(),
    sourceErrorEntryId: ENTITY_ID_SCHEMA.optional(),
    idempotencyKey: z.string().min(1).max(FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH),
  })
  .strict();

export const CreateFlashcardInputSchema = z
  .object({
    deckId: ENTITY_ID_SCHEMA,
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
    front: z
      .string()
      .trim()
      .min(FLASHCARD_FRONT_MIN_LENGTH, 'Preencha a frente do cartão antes de salvar.')
      .max(
        FLASHCARD_FRONT_MAX_LENGTH,
        `A frente do cartão deve ter no máximo ${FLASHCARD_FRONT_MAX_LENGTH} caracteres.`,
      ),
    back: z
      .string()
      .trim()
      .min(FLASHCARD_BACK_MIN_LENGTH, 'Preencha o verso do cartão antes de salvar.')
      .max(
        FLASHCARD_BACK_MAX_LENGTH,
        `O verso do cartão deve ter no máximo ${FLASHCARD_BACK_MAX_LENGTH} caracteres.`,
      ),
    sourceErrorEntryId: ENTITY_ID_SCHEMA.optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(1)
      .max(FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH)
      .optional(),
  })
  .strict();

export const UpdateFlashcardInputSchema = z
  .object({
    deckId: ENTITY_ID_SCHEMA.optional(),
    subjectId: ENTITY_ID_SCHEMA.optional(),
    topicId: ENTITY_ID_SCHEMA.optional(),
    front: z
      .string()
      .trim()
      .min(FLASHCARD_FRONT_MIN_LENGTH, 'Preencha a frente do cartão antes de salvar.')
      .max(
        FLASHCARD_FRONT_MAX_LENGTH,
        `A frente do cartão deve ter no máximo ${FLASHCARD_FRONT_MAX_LENGTH} caracteres.`,
      )
      .optional(),
    back: z
      .string()
      .trim()
      .min(FLASHCARD_BACK_MIN_LENGTH, 'Preencha o verso do cartão antes de salvar.')
      .max(
        FLASHCARD_BACK_MAX_LENGTH,
        `O verso do cartão deve ter no máximo ${FLASHCARD_BACK_MAX_LENGTH} caracteres.`,
      )
      .optional(),
  })
  .strict();

export const ReviewFlashcardInputSchema = z
  .object({
    cardId: ENTITY_ID_SCHEMA,
    rating: Sm2RatingSchema,
  })
  .strict();

export function validateFlashcardDeckRecord(
  raw: unknown,
): { readonly ok: true; readonly data: FlashcardDeck } | { readonly ok: false } {
  const result = FlashcardDeckSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false };
  }
  const d = result.data;
  const deck: FlashcardDeck = {
    id: d.id,
    accountId: d.accountId,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
    revision: d.revision,
    name: d.name,
    ...(d.description !== undefined ? { description: d.description } : {}),
    ...(d.subjectId !== undefined ? { subjectId: d.subjectId } : {}),
    ...(d.topicId !== undefined ? { topicId: d.topicId } : {}),
  };
  return { ok: true, data: deck };
}

export function validateFlashcardRecord(
  raw: unknown,
): { readonly ok: true; readonly data: Flashcard } | { readonly ok: false } {
  const result = FlashcardSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false };
  }
  const d = result.data;
  const card: Flashcard = {
    id: d.id,
    accountId: d.accountId,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
    revision: d.revision,
    deckId: d.deckId,
    ...(d.subjectId !== undefined ? { subjectId: d.subjectId } : {}),
    ...(d.topicId !== undefined ? { topicId: d.topicId } : {}),
    front: d.front,
    back: d.back,
    sm2: {
      repetitions: d.sm2.repetitions,
      intervalDays: d.sm2.intervalDays,
      easeFactor: d.sm2.easeFactor,
      nextReviewDate: d.sm2.nextReviewDate,
      ...(d.sm2.lastReviewedAt !== undefined ? { lastReviewedAt: d.sm2.lastReviewedAt } : {}),
    },
    nextReviewDate: d.nextReviewDate ?? d.sm2.nextReviewDate,
    ...(d.sourceErrorEntryId !== undefined
      ? { sourceErrorEntryId: d.sourceErrorEntryId }
      : {}),
    idempotencyKey: d.idempotencyKey,
  };
  return { ok: true, data: card };
}

export type Sm2RatingDto = z.infer<typeof Sm2RatingSchema>;
export type Sm2StateDto = z.infer<typeof Sm2StateSchema>;
export type FlashcardDeckDto = z.infer<typeof FlashcardDeckSchema>;
export type FlashcardDto = z.infer<typeof FlashcardSchema>;
export type CreateFlashcardDeckInputDto = z.infer<typeof CreateFlashcardDeckInputSchema>;
export type UpdateFlashcardDeckInputDto = z.infer<typeof UpdateFlashcardDeckInputSchema>;
export type CreateFlashcardInputDto = z.infer<typeof CreateFlashcardInputSchema>;
export type UpdateFlashcardInputDto = z.infer<typeof UpdateFlashcardInputSchema>;
export type ReviewFlashcardInputDto = z.infer<typeof ReviewFlashcardInputSchema>;

import { describe, expect, it } from 'vitest';
import {
  CreateFlashcardDeckInputSchema,
  CreateFlashcardInputSchema,
  FlashcardDeckSchema,
  FlashcardSchema,
  ReviewFlashcardInputSchema,
  Sm2RatingSchema,
  validateFlashcardDeckRecord,
  validateFlashcardRecord,
} from './flashcards.schema';

describe('flashcards.schema', () => {
  it('valida deck e rejeita nome curto ou campo extra (.strict)', () => {
    const validDeck = {
      id: 'deck-1',
      accountId: 'local',
      createdAt: '2027-01-10T10:00:00.000Z',
      updatedAt: '2027-01-10T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      name: 'Direito Administrativo',
      description: 'Atos, poderes e licitações.',
      subjectId: 'subj-adm',
    };
    expect(FlashcardDeckSchema.safeParse(validDeck).success).toBe(true);
    expect(validateFlashcardDeckRecord(validDeck).ok).toBe(true);

    expect(CreateFlashcardDeckInputSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(CreateFlashcardDeckInputSchema.safeParse({ name: 'x'.repeat(121) }).success).toBe(false);
    expect(
      CreateFlashcardDeckInputSchema.safeParse({ name: 'Baralho', extraField: true }).success,
    ).toBe(false);
  });

  it('valida card, limites front/back, SM-2 e ratings estritos', () => {
    const validCard = {
      id: 'fc-1',
      accountId: 'local',
      createdAt: '2027-01-10T10:00:00.000Z',
      updatedAt: '2027-01-10T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      deckId: 'deck-1',
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      front: 'Quais os atributos do ato administrativo?',
      back: 'PATI: Presunção, Autoexecutoriedade, Tipicidade e Imperatividade.',
      sm2: {
        repetitions: 2,
        intervalDays: 6,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-16',
        lastReviewedAt: '2027-01-10T10:00:00.000Z',
      },
      nextReviewDate: '2027-01-16',
      idempotencyKey: 'manual:fc-1',
    };
    expect(FlashcardSchema.safeParse(validCard).success).toBe(true);
    expect(validateFlashcardRecord(validCard).ok).toBe(true);

    expect(
      CreateFlashcardInputSchema.safeParse({ deckId: 'deck-1', front: '', back: 'ok' }).success,
    ).toBe(false);
    expect(
      CreateFlashcardInputSchema.safeParse({
        deckId: 'deck-1',
        front: 'ok',
        back: 'x'.repeat(2001),
      }).success,
    ).toBe(false);
    expect(
      FlashcardSchema.safeParse({
        ...validCard,
        sm2: { ...validCard.sm2, easeFactor: 1.1 },
      }).success,
    ).toBe(false);

    for (const r of ['again', 'hard', 'good', 'easy'] as const) {
      expect(Sm2RatingSchema.safeParse(r).success).toBe(true);
    }
    expect(Sm2RatingSchema.safeParse('skip').success).toBe(false);
    expect(
      ReviewFlashcardInputSchema.safeParse({ cardId: 'fc-1', rating: 'good', extra: 1 }).success,
    ).toBe(false);
  });
});

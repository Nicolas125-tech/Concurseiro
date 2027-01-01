import type { EntityId, EntityRecord, IsoTimestamp } from '../ports';
import { isValidCivilDate } from '../study-plan/study-plan.types';

export const SM2_RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type Sm2Rating = (typeof SM2_RATINGS)[number];

export const SM2_RATING_LABELS: Readonly<Record<Sm2Rating, string>> = {
  again: 'Errei',
  hard: 'Difícil',
  good: 'Bom',
  easy: 'Fácil',
};

export const SM2_MIN_EASE_FACTOR = 1.3;
export const SM2_MAX_EASE_FACTOR = 10;
export const SM2_INITIAL_EASE_FACTOR = 2.5;
export const DEFAULT_SM2_DAILY_LIMIT = 20;
export const SM2_MAX_DAILY_LIMIT = 500;
export const SM2_DAILY_LIMIT_SETTING_KEY = 'sm2_daily_limit';

export const FLASHCARD_DECK_NAME_MIN_LENGTH = 2;
export const FLASHCARD_DECK_NAME_MAX_LENGTH = 120;
export const FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH = 300;
export const FLASHCARD_FRONT_MIN_LENGTH = 1;
export const FLASHCARD_FRONT_MAX_LENGTH = 1000;
export const FLASHCARD_BACK_MIN_LENGTH = 1;
export const FLASHCARD_BACK_MAX_LENGTH = 2000;
export const FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH = 200;

export const DEFAULT_ERROR_DECK_NAME = 'Cartões de Erros';
export const DEFAULT_ERROR_DECK_DESCRIPTION =
  'Baralho compartilhado para flashcards convertidos do Caderno de Erros.';

export interface Sm2State {
  readonly repetitions: number;
  readonly intervalDays: number;
  readonly easeFactor: number;
  readonly nextReviewDate: string;
  readonly lastReviewedAt?: IsoTimestamp;
}

export interface FlashcardDeck extends EntityRecord {
  readonly name: string;
  readonly description?: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
}

export interface Flashcard extends EntityRecord {
  readonly deckId: EntityId;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly front: string;
  readonly back: string;
  readonly sm2: Sm2State;
  readonly nextReviewDate: string;
  readonly sourceErrorEntryId?: EntityId;
  readonly idempotencyKey: string;
}

export function isSm2Rating(value: unknown): value is Sm2Rating {
  return value === 'again' || value === 'hard' || value === 'good' || value === 'easy';
}

export function isValidFlashcardDeckRecord(raw: unknown): raw is FlashcardDeck {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const candidate = raw as Partial<FlashcardDeck>;
  const nameLen = typeof candidate.name === 'string' ? candidate.name.trim().length : 0;
  if (
    typeof candidate.id !== 'string' ||
    candidate.id.trim().length === 0 ||
    typeof candidate.accountId !== 'string' ||
    candidate.accountId.trim().length === 0 ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string' ||
    typeof candidate.revision !== 'number' ||
    !Number.isInteger(candidate.revision) ||
    candidate.revision < 0 ||
    nameLen < FLASHCARD_DECK_NAME_MIN_LENGTH ||
    nameLen > FLASHCARD_DECK_NAME_MAX_LENGTH
  ) {
    return false;
  }
  if (
    candidate.description !== undefined &&
    (typeof candidate.description !== 'string' ||
      candidate.description.trim().length > FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH)
  ) {
    return false;
  }
  if (
    candidate.subjectId !== undefined &&
    (typeof candidate.subjectId !== 'string' || candidate.subjectId.trim().length === 0)
  ) {
    return false;
  }
  if (
    candidate.topicId !== undefined &&
    (typeof candidate.topicId !== 'string' || candidate.topicId.trim().length === 0)
  ) {
    return false;
  }
  return true;
}

export function hasValidFlashcardCoreFields(raw: unknown): raw is {
  readonly id: string;
  readonly accountId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly deletedAt?: IsoTimestamp | null;
  readonly revision: number;
  readonly deckId: string;
  readonly subjectId?: string;
  readonly topicId?: string;
  readonly front: string;
  readonly back: string;
  readonly sm2?: unknown;
  readonly nextReviewDate?: unknown;
  readonly sourceErrorEntryId?: string;
  readonly idempotencyKey: string;
} {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const candidate = raw as Partial<Flashcard>;
  const frontLen = typeof candidate.front === 'string' ? candidate.front.trim().length : 0;
  const backLen = typeof candidate.back === 'string' ? candidate.back.trim().length : 0;
  if (
    typeof candidate.id !== 'string' ||
    candidate.id.trim().length === 0 ||
    typeof candidate.accountId !== 'string' ||
    candidate.accountId.trim().length === 0 ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string' ||
    typeof candidate.revision !== 'number' ||
    !Number.isInteger(candidate.revision) ||
    candidate.revision < 0 ||
    typeof candidate.deckId !== 'string' ||
    candidate.deckId.trim().length === 0 ||
    frontLen < FLASHCARD_FRONT_MIN_LENGTH ||
    frontLen > FLASHCARD_FRONT_MAX_LENGTH ||
    backLen < FLASHCARD_BACK_MIN_LENGTH ||
    backLen > FLASHCARD_BACK_MAX_LENGTH ||
    typeof candidate.idempotencyKey !== 'string' ||
    candidate.idempotencyKey.trim().length === 0 ||
    candidate.idempotencyKey.length > FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH
  ) {
    return false;
  }
  return true;
}

export function isValidFlashcardRecord(raw: unknown): raw is Flashcard {
  if (!hasValidFlashcardCoreFields(raw)) {
    return false;
  }
  const sm2 = raw.sm2;
  if (!sm2 || typeof sm2 !== 'object') {
    return false;
  }
  const candidateSm2 = sm2 as Partial<Sm2State>;
  if (
    typeof candidateSm2.repetitions !== 'number' ||
    !Number.isInteger(candidateSm2.repetitions) ||
    candidateSm2.repetitions < 0 ||
    typeof candidateSm2.intervalDays !== 'number' ||
    !Number.isInteger(candidateSm2.intervalDays) ||
    candidateSm2.intervalDays < 0 ||
    typeof candidateSm2.easeFactor !== 'number' ||
    !Number.isFinite(candidateSm2.easeFactor) ||
    candidateSm2.easeFactor < SM2_MIN_EASE_FACTOR ||
    candidateSm2.easeFactor > SM2_MAX_EASE_FACTOR ||
    typeof candidateSm2.nextReviewDate !== 'string' ||
    !isValidCivilDate(candidateSm2.nextReviewDate)
  ) {
    return false;
  }
  if (
    candidateSm2.lastReviewedAt !== undefined &&
    (typeof candidateSm2.lastReviewedAt !== 'string' ||
      candidateSm2.lastReviewedAt.trim().length === 0)
  ) {
    return false;
  }
  return true;
}

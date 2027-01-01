import type { IsoTimestamp } from '../ports';
import { addDaysToCivilDate, isValidCivilDate } from '../study-plan/study-plan.types';
import {
  DEFAULT_SM2_DAILY_LIMIT,
  SM2_INITIAL_EASE_FACTOR,
  SM2_MAX_DAILY_LIMIT,
  SM2_MAX_EASE_FACTOR,
  SM2_MIN_EASE_FACTOR,
  type Flashcard,
  type Sm2Rating,
  type Sm2State,
} from './flashcards.types';

export const SM2_QUALITY_MAP: Readonly<Record<Sm2Rating, number>> = {
  again: 1,
  hard: 3,
  good: 4,
  easy: 5,
};

export function createInitialSm2State(todayCivilDate: string): Sm2State {
  if (!isValidCivilDate(todayCivilDate)) {
    throw new Error(`Data civil UTC inválida: "${todayCivilDate}".`);
  }
  return {
    repetitions: 0,
    intervalDays: 0,
    easeFactor: SM2_INITIAL_EASE_FACTOR,
    nextReviewDate: todayCivilDate,
  };
}

export function normalizeSm2State(
  raw: unknown,
  fallbackCivilDate: string,
): { readonly state: Sm2State; readonly wasNormalized: boolean } {
  const safeDate = isValidCivilDate(fallbackCivilDate) ? fallbackCivilDate : '1970-01-01';
  if (!raw || typeof raw !== 'object') {
    return {
      state: {
        repetitions: 0,
        intervalDays: 0,
        easeFactor: SM2_INITIAL_EASE_FACTOR,
        nextReviewDate: safeDate,
      },
      wasNormalized: true,
    };
  }

  const candidate = raw as Partial<Sm2State>;
  const validRep =
    typeof candidate.repetitions === 'number' &&
    Number.isInteger(candidate.repetitions) &&
    candidate.repetitions >= 0;
  const validInterval =
    typeof candidate.intervalDays === 'number' &&
    Number.isInteger(candidate.intervalDays) &&
    candidate.intervalDays >= 0;
  const validEf =
    typeof candidate.easeFactor === 'number' &&
    Number.isFinite(candidate.easeFactor) &&
    candidate.easeFactor >= SM2_MIN_EASE_FACTOR &&
    candidate.easeFactor <= SM2_MAX_EASE_FACTOR;
  const validNextDate =
    typeof candidate.nextReviewDate === 'string' && isValidCivilDate(candidate.nextReviewDate);
  const hasInvalidLastReviewed =
    candidate.lastReviewedAt !== undefined &&
    (typeof candidate.lastReviewedAt !== 'string' ||
      candidate.lastReviewedAt.trim().length === 0 ||
      Number.isNaN(Date.parse(candidate.lastReviewedAt)));

  if (!validRep || !validInterval || !validEf || !validNextDate || hasInvalidLastReviewed) {
    return {
      state: {
        repetitions: 0,
        intervalDays: 0,
        easeFactor: SM2_INITIAL_EASE_FACTOR,
        nextReviewDate: validNextDate ? candidate.nextReviewDate! : safeDate,
      },
      wasNormalized: true,
    };
  }

  return {
    state: {
      repetitions: candidate.repetitions!,
      intervalDays: candidate.intervalDays!,
      easeFactor: Math.round(candidate.easeFactor! * 100) / 100,
      nextReviewDate: candidate.nextReviewDate!,
      ...(candidate.lastReviewedAt !== undefined
        ? { lastReviewedAt: candidate.lastReviewedAt }
        : {}),
    },
    wasNormalized: false,
  };
}

export function sanitizeSm2DailyLimit(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.min(SM2_MAX_DAILY_LIMIT, Math.floor(raw));
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.min(SM2_MAX_DAILY_LIMIT, Math.floor(parsed));
    }
  }
  return DEFAULT_SM2_DAILY_LIMIT;
}

function computeNextEaseFactor(currentEf: number, quality: number): number {
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  const next = Math.round((currentEf + delta) * 100) / 100;
  return Math.max(SM2_MIN_EASE_FACTOR, Math.min(SM2_MAX_EASE_FACTOR, next));
}

/**
 * Executa uma avaliação SM-2 determinística em data civil UTC (YYYY-MM-DD).
 * - again (q=1): rep=0, interval=1d, reduz EF (piso 1.30)
 * - hard (q=3): rep=0 -> 1d; senão max(1, round(interval * 1.2)), ajusta EF (piso 1.30)
 * - good (q=4): rep=0 -> 1d; rep=1 -> 6d; rep>=2 -> round(interval * EF)
 * - easy (q=5): rep=0 -> 4d; rep>=1 -> round(interval * EF * 1.3), incrementa EF
 */
export function reviewCardSm2(
  state: Sm2State,
  rating: Sm2Rating,
  todayCivilDate: string,
  reviewedAtIso?: IsoTimestamp,
): Sm2State {
  if (!isValidCivilDate(todayCivilDate)) {
    throw new Error(`Data civil UTC inválida: "${todayCivilDate}".`);
  }

  const { state: safe } = normalizeSm2State(state, todayCivilDate);
  const quality = SM2_QUALITY_MAP[rating];
  const nextEf = computeNextEaseFactor(safe.easeFactor, quality);

  let repetitions: number;
  let intervalDays: number;

  if (rating === 'again') {
    repetitions = 0;
    intervalDays = 1;
  } else if (rating === 'hard') {
    intervalDays =
      safe.repetitions === 0 ? 1 : Math.max(1, Math.round(safe.intervalDays * 1.2));
    repetitions = safe.repetitions + 1;
  } else if (rating === 'good') {
    if (safe.repetitions === 0) {
      intervalDays = 1;
    } else if (safe.repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(1, Math.round(safe.intervalDays * safe.easeFactor));
    }
    repetitions = safe.repetitions + 1;
  } else {
    intervalDays =
      safe.repetitions === 0
        ? 4
        : Math.max(1, Math.round(safe.intervalDays * safe.easeFactor * 1.3));
    repetitions = safe.repetitions + 1;
  }

  return {
    repetitions,
    intervalDays,
    easeFactor: nextEf,
    nextReviewDate: addDaysToCivilDate(todayCivilDate, intervalDays),
    lastReviewedAt: reviewedAtIso ?? `${todayCivilDate}T00:00:00.000Z`,
  };
}

export function isNewFlashcard(card: Pick<Flashcard, 'sm2'>): boolean {
  return card.sm2.repetitions === 0 && !card.sm2.lastReviewedAt;
}

export function isDueFlashcard(
  card: Pick<Flashcard, 'sm2' | 'deletedAt'>,
  todayCivilDate: string,
): boolean {
  if (card.deletedAt || !isValidCivilDate(todayCivilDate)) {
    return false;
  }
  if (!isValidCivilDate(card.sm2.nextReviewDate)) {
    return false;
  }
  if (card.sm2.repetitions === 0 && !card.sm2.lastReviewedAt) {
    return false;
  }
  return card.sm2.nextReviewDate <= todayCivilDate;
}

/**
 * Seleciona cartões vencidos hoje (sempre incluídos) + cartões novos limitados a sm2DailyLimit.
 * Cartões com nextReviewDate futuro nunca entram na sessão.
 */
export function selectFlashcardSessionQueue(
  cards: readonly Flashcard[],
  todayCivilDate: string,
  dailyNewLimit: number = DEFAULT_SM2_DAILY_LIMIT,
): readonly Flashcard[] {
  if (!isValidCivilDate(todayCivilDate)) {
    return [];
  }

  const safeLimit = sanitizeSm2DailyLimit(dailyNewLimit);
  const dueCards: Flashcard[] = [];
  const newCards: Flashcard[] = [];

  for (const card of cards) {
    if (card.deletedAt) {
      continue;
    }
    if (isNewFlashcard(card)) {
      if (!isValidCivilDate(card.sm2.nextReviewDate) || card.sm2.nextReviewDate <= todayCivilDate) {
        newCards.push(card);
      }
      continue;
    }
    if (isValidCivilDate(card.sm2.nextReviewDate) && card.sm2.nextReviewDate <= todayCivilDate) {
      dueCards.push(card);
    }
  }

  dueCards.sort((a, b) => {
    const byDate = a.sm2.nextReviewDate.localeCompare(b.sm2.nextReviewDate);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });

  newCards.sort((a, b) => {
    const byCreated = a.createdAt.localeCompare(b.createdAt);
    return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
  });

  return [...dueCards, ...newCards.slice(0, safeLimit)];
}

import {
  DEFAULT_SM2_DAILY_LIMIT,
  SM2_DAILY_LIMIT_SETTING_KEY,
  STUDY_FOCUS_PREFS_SETTING_KEY,
  createCardUseCase,
  createDeckUseCase,
  createFlashcardFromErrorUseCase,
  deleteCardUseCase,
  deleteDeckUseCase,
  getTodayCivilDate,
  listDecksUseCase,
  listFlashcardsUseCase,
  reviewFlashcardUseCase,
  sanitizeSm2DailyLimit,
  sanitizeStudyFocusPreferences,
  selectFlashcardSessionQueue,
  updateCardUseCase,
  updateDeckUseCase,
  type CardMutationResult,
  type CreateCardInput,
  type CreateCardResult,
  type CreateDeckInput,
  type DeckMutationResult,
  type DeleteDeckResult,
  type DueFlashcardReviewItem,
  type DueFlashcardsQueuePort,
  type ErrorToFlashcardPort,
  type Flashcard,
  type FlashcardDeck,
  type Sm2Rating,
  type Subject,
  type Topic,
  type UpdateCardPatch,
  type UpdateDeckPatch,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { emitGamificationXp } from './gamification-xp-emitter';
import { DEFAULT_LOCAL_ACCOUNT_ID, getAppSetting, storageAdapter } from './storage-client';

export const SYSTEM_FLASHCARDS_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let fcSeq = 0;
export const CRYPTO_FLASHCARDS_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    fcSeq += 1;
    return `fc-${Date.now()}-${fcSeq}`;
  },
};

export const flashcardsQueryKeys = {
  all: (accountId: string) => ['flashcards', accountId] as const,
  overview: (accountId: string) => ['flashcards', accountId, 'overview'] as const,
};

export interface FlashcardsOverviewData {
  readonly decks: readonly FlashcardDeck[];
  readonly cards: readonly Flashcard[];
  readonly dueQueue: readonly Flashcard[];
  readonly dueCountByDeck: Readonly<Record<string, number>>;
  readonly totalCountByDeck: Readonly<Record<string, number>>;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly subjectsById: Readonly<Record<string, Subject>>;
  readonly topicsById: Readonly<Record<string, Topic>>;
  readonly dailyLimit: number;
  readonly todayCivilDate: string;
  readonly normalizedCount: number;
  readonly corruptedCount: number;
}

export async function fetchSm2DailyLimit(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<number> {
  const rawPrefs = await getAppSetting(storage, accountId, STUDY_FOCUS_PREFS_SETTING_KEY);
  if (rawPrefs !== null) {
    try {
      const decoded: unknown = JSON.parse(rawPrefs);
      if (decoded && typeof decoded === 'object' && 'sm2DailyLimit' in decoded) {
        return sanitizeStudyFocusPreferences(decoded).sm2DailyLimit;
      }
    } catch {
      // Fallback para chave dedicada ou padrão.
    }
  }
  const raw = await getAppSetting(storage, accountId, SM2_DAILY_LIMIT_SETTING_KEY);
  return raw !== null ? sanitizeSm2DailyLimit(raw) : DEFAULT_SM2_DAILY_LIMIT;
}

export async function fetchFlashcardsOverview(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
}): Promise<FlashcardsOverviewData> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_FLASHCARDS_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const todayCivilDate = getTodayCivilDate(clock);

  const [decks, listed, dailyLimit, subjects, topics] = await Promise.all([
    listDecksUseCase({ storage, accountId }),
    listFlashcardsUseCase({ storage, clock, accountId, todayCivilDate }),
    fetchSm2DailyLimit(storage, accountId),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
  ]);

  const activeDeckIds = new Set(decks.map((d) => d.id));
  const orphanSafeCards = listed.cards.filter((card) => activeDeckIds.has(card.deckId));
  const dueQueue = selectFlashcardSessionQueue(orphanSafeCards, todayCivilDate, dailyLimit);

  const totalCountByDeck: Record<string, number> = {};
  const dueCountByDeck: Record<string, number> = {};
  for (const deck of decks) {
    totalCountByDeck[deck.id] = 0;
    dueCountByDeck[deck.id] = 0;
  }
  for (const card of orphanSafeCards) {
    totalCountByDeck[card.deckId] = (totalCountByDeck[card.deckId] ?? 0) + 1;
  }
  for (const dueCard of dueQueue) {
    dueCountByDeck[dueCard.deckId] = (dueCountByDeck[dueCard.deckId] ?? 0) + 1;
  }

  const activeSubjects = subjects
    .filter((s) => !s.deletedAt)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const activeTopics = topics
    .filter((t) => !t.deletedAt)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  const subjectsById: Record<string, Subject> = {};
  for (const subject of activeSubjects) {
    subjectsById[subject.id] = subject;
  }
  const topicsById: Record<string, Topic> = {};
  for (const topic of activeTopics) {
    topicsById[topic.id] = topic;
  }

  return {
    decks,
    cards: orphanSafeCards,
    dueQueue,
    dueCountByDeck,
    totalCountByDeck,
    subjects: activeSubjects,
    topics: activeTopics,
    subjectsById,
    topicsById,
    dailyLimit,
    todayCivilDate,
    normalizedCount: listed.normalizedCount,
    corruptedCount: listed.corruptedCount,
  };
}

export async function createFlashcardDeck(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly input: CreateDeckInput;
}): Promise<DeckMutationResult> {
  return createDeckUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FLASHCARDS_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_FLASHCARDS_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    input: params.input,
  });
}

export async function updateFlashcardDeck(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
  readonly patch: UpdateDeckPatch;
}): Promise<DeckMutationResult> {
  return updateDeckUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FLASHCARDS_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    id: params.id,
    patch: params.patch,
  });
}

export async function deleteFlashcardDeck(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
}): Promise<DeleteDeckResult> {
  return deleteDeckUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FLASHCARDS_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    id: params.id,
  });
}

export async function createFlashcard(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly input: CreateCardInput;
}): Promise<CreateCardResult> {
  return createCardUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FLASHCARDS_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_FLASHCARDS_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    input: params.input,
  });
}

export async function updateFlashcard(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
  readonly patch: UpdateCardPatch;
}): Promise<CardMutationResult> {
  return updateCardUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FLASHCARDS_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    id: params.id,
    patch: params.patch,
  });
}

export async function deleteFlashcard(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  return deleteCardUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_FLASHCARDS_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    id: params.id,
  });
}

export async function reviewFlashcard(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
  readonly rating: Sm2Rating;
  readonly todayCivilDate?: string;
}): Promise<CardMutationResult> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_FLASHCARDS_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const result = await reviewFlashcardUseCase({
    storage,
    clock,
    accountId,
    id: params.id,
    rating: params.rating,
    ...(params.todayCivilDate ? { todayCivilDate: params.todayCivilDate } : {}),
  });
  if (result.ok) {
    await emitGamificationXp({
      storage,
      clock,
      idGenerator: CRYPTO_FLASHCARDS_ID_GEN,
      accountId,
      xpInput: { source: 'flashcard_reviewed' },
      idempotencyKey: `xp:flashcard-review:${result.card.id}:${result.card.revision}`,
      referenceId: result.card.id,
    });
  }
  return result;
}

/**
 * Implementação concreta de ErrorToFlashcardPort no composition root (zero ciclo com error-notebook).
 */
export function createDefaultErrorToFlashcardPort(
  storage: StoragePort = storageAdapter,
  clock: ClockPort = SYSTEM_FLASHCARDS_CLOCK,
  idGenerator: IdGeneratorPort = CRYPTO_FLASHCARDS_ID_GEN,
): ErrorToFlashcardPort {
  return {
    async convertFromError({ accountId, entry }) {
      const backParts = [entry.expectedAnswerSummary?.trim(), entry.note?.trim()].filter(
        (part): part is string => Boolean(part && part.length > 0),
      );
      const backText =
        backParts.length > 0
          ? backParts.join('\n\n')
          : 'Revise este conceito e confira sua anotação no Caderno de Erros.';

      const result = await createFlashcardFromErrorUseCase({
        storage,
        clock,
        idGenerator,
        accountId,
        sourceErrorEntryId: entry.id,
        front: entry.promptSummary,
        back: backText,
        subjectId: entry.subjectId,
        topicId: entry.topicId,
      });
      if (!result.ok) {
        return { ok: false, message: result.error };
      }
      return {
        ok: true,
        flashcardId: result.card.id,
        message: result.duplicated
          ? `Este erro já possui um flashcard no baralho "${result.deck.name}".`
          : `Flashcard criado no baralho "${result.deck.name}".`,
      };
    },
  };
}

/**
 * Implementação concreta de DueFlashcardsQueuePort no composition root (zero ciclo com error-notebook).
 */
export function createDefaultDueFlashcardsQueuePort(
  storage: StoragePort = storageAdapter,
  clock: ClockPort = SYSTEM_FLASHCARDS_CLOCK,
): DueFlashcardsQueuePort {
  return {
    async listDueFlashcards({ accountId, civilDate }) {
      const [decks, listed, dailyLimit] = await Promise.all([
        listDecksUseCase({ storage, accountId }),
        listFlashcardsUseCase({ storage, clock, accountId, todayCivilDate: civilDate }),
        fetchSm2DailyLimit(storage, accountId),
      ]);

      const deckById = new Map<string, FlashcardDeck>();
      for (const deck of decks) {
        deckById.set(deck.id, deck);
      }

      const activeCards = listed.cards.filter((card) => deckById.has(card.deckId));
      const queue = selectFlashcardSessionQueue(activeCards, civilDate, dailyLimit);

      const items: DueFlashcardReviewItem[] = queue.map((card) => {
        const deck = deckById.get(card.deckId);
        return {
          id: card.id,
          deckId: card.deckId,
          ...(deck ? { deckTitle: deck.name } : {}),
          ...(card.subjectId ? { subjectId: card.subjectId } : {}),
          ...(card.topicId ? { topicId: card.topicId } : {}),
          front: card.front,
          back: card.back,
          dueDate: card.sm2.nextReviewDate,
        };
      });
      return items;
    },
    async gradeFlashcard({ accountId, flashcardId, quality, civilDate }) {
      const result = await reviewFlashcardUseCase({
        storage,
        clock,
        accountId,
        id: flashcardId,
        rating: quality,
        todayCivilDate: civilDate,
      });
      if (!result.ok) {
        throw new Error(result.error);
      }
      await emitGamificationXp({
        storage,
        clock,
        idGenerator: CRYPTO_FLASHCARDS_ID_GEN,
        accountId,
        xpInput: { source: 'flashcard_reviewed' },
        idempotencyKey: `xp:flashcard-review:${result.card.id}:${result.card.revision}`,
        referenceId: result.card.id,
      });
    },
  };
}

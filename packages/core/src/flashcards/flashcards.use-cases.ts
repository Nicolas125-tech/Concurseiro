import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import { getTodayCivilDate } from '../study-plan/study-plan.types';
import {
  DEFAULT_ERROR_DECK_DESCRIPTION,
  DEFAULT_ERROR_DECK_NAME,
  FLASHCARD_BACK_MAX_LENGTH,
  FLASHCARD_BACK_MIN_LENGTH,
  FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH,
  FLASHCARD_DECK_NAME_MAX_LENGTH,
  FLASHCARD_DECK_NAME_MIN_LENGTH,
  FLASHCARD_FRONT_MAX_LENGTH,
  FLASHCARD_FRONT_MIN_LENGTH,
  FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH,
  hasValidFlashcardCoreFields,
  isSm2Rating,
  isValidFlashcardDeckRecord,
  type Flashcard,
  type FlashcardDeck,
  type Sm2Rating,
} from './flashcards.types';
import { createInitialSm2State, normalizeSm2State, reviewCardSm2 } from './sm2';

export interface CreateDeckInput {
  readonly name: string;
  readonly description?: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
}

export type DeckMutationResult =
  | { readonly ok: true; readonly deck: FlashcardDeck }
  | { readonly ok: false; readonly error: string };

function validateDeckFields(fields: {
  readonly name: string;
  readonly description?: string;
}): string | null {
  const trimmedName = fields.name.trim();
  if (trimmedName.length < FLASHCARD_DECK_NAME_MIN_LENGTH) {
    return `O nome do baralho deve ter pelo menos ${FLASHCARD_DECK_NAME_MIN_LENGTH} caracteres.`;
  }
  if (trimmedName.length > FLASHCARD_DECK_NAME_MAX_LENGTH) {
    return `O nome do baralho deve ter no máximo ${FLASHCARD_DECK_NAME_MAX_LENGTH} caracteres.`;
  }
  if (
    fields.description !== undefined &&
    fields.description.trim().length > FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH
  ) {
    return `A descrição deve ter no máximo ${FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH} caracteres.`;
  }
  return null;
}

export async function createDeckUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly input: CreateDeckInput;
}): Promise<DeckMutationResult> {
  const { storage, clock, idGenerator, accountId, input } = params;
  const validationError = validateDeckFields(input);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const nowIso = clock.nowIso();
  const cleanDescription = input.description?.trim();
  const cleanSubjectId = input.subjectId?.trim();
  const cleanTopicId = input.topicId?.trim();

  const deck: FlashcardDeck = {
    id: idGenerator.generate(),
    accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    name: input.name.trim(),
    ...(cleanDescription ? { description: cleanDescription } : {}),
    ...(cleanSubjectId ? { subjectId: cleanSubjectId } : {}),
    ...(cleanTopicId ? { topicId: cleanTopicId } : {}),
  };

  const saved = await storage.put('flashcard_decks', deck);
  return { ok: true, deck: saved };
}

export interface UpdateDeckPatch {
  readonly name?: string;
  readonly description?: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
}

export async function updateDeckUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
  readonly patch: UpdateDeckPatch;
}): Promise<DeckMutationResult> {
  const { storage, clock, accountId, id, patch } = params;
  const existing = await storage.getById<EntityRecord>('flashcard_decks', accountId, id);
  if (!existing || !isValidFlashcardDeckRecord(existing)) {
    return { ok: false, error: 'Baralho não encontrado nesta conta.' };
  }

  const nextName = patch.name ?? existing.name;
  const nextDescription =
    patch.description !== undefined ? patch.description : existing.description;
  const validationError = validateDeckFields({
    name: nextName,
    ...(nextDescription !== undefined ? { description: nextDescription } : {}),
  });
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const cleanDescription = nextDescription?.trim();
  const cleanSubjectId =
    patch.subjectId !== undefined ? patch.subjectId.trim() : existing.subjectId;
  const cleanTopicId =
    patch.topicId !== undefined ? patch.topicId.trim() : existing.topicId;

  const updated: FlashcardDeck = {
    id: existing.id,
    accountId: existing.accountId,
    createdAt: existing.createdAt,
    updatedAt: clock.nowIso(),
    deletedAt: existing.deletedAt ?? null,
    revision: existing.revision + 1,
    name: nextName.trim(),
    ...(cleanDescription ? { description: cleanDescription } : {}),
    ...(cleanSubjectId ? { subjectId: cleanSubjectId } : {}),
    ...(cleanTopicId ? { topicId: cleanTopicId } : {}),
  };

  const saved = await storage.put('flashcard_decks', updated);
  return { ok: true, deck: saved };
}

export type DeleteDeckResult =
  | { readonly ok: true; readonly deletedCardsCount: number }
  | { readonly ok: false; readonly error: string };

export async function deleteDeckUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
}): Promise<DeleteDeckResult> {
  const { storage, clock, accountId, id } = params;
  const existing = await storage.getById<EntityRecord>('flashcard_decks', accountId, id);
  if (!existing) {
    return { ok: false, error: 'Baralho não encontrado nesta conta.' };
  }

  const nowIso = clock.nowIso();
  const allCards = await storage.list<EntityRecord>('flashcards', { accountId });
  let deletedCardsCount = 0;
  for (const card of allCards) {
    if (
      card &&
      typeof card === 'object' &&
      !card.deletedAt &&
      (card as { deckId?: unknown }).deckId === id
    ) {
      await storage.softDelete('flashcards', accountId, card.id, nowIso);
      deletedCardsCount += 1;
    }
  }

  await storage.softDelete('flashcard_decks', accountId, id, nowIso);
  return { ok: true, deletedCardsCount };
}

export async function listDecksUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
}): Promise<readonly FlashcardDeck[]> {
  const rows = await params.storage.list<EntityRecord>('flashcard_decks', {
    accountId: params.accountId,
  });
  const valid: FlashcardDeck[] = [];
  for (const row of rows) {
    if (isValidFlashcardDeckRecord(row) && row.accountId === params.accountId && !row.deletedAt) {
      valid.push(row);
    }
  }
  valid.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return valid;
}

export interface CreateCardInput {
  readonly deckId: EntityId;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly front: string;
  readonly back: string;
  readonly sourceErrorEntryId?: EntityId;
  readonly idempotencyKey?: string;
}

export type CreateCardResult =
  | { readonly ok: true; readonly card: Flashcard; readonly duplicated: boolean }
  | { readonly ok: false; readonly error: string };

function validateCardFields(fields: {
  readonly front: string;
  readonly back: string;
}): string | null {
  const trimmedFront = fields.front.trim();
  const trimmedBack = fields.back.trim();
  if (trimmedFront.length < FLASHCARD_FRONT_MIN_LENGTH) {
    return 'Preencha a frente do cartão antes de salvar.';
  }
  if (trimmedFront.length > FLASHCARD_FRONT_MAX_LENGTH) {
    return `A frente do cartão deve ter no máximo ${FLASHCARD_FRONT_MAX_LENGTH} caracteres.`;
  }
  if (trimmedBack.length < FLASHCARD_BACK_MIN_LENGTH) {
    return 'Preencha o verso do cartão antes de salvar.';
  }
  if (trimmedBack.length > FLASHCARD_BACK_MAX_LENGTH) {
    return `O verso do cartão deve ter no máximo ${FLASHCARD_BACK_MAX_LENGTH} caracteres.`;
  }
  return null;
}

export async function createCardUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly input: CreateCardInput;
}): Promise<CreateCardResult> {
  const { storage, clock, idGenerator, accountId, input } = params;
  const deckId = input.deckId.trim();
  if (!deckId) {
    return { ok: false, error: 'Selecione um baralho antes de salvar o cartão.' };
  }

  const fieldError = validateCardFields(input);
  if (fieldError) {
    return { ok: false, error: fieldError };
  }

  const deck = await storage.getById<EntityRecord>('flashcard_decks', accountId, deckId);
  if (!deck || !isValidFlashcardDeckRecord(deck)) {
    return { ok: false, error: 'Baralho selecionado não foi encontrado nesta conta.' };
  }

  const id = idGenerator.generate();
  const idempotencyKey = (input.idempotencyKey?.trim() || `manual:${id}`).slice(
    0,
    FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH,
  );
  const nowIso = clock.nowIso();
  const todayCivilDate = getTodayCivilDate(clock);
  const sm2 = createInitialSm2State(todayCivilDate);
  const cleanSubjectId = input.subjectId?.trim() || deck.subjectId;
  const cleanTopicId = input.topicId?.trim() || deck.topicId;
  const cleanSourceErrorId = input.sourceErrorEntryId?.trim();

  const card: Flashcard = {
    id,
    accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    deckId,
    ...(cleanSubjectId ? { subjectId: cleanSubjectId } : {}),
    ...(cleanTopicId ? { topicId: cleanTopicId } : {}),
    front: input.front.trim(),
    back: input.back.trim(),
    sm2,
    nextReviewDate: sm2.nextReviewDate,
    ...(cleanSourceErrorId ? { sourceErrorEntryId: cleanSourceErrorId } : {}),
    idempotencyKey,
  };

  // Deduplicação O(1) delegada ao índice composto &[accountId+idempotencyKey] do storage.
  const saved = await storage.put('flashcards', card);
  const duplicated = saved.id !== card.id;
  return { ok: true, card: saved, duplicated };
}

export interface UpdateCardPatch {
  readonly deckId?: EntityId;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly front?: string;
  readonly back?: string;
}

export type CardMutationResult =
  | { readonly ok: true; readonly card: Flashcard }
  | { readonly ok: false; readonly error: string };

export async function updateCardUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
  readonly patch: UpdateCardPatch;
}): Promise<CardMutationResult> {
  const { storage, clock, accountId, id, patch } = params;
  const existingRaw = await storage.getById<EntityRecord>('flashcards', accountId, id);
  if (!existingRaw || !hasValidFlashcardCoreFields(existingRaw)) {
    return { ok: false, error: 'Flashcard não encontrado nesta conta.' };
  }

  const nextDeckId = (patch.deckId ?? existingRaw.deckId).trim();
  const nextFront = patch.front ?? existingRaw.front;
  const nextBack = patch.back ?? existingRaw.back;
  const fieldError = validateCardFields({ front: nextFront, back: nextBack });
  if (fieldError) {
    return { ok: false, error: fieldError };
  }

  if (patch.deckId && patch.deckId !== existingRaw.deckId) {
    const deck = await storage.getById<EntityRecord>('flashcard_decks', accountId, nextDeckId);
    if (!deck || !isValidFlashcardDeckRecord(deck)) {
      return { ok: false, error: 'Baralho de destino não encontrado nesta conta.' };
    }
  }

  const todayCivilDate = getTodayCivilDate(clock);
  const { state: safeSm2 } = normalizeSm2State(existingRaw.sm2, todayCivilDate);
  const cleanSubjectId =
    patch.subjectId !== undefined ? patch.subjectId.trim() : existingRaw.subjectId;
  const cleanTopicId =
    patch.topicId !== undefined ? patch.topicId.trim() : existingRaw.topicId;

  const updated: Flashcard = {
    id: existingRaw.id,
    accountId: existingRaw.accountId,
    createdAt: existingRaw.createdAt,
    updatedAt: clock.nowIso(),
    deletedAt: existingRaw.deletedAt ?? null,
    revision: existingRaw.revision + 1,
    deckId: nextDeckId,
    ...(cleanSubjectId ? { subjectId: cleanSubjectId } : {}),
    ...(cleanTopicId ? { topicId: cleanTopicId } : {}),
    front: nextFront.trim(),
    back: nextBack.trim(),
    sm2: safeSm2,
    nextReviewDate: safeSm2.nextReviewDate,
    ...(existingRaw.sourceErrorEntryId
      ? { sourceErrorEntryId: existingRaw.sourceErrorEntryId }
      : {}),
    idempotencyKey: existingRaw.idempotencyKey,
  };

  const saved = await storage.put('flashcards', updated);
  return { ok: true, card: saved };
}

export async function deleteCardUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const { storage, clock, accountId, id } = params;
  const existing = await storage.getById<EntityRecord>('flashcards', accountId, id);
  if (!existing) {
    return { ok: false, error: 'Flashcard não encontrado nesta conta.' };
  }
  await storage.softDelete('flashcards', accountId, id, clock.nowIso());
  return { ok: true };
}

export interface ListFlashcardsResult {
  readonly cards: readonly Flashcard[];
  readonly normalizedCount: number;
  readonly corruptedCount: number;
}

export async function listFlashcardsUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly deckId?: EntityId;
  readonly todayCivilDate?: string;
}): Promise<ListFlashcardsResult> {
  const { storage, clock, accountId, deckId } = params;
  const fallbackDate = params.todayCivilDate ?? getTodayCivilDate(clock);
  const rawRows = await storage.list<EntityRecord>('flashcards', { accountId });

  const cards: Flashcard[] = [];
  let normalizedCount = 0;
  let corruptedCount = 0;

  for (const row of rawRows) {
    if (row && typeof row === 'object' && row.deletedAt) {
      continue;
    }
    if (!hasValidFlashcardCoreFields(row) || row.accountId !== accountId) {
      corruptedCount += 1;
      continue;
    }
    if (deckId && row.deckId !== deckId) {
      continue;
    }
    const { state: safeSm2, wasNormalized } = normalizeSm2State(row.sm2, fallbackDate);
    if (wasNormalized) {
      normalizedCount += 1;
    }
    const normalizedCard: Flashcard = {
      id: row.id,
      accountId: row.accountId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt ?? null,
      revision: row.revision,
      deckId: row.deckId,
      ...(row.subjectId ? { subjectId: row.subjectId } : {}),
      ...(row.topicId ? { topicId: row.topicId } : {}),
      front: row.front.trim(),
      back: row.back.trim(),
      sm2: safeSm2,
      nextReviewDate: safeSm2.nextReviewDate,
      ...(row.sourceErrorEntryId ? { sourceErrorEntryId: row.sourceErrorEntryId } : {}),
      idempotencyKey: row.idempotencyKey,
    };
    cards.push(normalizedCard);
  }

  cards.sort((a, b) => {
    const byDate = a.sm2.nextReviewDate.localeCompare(b.sm2.nextReviewDate);
    return byDate !== 0 ? byDate : a.createdAt.localeCompare(b.createdAt);
  });

  return { cards, normalizedCount, corruptedCount };
}

export async function reviewFlashcardUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
  readonly rating: Sm2Rating;
  readonly todayCivilDate?: string;
}): Promise<CardMutationResult> {
  const { storage, clock, accountId, id, rating } = params;
  if (!isSm2Rating(rating)) {
    return { ok: false, error: 'Avaliação SM-2 inválida.' };
  }

  const existingRaw = await storage.getById<EntityRecord>('flashcards', accountId, id);
  if (!existingRaw || !hasValidFlashcardCoreFields(existingRaw)) {
    return { ok: false, error: 'Flashcard não encontrado nesta conta.' };
  }

  const todayCivilDate = params.todayCivilDate ?? getTodayCivilDate(clock);
  const nowIso = clock.nowIso();
  const { state: safeSm2 } = normalizeSm2State(existingRaw.sm2, todayCivilDate);
  const nextSm2 = reviewCardSm2(safeSm2, rating, todayCivilDate, nowIso);

  const updated: Flashcard = {
    id: existingRaw.id,
    accountId: existingRaw.accountId,
    createdAt: existingRaw.createdAt,
    updatedAt: nowIso,
    deletedAt: existingRaw.deletedAt ?? null,
    revision: existingRaw.revision + 1,
    deckId: existingRaw.deckId,
    ...(existingRaw.subjectId ? { subjectId: existingRaw.subjectId } : {}),
    ...(existingRaw.topicId ? { topicId: existingRaw.topicId } : {}),
    front: existingRaw.front.trim(),
    back: existingRaw.back.trim(),
    sm2: nextSm2,
    nextReviewDate: nextSm2.nextReviewDate,
    ...(existingRaw.sourceErrorEntryId
      ? { sourceErrorEntryId: existingRaw.sourceErrorEntryId }
      : {}),
    idempotencyKey: existingRaw.idempotencyKey,
  };

  const saved = await storage.put('flashcards', updated);
  return { ok: true, card: saved };
}

export type CreateFlashcardFromErrorResult =
  | {
      readonly ok: true;
      readonly card: Flashcard;
      readonly deck: FlashcardDeck;
      readonly duplicated: boolean;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Cria um flashcard idempotente a partir de um erro externo sem importar error-notebook.
 * A deduplicação usa exclusivamente [accountId+idempotencyKey] = "err:<sourceErrorEntryId>".
 */
export async function createFlashcardFromErrorUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly sourceErrorEntryId: EntityId;
  readonly front: string;
  readonly back: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly deckName?: string;
}): Promise<CreateFlashcardFromErrorResult> {
  const { storage, clock, idGenerator, accountId, sourceErrorEntryId } = params;
  const cleanSourceId = sourceErrorEntryId.trim();
  if (!cleanSourceId) {
    return { ok: false, error: 'Identificador do erro inválido.' };
  }

  const decks = await listDecksUseCase({ storage, accountId });
  const preferredName = params.deckName?.trim() || DEFAULT_ERROR_DECK_NAME;
  let targetDeck =
    (params.subjectId
      ? decks.find((d) => d.subjectId === params.subjectId && d.name === preferredName)
      : undefined) ??
    decks.find((d) => d.name.toLowerCase() === preferredName.toLowerCase()) ??
    (params.subjectId ? decks.find((d) => d.subjectId === params.subjectId) : undefined);

  if (!targetDeck) {
    const createdDeck = await createDeckUseCase({
      storage,
      clock,
      idGenerator,
      accountId,
      input: {
        name: preferredName,
        description: DEFAULT_ERROR_DECK_DESCRIPTION,
        ...(params.subjectId ? { subjectId: params.subjectId } : {}),
      },
    });
    if (!createdDeck.ok) {
      return createdDeck;
    }
    targetDeck = createdDeck.deck;
  }

  const safeFront = params.front.trim().slice(0, FLASHCARD_FRONT_MAX_LENGTH);
  const safeBack = (params.back.trim() || 'Revise este ponto no tópico vinculado.').slice(
    0,
    FLASHCARD_BACK_MAX_LENGTH,
  );
  const idempotencyKey = `err:${cleanSourceId}`.slice(0, FLASHCARD_IDEMPOTENCY_KEY_MAX_LENGTH);

  const createdCard = await createCardUseCase({
    storage,
    clock,
    idGenerator,
    accountId,
    input: {
      deckId: targetDeck.id,
      ...(params.subjectId ? { subjectId: params.subjectId } : {}),
      ...(params.topicId ? { topicId: params.topicId } : {}),
      front: safeFront,
      back: safeBack,
      sourceErrorEntryId: cleanSourceId,
      idempotencyKey,
    },
  });
  if (!createdCard.ok) {
    return createdCard;
  }

  return {
    ok: true,
    card: createdCard.card,
    deck: targetDeck,
    duplicated: createdCard.duplicated,
  };
}

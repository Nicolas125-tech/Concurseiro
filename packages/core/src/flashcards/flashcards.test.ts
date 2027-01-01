import { describe, expect, it } from 'vitest';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  IsoTimestamp,
  StoragePort,
  StorageQueryOptions,
} from '../ports';
import {
  DEFAULT_SM2_DAILY_LIMIT,
  SM2_INITIAL_EASE_FACTOR,
  SM2_MIN_EASE_FACTOR,
  createCardUseCase,
  createDeckUseCase,
  createFlashcardFromErrorUseCase,
  createInitialSm2State,
  deleteCardUseCase,
  deleteDeckUseCase,
  listDecksUseCase,
  listFlashcardsUseCase,
  normalizeSm2State,
  reviewCardSm2,
  reviewFlashcardUseCase,
  selectFlashcardSessionQueue,
  updateCardUseCase,
  updateDeckUseCase,
  type Flashcard,
} from './index';

function makeFakeStorage(): StoragePort {
  const tables = new Map<string, Map<string, EntityRecord>>();

  function getTable(collection: string): Map<string, EntityRecord> {
    let table = tables.get(collection);
    if (!table) {
      table = new Map();
      tables.set(collection, table);
    }
    return table;
  }

  return {
    async getById<T extends EntityRecord>(collection: string, accountId: AccountId, id: EntityId) {
      const rec = getTable(collection).get(id);
      if (!rec || rec.accountId !== accountId || rec.deletedAt) {
        return null;
      }
      return { ...rec } as T;
    },
    async list<T extends EntityRecord>(collection: string, options: StorageQueryOptions) {
      const out: T[] = [];
      for (const rec of getTable(collection).values()) {
        if (rec.accountId !== options.accountId) continue;
        if (!options.includeDeleted && rec.deletedAt) continue;
        out.push({ ...rec } as T);
      }
      return out;
    },
    async put<T extends EntityRecord>(collection: string, record: T) {
      const table = getTable(collection);
      if (collection === 'flashcards' && 'idempotencyKey' in record) {
        const key = (record as { idempotencyKey?: unknown }).idempotencyKey;
        if (typeof key === 'string' && key.length > 0) {
          for (const existing of table.values()) {
            if (
              existing.accountId === record.accountId &&
              (existing as { idempotencyKey?: unknown }).idempotencyKey === key &&
              existing.id !== record.id
            ) {
              return { ...existing } as T;
            }
          }
        }
      }
      const copy = { ...record };
      table.set(copy.id, copy);
      return { ...copy };
    },
    async putMany<T extends EntityRecord>(collection: string, records: readonly T[]) {
      const out: T[] = [];
      for (const r of records) {
        out.push(await this.put(collection, r));
      }
      return out;
    },
    async softDelete(collection: string, accountId: AccountId, id: EntityId, deletedAt: IsoTimestamp) {
      const table = getTable(collection);
      const rec = table.get(id);
      if (!rec || rec.accountId !== accountId) return;
      table.set(id, { ...rec, deletedAt, updatedAt: deletedAt, revision: rec.revision + 1 });
    },
    async enqueueOutbox() {},
    async listPendingOutbox() {
      return [];
    },
    async markOutboxStatus() {},
    async getAppliedMigrations() {
      return [];
    },
    async clearAccountData(accountId: AccountId) {
      for (const table of tables.values()) {
        for (const [id, rec] of table.entries()) {
          if (rec.accountId === accountId) {
            table.delete(id);
          }
        }
      }
    },
    async close() {},
  };
}

function makeHarness(nowIso = '2027-01-10T12:00:00.000Z') {
  let seq = 0;
  let currentIso = nowIso;
  const storage = makeFakeStorage();
  const clock: ClockPort = {
    nowMs: () => Date.parse(currentIso),
    nowIso: () => currentIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `fc-test-${seq}`;
    },
  };
  return {
    storage,
    clock,
    idGenerator,
    setNowIso: (nextIso: string) => {
      currentIso = nextIso;
    },
  };
}

function makeCard(overrides: Partial<Flashcard> = {}): Flashcard {
  const sm2 = overrides.sm2 ?? createInitialSm2State('2027-01-10');
  return {
    id: 'card-1',
    accountId: 'local',
    createdAt: '2027-01-10T10:00:00.000Z',
    updatedAt: '2027-01-10T10:00:00.000Z',
    deletedAt: null,
    revision: 1,
    deckId: 'deck-1',
    front: 'O que significa autoexecutoriedade?',
    back: 'Possibilidade de executar o ato diretamente sem ordem judicial.',
    sm2,
    nextReviewDate: overrides.nextReviewDate ?? sm2.nextReviewDate,
    idempotencyKey: 'manual:card-1',
    ...overrides,
  };
}

describe('SM-2 algorithm (pure & deterministic UTC)', () => {
  it('calcula as 4 avaliações exatas para cartão novo', () => {
    const initial = createInitialSm2State('2027-01-10');
    expect(initial).toEqual({
      repetitions: 0,
      intervalDays: 0,
      easeFactor: SM2_INITIAL_EASE_FACTOR,
      nextReviewDate: '2027-01-10',
    });

    const again = reviewCardSm2(initial, 'again', '2027-01-10');
    expect(again.repetitions).toBe(0);
    expect(again.intervalDays).toBe(1);
    expect(again.nextReviewDate).toBe('2027-01-11');
    expect(again.easeFactor).toBeLessThan(2.5);
    expect(again.easeFactor).toBeGreaterThanOrEqual(SM2_MIN_EASE_FACTOR);

    const hard = reviewCardSm2(initial, 'hard', '2027-01-10');
    expect(hard.repetitions).toBe(1);
    expect(hard.intervalDays).toBe(1);
    expect(hard.nextReviewDate).toBe('2027-01-11');
    expect(hard.easeFactor).toBeGreaterThanOrEqual(SM2_MIN_EASE_FACTOR);

    const good = reviewCardSm2(initial, 'good', '2027-01-10');
    expect(good.repetitions).toBe(1);
    expect(good.intervalDays).toBe(1);
    expect(good.nextReviewDate).toBe('2027-01-11');
    expect(good.easeFactor).toBe(2.5);

    const easy = reviewCardSm2(initial, 'easy', '2027-01-10');
    expect(easy.repetitions).toBe(1);
    expect(easy.intervalDays).toBe(4);
    expect(easy.nextReviewDate).toBe('2027-01-14');
    expect(easy.easeFactor).toBeGreaterThan(2.5);
  });

  it('evolui cartão com 1 repetição para 6d em good e cartão maduro para 15d em good / 1d em again', () => {
    const rep1 = {
      repetitions: 1,
      intervalDays: 1,
      easeFactor: 2.5,
      nextReviewDate: '2027-01-11',
      lastReviewedAt: '2027-01-10T12:00:00.000Z',
    };
    const afterGood = reviewCardSm2(rep1, 'good', '2027-01-11');
    expect(afterGood.repetitions).toBe(2);
    expect(afterGood.intervalDays).toBe(6);
    expect(afterGood.nextReviewDate).toBe('2027-01-17');

    const mature = {
      repetitions: 2,
      intervalDays: 6,
      easeFactor: 2.5,
      nextReviewDate: '2027-01-17',
      lastReviewedAt: '2027-01-11T12:00:00.000Z',
    };
    const matureGood = reviewCardSm2(mature, 'good', '2027-01-17');
    expect(matureGood.repetitions).toBe(3);
    expect(matureGood.intervalDays).toBe(15);
    expect(matureGood.nextReviewDate).toBe('2027-02-01');

    const matureHard = reviewCardSm2(mature, 'hard', '2027-01-17');
    expect(matureHard.intervalDays).toBe(Math.max(1, Math.round(6 * 1.2)));
    expect(matureHard.nextReviewDate).toBe('2027-01-24');

    const matureEasy = reviewCardSm2(mature, 'easy', '2027-01-17');
    expect(matureEasy.intervalDays).toBe(Math.round(6 * 2.5 * 1.3));
    expect(matureEasy.easeFactor).toBeGreaterThan(2.5);

    const matureAgain = reviewCardSm2(mature, 'again', '2027-01-17');
    expect(matureAgain.repetitions).toBe(0);
    expect(matureAgain.intervalDays).toBe(1);
    expect(matureAgain.nextReviewDate).toBe('2027-01-18');
  });

  it('nunca reduz easeFactor abaixo do piso 1.30 após várias avaliações again', () => {
    let state = createInitialSm2State('2027-01-10');
    for (let i = 0; i < 15; i += 1) {
      state = reviewCardSm2(state, 'again', state.nextReviewDate);
    }
    expect(state.easeFactor).toBe(SM2_MIN_EASE_FACTOR);
    expect(Number.isFinite(state.easeFactor)).toBe(true);
    expect(state.repetitions).toBe(0);
    expect(state.intervalDays).toBe(1);
  });

  it('normaliza defensivamente estado sm2 corrompido ou com NaN restaurando ef=2.5, rep=0, interval=0', () => {
    const nanCase = normalizeSm2State(
      { repetitions: Number.NaN, intervalDays: -4, easeFactor: Number.NaN, nextReviewDate: 'invalida' },
      '2027-01-10',
    );
    expect(nanCase.wasNormalized).toBe(true);
    expect(nanCase.state).toEqual({
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      nextReviewDate: '2027-01-10',
    });

    const lowEf = normalizeSm2State(
      { repetitions: 3, intervalDays: 10, easeFactor: 0.4, nextReviewDate: '2027-01-10' },
      '2027-01-10',
    );
    expect(lowEf.wasNormalized).toBe(true);
    expect(lowEf.state.easeFactor).toBe(2.5);
    expect(lowEf.state.repetitions).toBe(0);
    expect(lowEf.state.intervalDays).toBe(0);

    const nullState = normalizeSm2State(null, '2027-01-10');
    expect(nullState.wasNormalized).toBe(true);
    expect(nullState.state.easeFactor).toBe(2.5);
  });

  it('selectFlashcardSessionQueue exclui futuros e respeita sm2DailyLimit para cartões novos', () => {
    const dueLate = makeCard({
      id: 'due-late',
      sm2: {
        repetitions: 1,
        intervalDays: 1,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-08',
        lastReviewedAt: '2027-01-07T10:00:00.000Z',
      },
      nextReviewDate: '2027-01-08',
    });
    const dueToday = makeCard({
      id: 'due-today',
      sm2: {
        repetitions: 2,
        intervalDays: 6,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-10',
        lastReviewedAt: '2027-01-04T10:00:00.000Z',
      },
      nextReviewDate: '2027-01-10',
    });
    const futureCard = makeCard({
      id: 'future',
      sm2: {
        repetitions: 2,
        intervalDays: 6,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-15',
        lastReviewedAt: '2027-01-09T10:00:00.000Z',
      },
      nextReviewDate: '2027-01-15',
    });
    const newCards = [1, 2, 3, 4].map((n) =>
      makeCard({
        id: `new-${n}`,
        createdAt: `2027-01-10T0${n}:00:00.000Z`,
        sm2: createInitialSm2State('2027-01-10'),
      }),
    );

    expect(DEFAULT_SM2_DAILY_LIMIT).toBe(20);
    const queue = selectFlashcardSessionQueue(
      [futureCard, ...newCards, dueToday, dueLate],
      '2027-01-10',
      2,
    );
    expect(queue.map((card) => card.id)).toEqual(['due-late', 'due-today', 'new-1', 'new-2']);

    const zeroNewQueue = selectFlashcardSessionQueue(
      [futureCard, ...newCards, dueToday],
      '2027-01-10',
      0,
    );
    expect(zeroNewQueue.map((card) => card.id)).toEqual(['due-today']);
  });
});

describe('flashcards use cases (CRUD, idempotency, isolation, conversion)', () => {
  it('gerencia CRUD de baralhos e cartões com exclusão em cascata opcional', async () => {
    const h = makeHarness();

    const badDeck = await createDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { name: 'a' },
    });
    expect(badDeck.ok).toBe(false);

    const createdDeck = await createDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { name: 'Direito Administrativo', description: 'Atos e poderes', subjectId: 'subj-adm' },
    });
    expect(createdDeck.ok).toBe(true);
    if (!createdDeck.ok) return;

    const updatedDeck = await updateDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: createdDeck.deck.id,
      patch: { name: 'Direito Adm — Atos' },
    });
    expect(updatedDeck.ok && updatedDeck.deck.name).toBe('Direito Adm — Atos');

    const badCard = await createCardUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { deckId: createdDeck.deck.id, front: '   ', back: 'Verso' },
    });
    expect(badCard.ok).toBe(false);

    const card1 = await createCardUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { deckId: createdDeck.deck.id, front: 'Frente 1', back: 'Verso 1' },
    });
    expect(card1.ok).toBe(true);
    if (!card1.ok) return;

    const cardUpdated = await updateCardUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: card1.card.id,
      patch: { front: 'Frente 1 editada' },
    });
    expect(cardUpdated.ok && cardUpdated.card.front).toBe('Frente 1 editada');

    const reviewed = await reviewFlashcardUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: card1.card.id,
      rating: 'easy',
    });
    expect(reviewed.ok).toBe(true);
    if (reviewed.ok) {
      expect(reviewed.card.sm2.intervalDays).toBe(4);
      expect(reviewed.card.nextReviewDate).toBe('2027-01-14');
    }

    const delCard = await deleteCardUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: card1.card.id,
    });
    expect(delCard.ok).toBe(true);
    expect((await listFlashcardsUseCase({ storage: h.storage, clock: h.clock, accountId: 'local' })).cards).toHaveLength(0);

    await createCardUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { deckId: createdDeck.deck.id, front: 'Frente 2', back: 'Verso 2' },
    });

    const delDeck = await deleteDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: createdDeck.deck.id,
    });
    expect(delDeck.ok && delDeck.deletedCardsCount).toBe(1);
    expect(await listDecksUseCase({ storage: h.storage, accountId: 'local' })).toHaveLength(0);
    expect((await listFlashcardsUseCase({ storage: h.storage, clock: h.clock, accountId: 'local' })).cards).toHaveLength(0);
  });

  it('isola contas local vs acc-2 e deduplica conversão erro -> flashcard por [accountId+idempotencyKey]', async () => {
    const h = makeHarness();

    const first = await createFlashcardFromErrorUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      sourceErrorEntryId: 'err-100',
      front: 'Diferença entre anulação e revogação.',
      back: 'Anulação = ilegalidade (ex tunc); revogação = mérito (ex nunc).',
      subjectId: 'subj-adm',
      topicId: 'top-atos',
    });
    const dup = await createFlashcardFromErrorUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      sourceErrorEntryId: 'err-100',
      front: 'Texto diferente com mesmo erro',
      back: 'Verso diferente',
    });
    const otherAccount = await createFlashcardFromErrorUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'acc-2',
      sourceErrorEntryId: 'err-100',
      front: 'Mesmo erro em outra conta.',
      back: 'Isolado por accountId.',
    });

    expect(first.ok).toBe(true);
    expect(dup.ok).toBe(true);
    expect(otherAccount.ok).toBe(true);
    if (first.ok && dup.ok && otherAccount.ok) {
      expect(dup.duplicated).toBe(true);
      expect(dup.card.id).toBe(first.card.id);
      expect(otherAccount.duplicated).toBe(false);
      expect(otherAccount.card.id).not.toBe(first.card.id);
    }

    expect((await listFlashcardsUseCase({ storage: h.storage, clock: h.clock, accountId: 'local' })).cards).toHaveLength(1);
    expect((await listFlashcardsUseCase({ storage: h.storage, clock: h.clock, accountId: 'acc-2' })).cards).toHaveLength(1);
    expect(await listDecksUseCase({ storage: h.storage, accountId: 'local' })).toHaveLength(1);
    expect(await listDecksUseCase({ storage: h.storage, accountId: 'acc-2' })).toHaveLength(1);
  });

  it('normaliza cartão com sm2 inválido ao listar e preserva outros cartões válidos', async () => {
    const h = makeHarness('2027-01-10T12:00:00.000Z');
    const deck = await createDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { name: 'Constitucional' },
    });
    if (!deck.ok) throw new Error('deck failed');

    await h.storage.put('flashcards', {
      id: 'fc-bad-sm2',
      accountId: 'local',
      createdAt: '2027-01-09T10:00:00.000Z',
      updatedAt: '2027-01-09T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      deckId: deck.deck.id,
      front: 'Cartão recuperável',
      back: 'Resposta segura',
      sm2: {
        repetitions: -3,
        intervalDays: Number.NaN,
        easeFactor: 0.1,
        nextReviewDate: 'invalida',
      },
      nextReviewDate: 'invalida',
      idempotencyKey: 'bad-sm2:1',
    });

    const listed = await listFlashcardsUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
    });
    expect(listed.normalizedCount).toBe(1);
    expect(listed.corruptedCount).toBe(0);
    expect(listed.cards).toHaveLength(1);
    expect(listed.cards[0]?.sm2).toEqual({
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      nextReviewDate: '2027-01-10',
    });
  });
});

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
  advanceErrorSchedule,
  buildUnifiedReviewQueue,
  convertErrorToFlashcardUseCase,
  createErrorEntryUseCase,
  createErrorNotebookDueReviewsPort,
  detectTopicsNeedingReinforcement,
  importWrongQuestionsToNotebookUseCase,
  listErrorEntriesUseCase,
  reviewErrorEntryUseCase,
  type DueFlashcardReviewItem,
  type ErrorEntry,
  type ErrorToFlashcardPort,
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
      if (collection === 'error_entries' && 'idempotencyKey' in record) {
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
      return `err-test-${seq}`;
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

function makeError(overrides: Partial<ErrorEntry> = {}): ErrorEntry {
  return {
    id: 'e-1',
    accountId: 'local',
    createdAt: '2027-01-09T10:00:00.000Z',
    updatedAt: '2027-01-09T10:00:00.000Z',
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    topicId: 'top-atos',
    promptSummary: 'Diferença entre anulação e revogação dos atos administrativos.',
    reason: 'theory_gap',
    status: 'active',
    cadenceStep: 0,
    consecutiveHits: 0,
    nextReviewDate: '2027-01-10',
    idempotencyKey: 'manual:e-1',
    ...overrides,
  };
}

describe('error-notebook (pure schedule & reinforcement)', () => {
  it('avança cadência 1/3/7d e gradua automaticamente ao atingir 3 acertos seguidos', () => {
    const initial = makeError({
      cadenceStep: 0,
      consecutiveHits: 0,
      status: 'active',
      nextReviewDate: '2027-01-10',
    });

    const hit1 = advanceErrorSchedule(initial, true, '2027-01-10');
    expect(hit1.consecutiveHits).toBe(1);
    expect(hit1.cadenceStep).toBe(1);
    expect(hit1.status).toBe('active');
    expect(hit1.nextReviewDate).toBe('2027-01-13'); // +3d

    const hit2 = advanceErrorSchedule({ ...initial, ...hit1 }, true, '2027-01-13');
    expect(hit2.consecutiveHits).toBe(2);
    expect(hit2.cadenceStep).toBe(2);
    expect(hit2.status).toBe('active');
    expect(hit2.nextReviewDate).toBe('2027-01-20'); // +7d

    const hit3 = advanceErrorSchedule({ ...initial, ...hit2 }, true, '2027-01-20');
    expect(hit3.consecutiveHits).toBe(3);
    expect(hit3.status).toBe('graduated');
  });

  it('reseta acertos consecutivos para 0 e agenda +1d ao errar no passo 2', () => {
    const step2 = makeError({
      cadenceStep: 2,
      consecutiveHits: 2,
      status: 'active',
      nextReviewDate: '2027-01-20',
    });

    const miss = advanceErrorSchedule(step2, false, '2027-01-20');
    expect(miss.consecutiveHits).toBe(0);
    expect(miss.cadenceStep).toBe(0);
    expect(miss.status).toBe('active');
    expect(miss.nextReviewDate).toBe('2027-01-21'); // +1d
  });

  it('detecta reforço apenas com >= 3 erros recentes dentro de 14 dias civis', () => {
    const twoRecent = [
      makeError({ id: 'a1', topicId: 'top-2', createdAt: '2027-01-09T09:00:00.000Z' }),
      makeError({ id: 'a2', topicId: 'top-2', createdAt: '2027-01-10T09:00:00.000Z' }),
    ];
    expect(detectTopicsNeedingReinforcement(twoRecent, '2027-01-10')).toEqual([]);

    const threeRecent = [
      makeError({ id: 'b1', topicId: 'top-atos', subjectId: 'subj-adm', createdAt: '2026-12-27T00:00:00.000Z' }), // exatamente 14d atrás
      makeError({ id: 'b2', topicId: 'top-atos', subjectId: 'subj-adm', createdAt: '2027-01-05T12:00:00.000Z' }),
      makeError({ id: 'b3', topicId: 'top-atos', subjectId: 'subj-adm', createdAt: '2027-01-10T08:00:00.000Z' }),
    ];
    expect(detectTopicsNeedingReinforcement(threeRecent, '2027-01-10')).toEqual([
      {
        topicId: 'top-atos',
        subjectId: 'subj-adm',
        recentErrorCount: 3,
        targetRoute: '/estudar/aprender?topicId=top-atos',
      },
    ]);

    const threeOld = [
      makeError({ id: 'c1', topicId: 'top-old', createdAt: '2026-12-26T23:59:59.000Z' }), // 15d atrás (> 14d)
      makeError({ id: 'c2', topicId: 'top-old', createdAt: '2026-12-20T12:00:00.000Z' }),
      makeError({ id: 'c3', topicId: 'top-old', createdAt: '2026-12-10T12:00:00.000Z' }),
    ];
    expect(detectTopicsNeedingReinforcement(threeOld, '2027-01-10')).toEqual([]);
  });

  it('buildUnifiedReviewQueue mescla erros e flashcards vencidos em ordem determinística e ignora concluídos ou futuros', () => {
    const dueErrors: ErrorEntry[] = [
      makeError({ id: 'e-grad', status: 'graduated', nextReviewDate: '2027-01-08' }),
      makeError({ id: 'e-future', status: 'active', nextReviewDate: '2027-01-12' }),
      makeError({ id: 'e-late', status: 'active', nextReviewDate: '2027-01-08' }),
      makeError({ id: 'e-today', status: 'active', nextReviewDate: '2027-01-10' }),
    ];
    const dueFlashcards: DueFlashcardReviewItem[] = [
      {
        id: 'fc-future',
        deckId: 'd-1',
        front: 'Frente futura',
        back: 'Verso futuro',
        dueDate: '2027-01-11',
      },
      {
        id: 'fc-late',
        deckId: 'd-1',
        front: 'Frente atrasada',
        back: 'Verso atrasado',
        dueDate: '2027-01-08',
      },
      {
        id: 'fc-today',
        deckId: 'd-1',
        front: 'Frente hoje',
        back: 'Verso hoje',
        dueDate: '2027-01-10',
      },
    ];

    const queue = buildUnifiedReviewQueue({
      dueErrors,
      dueFlashcards,
      civilDate: '2027-01-10',
    });

    expect(queue.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'error:e-late',
      'flashcard:fc-late',
      'error:e-today',
      'flashcard:fc-today',
    ]);
  });
});

describe('error-notebook (use cases & ports)', () => {
  it('rejeita motivo inválido e anotação > 1000 chars', async () => {
    const h = makeHarness();
    const invalidReason = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        subjectId: 'subj-1',
        topicId: 'top-1',
        promptSummary: 'Resumo válido de teste.',
        reason: 'motivo_inexistente' as unknown as ErrorEntry['reason'],
      },
    });
    expect(invalidReason.ok).toBe(false);

    const tooLongNote = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        subjectId: 'subj-1',
        topicId: 'top-1',
        promptSummary: 'Resumo válido de teste.',
        reason: 'exam_trap',
        note: 'a'.repeat(1001),
      },
    });
    expect(tooLongNote.ok).toBe(false);
  });

  it('deduplica por [accountId+idempotencyKey] isolando contas local e acc-2', async () => {
    const h = makeHarness();
    const first = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        promptSummary: 'Confundi anulação com revogação.',
        reason: 'interpretation',
        idempotencyKey: 'shared-idem-key',
      },
    });
    const dup = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        promptSummary: 'Outro resumo com mesma chave.',
        reason: 'lack_of_attention',
        idempotencyKey: 'shared-idem-key',
      },
    });
    const otherAccount = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'acc-2',
      input: {
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        promptSummary: 'Mesma chave em outra conta.',
        reason: 'time_management',
        idempotencyKey: 'shared-idem-key',
      },
    });

    expect(first.ok).toBe(true);
    expect(dup.ok).toBe(true);
    expect(otherAccount.ok).toBe(true);
    if (first.ok && dup.ok && otherAccount.ok) {
      expect(dup.duplicated).toBe(true);
      expect(dup.entry.id).toBe(first.entry.id);
      expect(otherAccount.duplicated).toBe(false);
      expect(otherAccount.entry.id).not.toBe(first.entry.id);
    }

    expect((await listErrorEntriesUseCase({ storage: h.storage, clock: h.clock, accountId: 'local' })).entries).toHaveLength(1);
    expect((await listErrorEntriesUseCase({ storage: h.storage, clock: h.clock, accountId: 'acc-2' })).entries).toHaveLength(1);
  });

  it('ciclo completo via reviewErrorEntryUseCase retira o erro da fila vencida após 3 acertos seguidos', async () => {
    const h = makeHarness('2027-01-10T10:00:00.000Z');
    const created = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        promptSummary: 'Erro inicial de competência administrativa.',
        reason: 'theory_gap',
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.entry.nextReviewDate).toBe('2027-01-11');

    const duePort = createErrorNotebookDueReviewsPort(h.storage);
    expect(await duePort.getDueCount({ accountId: 'local', examProfileId: 'e1', civilDate: '2027-01-10' })).toBe(0);
    expect(await duePort.getDueCount({ accountId: 'local', examProfileId: 'e1', civilDate: '2027-01-11' })).toBe(1);

    h.setNowIso('2027-01-11T10:00:00.000Z');
    const r1 = await reviewErrorEntryUseCase({ storage: h.storage, clock: h.clock, accountId: 'local', id: created.entry.id, hit: true });
    expect(r1.ok && r1.entry.nextReviewDate).toBe('2027-01-14');

    h.setNowIso('2027-01-14T10:00:00.000Z');
    const r2 = await reviewErrorEntryUseCase({ storage: h.storage, clock: h.clock, accountId: 'local', id: created.entry.id, hit: true });
    expect(r2.ok && r2.entry.nextReviewDate).toBe('2027-01-21');

    h.setNowIso('2027-01-21T10:00:00.000Z');
    const r3 = await reviewErrorEntryUseCase({ storage: h.storage, clock: h.clock, accountId: 'local', id: created.entry.id, hit: true });
    expect(r3.ok && r3.entry.status).toBe('graduated');
    expect(await duePort.getDueCount({ accountId: 'local', examProfileId: 'e1', civilDate: '2027-01-22' })).toBe(0);
  });

  it('ignora registros corrompidos em listErrorEntriesUseCase e trata rejeição da ErrorToFlashcardPort sem quebrar', async () => {
    const h = makeHarness();
    await h.storage.put('error_entries', {
      id: 'corrupt-1',
      accountId: 'local',
      createdAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:00:00.000Z',
      deletedAt: null,
      revision: 1,
      subjectId: 's1',
      topicId: 't1',
      promptSummary: 'x', // inválido (< 3 chars)
      reason: 'invalid_reason',
      status: 'active',
      cadenceStep: 99,
      consecutiveHits: -1,
      nextReviewDate: 'data-ruim',
      idempotencyKey: 'corrupt:1',
    });

    const created = await createErrorEntryUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: {
        subjectId: 'subj-1',
        topicId: 'top-1',
        promptSummary: 'Resumo válido que permanece acessível.',
        reason: 'exam_trap',
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const listed = await listErrorEntriesUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
    });
    expect(listed.corruptedCount).toBe(1);
    expect(listed.entries).toHaveLength(1);

    const failingPort: ErrorToFlashcardPort = {
      convertFromError: async () => {
        throw new Error('Falha ao conectar baralhos.');
      },
    };
    const convFail = await convertErrorToFlashcardUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: created.entry.id,
      port: failingPort,
    });
    expect(convFail.ok).toBe(false);

    const okPort: ErrorToFlashcardPort = {
      convertFromError: async () => ({
        ok: true,
        flashcardId: 'fc-generated-1',
        message: 'Flashcard criado com sucesso.',
      }),
    };
    const convOk = await convertErrorToFlashcardUseCase({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      id: created.entry.id,
      port: okPort,
    });
    expect(convOk.ok).toBe(true);
    if (convOk.ok) {
      expect(convOk.flashcardId).toBe('fc-generated-1');
    }
  });

  it('importWrongQuestionsToNotebookUseCase importa sem duplicatas por conta', async () => {
    const h = makeHarness();
    const res1 = await importWrongQuestionsToNotebookUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      examProfileId: 'exam-pf',
      items: [
        {
          questionId: 'q-1',
          subjectId: 'subj-adm',
          topicId: 'top-atos',
          promptSummary: 'Autotutela permite anular atos ilegais.',
          expectedAnswerSummary: 'Certo',
          sourceRef: 'mock:run-1',
        },
        {
          questionId: 'q-2',
          subjectId: 'subj-con',
          topicId: 'top-dir',
          promptSummary: 'Direito à vida admite pena de morte em paz.',
          expectedAnswerSummary: 'Errado',
          sourceRef: 'mock:run-1',
        },
      ],
    });
    expect(res1.addedCount).toBe(2);
    expect(res1.duplicateCount).toBe(0);

    const res2 = await importWrongQuestionsToNotebookUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      examProfileId: 'exam-pf',
      items: [
        {
          questionId: 'q-1',
          subjectId: 'subj-adm',
          topicId: 'top-atos',
          promptSummary: 'Autotutela permite anular atos ilegais.',
          sourceRef: 'mock:run-1',
        },
      ],
    });
    expect(res2.addedCount).toBe(0);
    expect(res2.duplicateCount).toBe(1);
  });
});

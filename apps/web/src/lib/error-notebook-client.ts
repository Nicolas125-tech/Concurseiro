import {
  EMPTY_DUE_FLASHCARDS_QUEUE_PORT,
  ERROR_PROMPT_SUMMARY_MAX_LENGTH,
  NOOP_ERROR_TO_FLASHCARD_PORT,
  buildErrorNotebookInboxKey,
  buildUnifiedReviewQueue,
  convertErrorToFlashcardUseCase,
  createErrorEntryUseCase,
  createErrorNotebookDueReviewsPort,
  getTodayCivilDate,
  importWrongQuestionsToNotebookUseCase,
  isErrorDueOnDate,
  listErrorEntriesUseCase,
  reviewErrorEntryUseCase,
  updateErrorEntryUseCase,
  type ConvertErrorToFlashcardResult,
  type CreateErrorEntryInput,
  type CreateErrorEntryResult,
  type DueFlashcardsQueuePort,
  type DueReviewsSummaryPort,
  type ErrorEntry,
  type ErrorNotebookFilters,
  type ErrorToFlashcardPort,
  type ImportWrongQuestionsResult,
  type ListErrorEntriesResult,
  type MockExamErrorNotebookPort,
  type Question,
  type ReviewErrorEntryResult,
  type Subject,
  type Topic,
  type UnifiedReviewQueueItem,
  type UpdateErrorEntryPatch,
  type UpdateErrorEntryResult,
  type WrongQuestionImportItem,
} from '@guara/core';
import type { ClockPort, EntityRecord, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { validateErrorEntryRecord } from '@guara/shared-schemas';
import { emitGamificationXp } from './gamification-xp-emitter';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  getAppSetting,
  setAppSetting,
  storageAdapter,
} from './storage-client';

export const SYSTEM_ERROR_NOTEBOOK_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let errSeq = 0;
export const CRYPTO_ERROR_NOTEBOOK_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    errSeq += 1;
    return `err-${Date.now()}-${errSeq}`;
  },
};

export const errorNotebookQueryKeys = {
  all: (accountId: string) => ['error-notebook', accountId] as const,
  list: (accountId: string, filtersKey: string) =>
    ['error-notebook', accountId, 'list', filtersKey] as const,
  unifiedQueue: (accountId: string, examProfileId: string | null) =>
    ['error-notebook', accountId, examProfileId ?? 'none', 'unified-queue'] as const,
  catalog: (accountId: string) => ['error-notebook', accountId, 'catalog'] as const,
};

export interface ErrorNotebookCatalog {
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly subjectsById: Readonly<Record<string, Subject>>;
  readonly topicsById: Readonly<Record<string, Topic>>;
}

export async function fetchErrorNotebookCatalog(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ErrorNotebookCatalog> {
  const [subjects, topics] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
  ]);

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
    subjects: activeSubjects,
    topics: activeTopics,
    subjectsById,
    topicsById,
  };
}

export async function fetchErrorNotebookList(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly filters?: ErrorNotebookFilters;
}): Promise<ListErrorEntriesResult> {
  return listErrorEntriesUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    ...(params.filters ? { filters: params.filters } : {}),
    validateEntry: validateErrorEntryRecord,
  });
}

export async function fetchErrorEntryById(
  id: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ErrorEntry | null> {
  const raw = await storage.getById<EntityRecord>('error_entries', accountId, id);
  if (!raw) {
    return null;
  }
  const parsed = validateErrorEntryRecord(raw);
  return parsed.ok ? parsed.data : null;
}

export async function createErrorEntry(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly input: CreateErrorEntryInput;
}): Promise<CreateErrorEntryResult> {
  return createErrorEntryUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_ERROR_NOTEBOOK_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    input: params.input,
  });
}

export async function updateErrorEntry(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
  readonly patch: UpdateErrorEntryPatch;
}): Promise<UpdateErrorEntryResult> {
  return updateErrorEntryUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    id: params.id,
    patch: params.patch,
  });
}

export async function reviewErrorEntry(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
  readonly hit: boolean;
}): Promise<ReviewErrorEntryResult> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const previous = await storage.getById<ErrorEntry>('error_entries', accountId, params.id);
  const result = await reviewErrorEntryUseCase({
    storage,
    clock,
    accountId,
    id: params.id,
    hit: params.hit,
  });
  if (
    result.ok &&
    previous &&
    previous.status !== 'graduated' &&
    result.entry.revision > previous.revision
  ) {
    await emitGamificationXp({
      storage,
      clock,
      idGenerator: CRYPTO_ERROR_NOTEBOOK_ID_GEN,
      accountId,
      xpInput: { source: 'error_reviewed', graduated: result.graduatedNow },
      idempotencyKey: `xp:error-review:${result.entry.id}:${result.entry.revision}`,
      referenceId: result.entry.id,
    });
  }
  return result;
}

export async function convertErrorToFlashcard(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly id: string;
  readonly port?: ErrorToFlashcardPort;
}): Promise<ConvertErrorToFlashcardResult> {
  return convertErrorToFlashcardUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    id: params.id,
    port: params.port ?? NOOP_ERROR_TO_FLASHCARD_PORT,
  });
}

export async function importWrongQuestionsToNotebook(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId?: string;
  readonly items: readonly WrongQuestionImportItem[];
}): Promise<ImportWrongQuestionsResult> {
  return importWrongQuestionsToNotebookUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_ERROR_NOTEBOOK_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    ...(params.examProfileId ? { examProfileId: params.examProfileId } : {}),
    items: params.items,
  });
}

function formatExpectedAnswerFromQuestion(question: Question): string | undefined {
  if (!question.officialAnswer) {
    return undefined;
  }
  if (question.officialAnswer === 'C_TF') return 'Certo';
  if (question.officialAnswer === 'E_TF') return 'Errado';
  const alt = question.alternatives.find((a) => a.letter === question.officialAnswer);
  return alt ? `${alt.letter}) ${alt.text}` : question.officialAnswer;
}

export async function resolveWrongQuestionImportItems(params: {
  readonly storage: StoragePort;
  readonly accountId: string;
  readonly questionIds: readonly string[];
  readonly sourceRef?: string;
}): Promise<readonly WrongQuestionImportItem[]> {
  const { storage, accountId, questionIds, sourceRef } = params;
  const uniqueIds = Array.from(new Set(questionIds.filter((id) => id.trim().length > 0)));
  if (uniqueIds.length === 0) {
    return [];
  }

  const [questions, subjects, topics] = await Promise.all([
    storage.list<Question>('questions', { accountId }),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
  ]);

  const qById = new Map<string, Question>();
  for (const q of questions) {
    if (!q.deletedAt) {
      qById.set(q.id, q);
    }
  }
  const fallbackSubjectId = subjects.find((s) => !s.deletedAt)?.id ?? 'geral';
  const fallbackTopicId = topics.find((t) => !t.deletedAt)?.id ?? 'geral';

  const items: WrongQuestionImportItem[] = [];
  for (const qId of uniqueIds) {
    const q = qById.get(qId);
    if (!q) {
      continue;
    }
    const subjectId = q.subjectId?.trim() || fallbackSubjectId;
    const topicId =
      q.topicId?.trim() ||
      topics.find((t) => !t.deletedAt && t.subjectId === subjectId)?.id ||
      fallbackTopicId;
    const promptSummary = q.statement.trim().slice(0, ERROR_PROMPT_SUMMARY_MAX_LENGTH);
    if (promptSummary.length < 3) {
      continue;
    }
    const expectedAnswerSummary = formatExpectedAnswerFromQuestion(q);
    items.push({
      questionId: q.id,
      subjectId,
      topicId,
      promptSummary,
      ...(expectedAnswerSummary ? { expectedAnswerSummary } : {}),
      reason: 'theory_gap',
      ...(sourceRef ? { sourceRef } : {}),
    });
  }

  return items;
}

/**
 * Consome de forma idempotente os itens pendentes gravados por T-27 em error_notebook_inbox:<examProfileId>.
 */
export async function consumePendingMockExamInbox(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId: string;
}): Promise<{ readonly importedCount: number }> {
  const storage = params.storage ?? storageAdapter;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const key = buildErrorNotebookInboxKey(params.examProfileId);
  const raw = await getAppSetting(storage, accountId, key);
  if (!raw) {
    return { importedCount: 0 };
  }

  let inboxItems: { readonly questionId: string; readonly mockExamRunId: string }[] = [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      inboxItems = parsed.filter(
        (item): item is { readonly questionId: string; readonly mockExamRunId: string } =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as { questionId?: unknown }).questionId === 'string' &&
              typeof (item as { mockExamRunId?: unknown }).mockExamRunId === 'string',
          ),
      );
    }
  } catch {
    await setAppSetting(storage, accountId, key, '[]');
    return { importedCount: 0 };
  }

  if (inboxItems.length === 0) {
    return { importedCount: 0 };
  }

  const byRun = new Map<string, string[]>();
  for (const item of inboxItems) {
    const list = byRun.get(item.mockExamRunId) ?? [];
    list.push(item.questionId);
    byRun.set(item.mockExamRunId, list);
  }

  let importedCount = 0;
  for (const [runId, questionIds] of byRun.entries()) {
    const importItems = await resolveWrongQuestionImportItems({
      storage,
      accountId,
      questionIds,
      sourceRef: `mock:${runId}`,
    });
    if (importItems.length === 0) {
      continue;
    }
    const result = await importWrongQuestionsToNotebookUseCase({
      storage,
      clock: params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK,
      idGenerator: params.idGenerator ?? CRYPTO_ERROR_NOTEBOOK_ID_GEN,
      accountId,
      examProfileId: params.examProfileId,
      items: importItems,
    });
    importedCount += result.addedCount;
  }

  await setAppSetting(storage, accountId, key, '[]');
  return { importedCount };
}

/**
 * Adaptador direto de MockExamErrorNotebookPort que grava as questões erradas em error_entries.
 */
export function createDirectErrorNotebookMockPort(
  storage: StoragePort = storageAdapter,
  clock: ClockPort = SYSTEM_ERROR_NOTEBOOK_CLOCK,
  idGenerator: IdGeneratorPort = CRYPTO_ERROR_NOTEBOOK_ID_GEN,
): MockExamErrorNotebookPort {
  return {
    async sendWrongQuestions({ accountId, examProfileId, mockExamRunId, wrongQuestionIds }) {
      const importItems = await resolveWrongQuestionImportItems({
        storage,
        accountId,
        questionIds: wrongQuestionIds,
        sourceRef: `mock:${mockExamRunId}`,
      });
      if (importItems.length === 0) {
        return {
          ok: true,
          queuedCount: 0,
          message: 'Nenhuma questão errada para enviar.',
        };
      }

      const result = await importWrongQuestionsToNotebookUseCase({
        storage,
        clock,
        idGenerator,
        accountId,
        examProfileId,
        items: importItems,
      });

      if (result.addedCount === 0) {
        return {
          ok: true,
          queuedCount: result.duplicateCount,
          message: 'As questões erradas deste simulado já estavam no Caderno de Erros.',
        };
      }

      return {
        ok: true,
        queuedCount: result.addedCount,
        message: `${result.addedCount} ${
          result.addedCount === 1
            ? 'questão errada enviada'
            : 'questões erradas enviadas'
        } ao Caderno de Erros.`,
      };
    },
  };
}

export interface UnifiedReviewQueueData {
  readonly items: readonly UnifiedReviewQueueItem[];
  readonly dueErrorsCount: number;
  readonly dueFlashcardsCount: number;
  readonly activeErrorsCount: number;
  readonly graduatedErrorsCount: number;
  readonly corruptedCount: number;
  readonly reinforcementCount: number;
  readonly flashcardsReadFailed: boolean;
  readonly flashcardsError?: string;
}

export async function fetchUnifiedReviewQueueData(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId?: string | null;
  readonly dueFlashcardsPort?: DueFlashcardsQueuePort;
}): Promise<UnifiedReviewQueueData> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_ERROR_NOTEBOOK_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const civilDate = getTodayCivilDate(clock);
  const flashcardsPort = params.dueFlashcardsPort ?? EMPTY_DUE_FLASHCARDS_QUEUE_PORT;

  const [listed, flashcardsOutcome] = await Promise.all([
    listErrorEntriesUseCase({
      storage,
      clock,
      accountId,
      filters: { todayCivilDate: civilDate },
      validateEntry: validateErrorEntryRecord,
    }),
    flashcardsPort
      .listDueFlashcards({
        accountId,
        ...(params.examProfileId ? { examProfileId: params.examProfileId } : {}),
        civilDate,
      })
      .then((cards) => ({ ok: true as const, cards }))
      .catch(() => ({ ok: false as const })),
  ]);

  const dueErrors = listed.allValidEntries.filter((entry) => isErrorDueOnDate(entry, civilDate));
  const dueFlashcards = flashcardsOutcome.ok ? flashcardsOutcome.cards : [];
  const items = buildUnifiedReviewQueue({
    dueErrors,
    dueFlashcards,
    civilDate,
  });

  const dueErrorsCount = items.filter((item) => item.kind === 'error').length;
  const dueFlashcardsCount = items.filter((item) => item.kind === 'flashcard').length;

  return {
    items,
    dueErrorsCount,
    dueFlashcardsCount,
    activeErrorsCount: listed.activeCount,
    graduatedErrorsCount: listed.graduatedCount,
    corruptedCount: listed.corruptedCount,
    reinforcementCount: listed.reinforcementSuggestions.length,
    flashcardsReadFailed: !flashcardsOutcome.ok,
    ...(!flashcardsOutcome.ok
      ? {
          flashcardsError:
            'Não foi possível carregar os flashcards vencidos agora. Seus erros seguem disponíveis.',
        }
      : {}),
  };
}

export function createDefaultDueReviewsSummaryPort(
  storage: StoragePort = storageAdapter,
  dueFlashcardsQueuePort?: DueFlashcardsQueuePort,
): DueReviewsSummaryPort {
  return createErrorNotebookDueReviewsPort(storage, {
    ...(dueFlashcardsQueuePort ? { dueFlashcardsQueuePort } : {}),
    validateEntry: validateErrorEntryRecord,
  });
}

import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { DueReviewsSummaryPort } from '../study-engine/daily-trail.ports';
import { getTodayCivilDate } from '../study-plan/study-plan.types';
import {
  EMPTY_DUE_FLASHCARDS_QUEUE_PORT,
  type DueFlashcardsQueuePort,
  type ErrorToFlashcardPort,
} from './error-notebook.ports';
import {
  ERROR_EXPECTED_ANSWER_MAX_LENGTH,
  ERROR_IDEMPOTENCY_KEY_MAX_LENGTH,
  ERROR_NOTE_MAX_LENGTH,
  ERROR_PROMPT_SUMMARY_MAX_LENGTH,
  ERROR_PROMPT_SUMMARY_MIN_LENGTH,
  isErrorReason,
  isValidErrorEntryRecord,
  type ErrorEntry,
  type ErrorNotebookFilters,
  type ErrorReason,
  type ReinforcementSuggestion,
} from './error-notebook.types';
import {
  advanceErrorSchedule,
  detectTopicsNeedingReinforcement,
  getInitialErrorSchedule,
  isErrorDueOnDate,
} from './error-schedule';

export type ErrorEntryValidatorFn = (
  raw: unknown,
) => { readonly ok: true; readonly data: ErrorEntry } | { readonly ok: false };

function validateWithDefault(
  raw: unknown,
  validator?: ErrorEntryValidatorFn,
): ErrorEntry | null {
  if (validator) {
    const parsed = validator(raw);
    return parsed.ok ? parsed.data : null;
  }
  return isValidErrorEntryRecord(raw) ? raw : null;
}

export interface CreateErrorEntryInput {
  readonly examProfileId?: EntityId;
  readonly questionId?: EntityId;
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly promptSummary: string;
  readonly expectedAnswerSummary?: string;
  readonly reason: ErrorReason;
  readonly note?: string;
  readonly idempotencyKey?: string;
}

export type CreateErrorEntryResult =
  | { readonly ok: true; readonly entry: ErrorEntry; readonly duplicated: boolean }
  | { readonly ok: false; readonly error: string };

function validateMutableFields(fields: {
  readonly promptSummary: string;
  readonly expectedAnswerSummary?: string;
  readonly reason: unknown;
  readonly note?: string;
}): string | null {
  if (!isErrorReason(fields.reason)) {
    return 'Selecione um dos 5 motivos de erro obrigatórios.';
  }
  const summary = fields.promptSummary.trim();
  if (summary.length < ERROR_PROMPT_SUMMARY_MIN_LENGTH) {
    return `O resumo deve ter pelo menos ${ERROR_PROMPT_SUMMARY_MIN_LENGTH} caracteres.`;
  }
  if (summary.length > ERROR_PROMPT_SUMMARY_MAX_LENGTH) {
    return `O resumo deve ter no máximo ${ERROR_PROMPT_SUMMARY_MAX_LENGTH} caracteres.`;
  }
  if (
    fields.expectedAnswerSummary !== undefined &&
    fields.expectedAnswerSummary.trim().length > ERROR_EXPECTED_ANSWER_MAX_LENGTH
  ) {
    return `A resposta esperada deve ter no máximo ${ERROR_EXPECTED_ANSWER_MAX_LENGTH} caracteres.`;
  }
  if (fields.note !== undefined && fields.note.trim().length > ERROR_NOTE_MAX_LENGTH) {
    return `A anotação deve ter no máximo ${ERROR_NOTE_MAX_LENGTH} caracteres.`;
  }
  return null;
}

export async function createErrorEntryUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly input: CreateErrorEntryInput;
}): Promise<CreateErrorEntryResult> {
  const { storage, clock, idGenerator, accountId, input } = params;

  const subjectId = input.subjectId.trim();
  if (!subjectId) {
    return { ok: false, error: 'Selecione uma matéria antes de salvar o erro.' };
  }
  const topicId = input.topicId.trim();
  if (!topicId) {
    return { ok: false, error: 'Selecione um tópico antes de salvar o erro.' };
  }

  const fieldError = validateMutableFields(input);
  if (fieldError) {
    return { ok: false, error: fieldError };
  }

  const id = idGenerator.generate();
  const idempotencyKey = (input.idempotencyKey?.trim() || `manual:${id}`).slice(
    0,
    ERROR_IDEMPOTENCY_KEY_MAX_LENGTH,
  );

  // Checagem prévia escopada por accountId para sinalizar duplicidade explicitamente.
  const existingRows = await storage.list<EntityRecord>('error_entries', { accountId });
  for (const row of existingRows) {
    if (
      row &&
      typeof row === 'object' &&
      (row as { idempotencyKey?: unknown }).idempotencyKey === idempotencyKey &&
      !(row as { deletedAt?: unknown }).deletedAt
    ) {
      if (isValidErrorEntryRecord(row)) {
        return { ok: true, entry: row, duplicated: true };
      }
    }
  }

  const nowIso = clock.nowIso();
  const todayCivilDate = getTodayCivilDate(clock);
  const initialSchedule = getInitialErrorSchedule(todayCivilDate);
  const cleanExpected = input.expectedAnswerSummary?.trim();
  const cleanNote = input.note?.trim();
  const cleanExamProfileId = input.examProfileId?.trim();
  const cleanQuestionId = input.questionId?.trim();

  const record: ErrorEntry = {
    id,
    accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    ...(cleanExamProfileId ? { examProfileId: cleanExamProfileId } : {}),
    ...(cleanQuestionId ? { questionId: cleanQuestionId } : {}),
    subjectId,
    topicId,
    promptSummary: input.promptSummary.trim(),
    ...(cleanExpected ? { expectedAnswerSummary: cleanExpected } : {}),
    reason: input.reason,
    ...(cleanNote ? { note: cleanNote } : {}),
    status: initialSchedule.status,
    cadenceStep: initialSchedule.cadenceStep,
    consecutiveHits: initialSchedule.consecutiveHits,
    nextReviewDate: initialSchedule.nextReviewDate,
    idempotencyKey,
  };

  const saved = await storage.put('error_entries', record);
  const duplicated = saved.id !== record.id;
  return { ok: true, entry: saved, duplicated };
}

export interface UpdateErrorEntryPatch {
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly promptSummary?: string;
  readonly expectedAnswerSummary?: string;
  readonly reason?: ErrorReason;
  readonly note?: string;
}

export type UpdateErrorEntryResult =
  | { readonly ok: true; readonly entry: ErrorEntry }
  | { readonly ok: false; readonly error: string };

export async function updateErrorEntryUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
  readonly patch: UpdateErrorEntryPatch;
}): Promise<UpdateErrorEntryResult> {
  const { storage, clock, accountId, id, patch } = params;
  const existing = await storage.getById<ErrorEntry>('error_entries', accountId, id);
  if (!existing || !isValidErrorEntryRecord(existing)) {
    return { ok: false, error: 'Registro de erro não encontrado nesta conta.' };
  }

  const nextSubjectId = (patch.subjectId ?? existing.subjectId).trim();
  const nextTopicId = (patch.topicId ?? existing.topicId).trim();
  if (!nextSubjectId) {
    return { ok: false, error: 'Selecione uma matéria antes de salvar o erro.' };
  }
  if (!nextTopicId) {
    return { ok: false, error: 'Selecione um tópico antes de salvar o erro.' };
  }

  const nextPromptSummary = patch.promptSummary ?? existing.promptSummary;
  const nextExpected =
    patch.expectedAnswerSummary !== undefined
      ? patch.expectedAnswerSummary
      : existing.expectedAnswerSummary;
  const nextReason = patch.reason ?? existing.reason;
  const nextNote = patch.note !== undefined ? patch.note : existing.note;

  const fieldError = validateMutableFields({
    promptSummary: nextPromptSummary,
    ...(nextExpected !== undefined ? { expectedAnswerSummary: nextExpected } : {}),
    reason: nextReason,
    ...(nextNote !== undefined ? { note: nextNote } : {}),
  });
  if (fieldError) {
    return { ok: false, error: fieldError };
  }

  const cleanExpected = nextExpected?.trim();
  const cleanNote = nextNote?.trim();

  const updated: ErrorEntry = {
    id: existing.id,
    accountId: existing.accountId,
    createdAt: existing.createdAt,
    updatedAt: clock.nowIso(),
    deletedAt: existing.deletedAt ?? null,
    revision: existing.revision + 1,
    ...(existing.examProfileId ? { examProfileId: existing.examProfileId } : {}),
    ...(existing.questionId ? { questionId: existing.questionId } : {}),
    subjectId: nextSubjectId,
    topicId: nextTopicId,
    promptSummary: nextPromptSummary.trim(),
    ...(cleanExpected ? { expectedAnswerSummary: cleanExpected } : {}),
    reason: nextReason,
    ...(cleanNote ? { note: cleanNote } : {}),
    status: existing.status,
    cadenceStep: existing.cadenceStep,
    consecutiveHits: existing.consecutiveHits,
    nextReviewDate: existing.nextReviewDate,
    ...(existing.lastReviewedAt ? { lastReviewedAt: existing.lastReviewedAt } : {}),
    ...(existing.convertedFlashcardId
      ? { convertedFlashcardId: existing.convertedFlashcardId }
      : {}),
    idempotencyKey: existing.idempotencyKey,
  };

  const saved = await storage.put('error_entries', updated);
  return { ok: true, entry: saved };
}

export type ReviewErrorEntryResult =
  | { readonly ok: true; readonly entry: ErrorEntry; readonly graduatedNow: boolean }
  | { readonly ok: false; readonly error: string };

export async function reviewErrorEntryUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
  readonly hit: boolean;
}): Promise<ReviewErrorEntryResult> {
  const { storage, clock, accountId, id, hit } = params;
  const existing = await storage.getById<ErrorEntry>('error_entries', accountId, id);
  if (!existing || !isValidErrorEntryRecord(existing)) {
    return { ok: false, error: 'Registro de erro não encontrado nesta conta.' };
  }

  if (existing.status === 'graduated') {
    return { ok: true, entry: existing, graduatedNow: false };
  }

  const nowIso = clock.nowIso();
  const todayCivilDate = getTodayCivilDate(clock);
  const nextSchedule = advanceErrorSchedule(existing, hit, todayCivilDate);
  const updated: ErrorEntry = {
    ...existing,
    status: nextSchedule.status,
    cadenceStep: nextSchedule.cadenceStep,
    consecutiveHits: nextSchedule.consecutiveHits,
    nextReviewDate: nextSchedule.nextReviewDate,
    lastReviewedAt: nowIso,
    updatedAt: nowIso,
    revision: existing.revision + 1,
  };

  const saved = await storage.put('error_entries', updated);
  return {
    ok: true,
    entry: saved,
    graduatedNow: saved.status === 'graduated',
  };
}

export interface ListErrorEntriesResult {
  readonly entries: readonly ErrorEntry[];
  readonly allValidEntries: readonly ErrorEntry[];
  readonly dueCount: number;
  readonly activeCount: number;
  readonly graduatedCount: number;
  readonly corruptedCount: number;
  readonly reinforcementSuggestions: readonly ReinforcementSuggestion[];
}

export async function listErrorEntriesUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly filters?: ErrorNotebookFilters;
  readonly validateEntry?: ErrorEntryValidatorFn;
}): Promise<ListErrorEntriesResult> {
  const { storage, clock, accountId, filters = {}, validateEntry } = params;
  const todayCivilDate = filters.todayCivilDate ?? getTodayCivilDate(clock);
  const rawRows = await storage.list<EntityRecord>('error_entries', { accountId });

  const allValidEntries: ErrorEntry[] = [];
  let corruptedCount = 0;

  for (const row of rawRows) {
    const validated = validateWithDefault(row, validateEntry);
    if (!validated || validated.accountId !== accountId || validated.deletedAt) {
      if (
        row &&
        typeof row === 'object' &&
        !(row as { deletedAt?: unknown }).deletedAt
      ) {
        corruptedCount += 1;
      }
      continue;
    }
    allValidEntries.push(validated);
  }

  let dueCount = 0;
  let activeCount = 0;
  let graduatedCount = 0;

  for (const entry of allValidEntries) {
    if (entry.status === 'graduated') {
      graduatedCount += 1;
    } else {
      activeCount += 1;
      if (isErrorDueOnDate(entry, todayCivilDate)) {
        dueCount += 1;
      }
    }
  }

  const normalizedQuery = filters.query?.trim().toLowerCase() ?? '';
  const filtered = allValidEntries.filter((entry) => {
    if (filters.subjectId && filters.subjectId !== 'all' && entry.subjectId !== filters.subjectId) {
      return false;
    }
    if (filters.topicId && filters.topicId !== 'all' && entry.topicId !== filters.topicId) {
      return false;
    }
    if (filters.reason && filters.reason !== 'all' && entry.reason !== filters.reason) {
      return false;
    }
    if (filters.status === 'active' && entry.status !== 'active') {
      return false;
    }
    if (filters.status === 'graduated' && entry.status !== 'graduated') {
      return false;
    }
    if (filters.status === 'due_today' && !isErrorDueOnDate(entry, todayCivilDate)) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const hay = `${entry.promptSummary} ${entry.note ?? ''} ${entry.expectedAnswerSummary ?? ''}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === 'active' ? -1 : 1;
    }
    const byDate = a.nextReviewDate.localeCompare(b.nextReviewDate);
    if (byDate !== 0) {
      return byDate;
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const reinforcementSuggestions = detectTopicsNeedingReinforcement(
    allValidEntries,
    todayCivilDate,
  );

  return {
    entries: filtered,
    allValidEntries,
    dueCount,
    activeCount,
    graduatedCount,
    corruptedCount,
    reinforcementSuggestions,
  };
}

export interface WrongQuestionImportItem {
  readonly questionId: EntityId;
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly promptSummary: string;
  readonly expectedAnswerSummary?: string;
  readonly reason?: ErrorReason;
  readonly note?: string;
  readonly sourceRef?: string;
}

export interface ImportWrongQuestionsResult {
  readonly addedCount: number;
  readonly duplicateCount: number;
  readonly skippedCount: number;
  readonly entries: readonly ErrorEntry[];
}

export async function importWrongQuestionsToNotebookUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId?: EntityId;
  readonly items: readonly WrongQuestionImportItem[];
}): Promise<ImportWrongQuestionsResult> {
  const { storage, clock, idGenerator, accountId, examProfileId, items } = params;
  let addedCount = 0;
  let duplicateCount = 0;
  let skippedCount = 0;
  const entries: ErrorEntry[] = [];

  for (const item of items) {
    const cleanPrompt = item.promptSummary.trim().slice(0, ERROR_PROMPT_SUMMARY_MAX_LENGTH);
    const idempotencyKey = item.sourceRef
      ? `${item.sourceRef}:${item.questionId}`
      : `qerr:${examProfileId ?? 'shared'}:${item.questionId}`;

    const result = await createErrorEntryUseCase({
      storage,
      clock,
      idGenerator,
      accountId,
      input: {
        ...(examProfileId ? { examProfileId } : {}),
        questionId: item.questionId,
        subjectId: item.subjectId,
        topicId: item.topicId,
        promptSummary: cleanPrompt,
        ...(item.expectedAnswerSummary
          ? { expectedAnswerSummary: item.expectedAnswerSummary.trim().slice(0, ERROR_EXPECTED_ANSWER_MAX_LENGTH) }
          : {}),
        reason: item.reason ?? 'theory_gap',
        ...(item.note ? { note: item.note.trim().slice(0, ERROR_NOTE_MAX_LENGTH) } : {}),
        idempotencyKey,
      },
    });

    if (!result.ok) {
      skippedCount += 1;
      continue;
    }

    if (result.duplicated) {
      duplicateCount += 1;
    } else {
      addedCount += 1;
      entries.push(result.entry);
    }
  }

  return {
    addedCount,
    duplicateCount,
    skippedCount,
    entries,
  };
}

export type ConvertErrorToFlashcardResult =
  | {
      readonly ok: true;
      readonly flashcardId: EntityId;
      readonly alreadyConverted: boolean;
      readonly message: string;
    }
  | { readonly ok: false; readonly message: string };

export async function convertErrorToFlashcardUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly id: EntityId;
  readonly port: ErrorToFlashcardPort;
}): Promise<ConvertErrorToFlashcardResult> {
  const { storage, clock, accountId, id, port } = params;
  const existing = await storage.getById<ErrorEntry>('error_entries', accountId, id);
  if (!existing || !isValidErrorEntryRecord(existing)) {
    return { ok: false, message: 'Registro de erro não encontrado nesta conta.' };
  }

  if (existing.convertedFlashcardId) {
    return {
      ok: true,
      flashcardId: existing.convertedFlashcardId,
      alreadyConverted: true,
      message: 'Este erro já foi convertido em flashcard.',
    };
  }

  try {
    const result = await port.convertFromError({ accountId, entry: existing });
    if (!result.ok) {
      return { ok: false, message: result.message };
    }

    const updated: ErrorEntry = {
      ...existing,
      convertedFlashcardId: result.flashcardId,
      updatedAt: clock.nowIso(),
      revision: existing.revision + 1,
    };
    await storage.put('error_entries', updated);

    return {
      ok: true,
      flashcardId: result.flashcardId,
      alreadyConverted: false,
      message: result.message,
    };
  } catch {
    return {
      ok: false,
      message: 'Não foi possível converter este erro em flashcard agora. Tente novamente mais tarde.',
    };
  }
}

export function createErrorNotebookDueReviewsPort(
  storage: StoragePort,
  options: {
    readonly dueFlashcardsQueuePort?: DueFlashcardsQueuePort;
    readonly validateEntry?: ErrorEntryValidatorFn;
  } = {},
): DueReviewsSummaryPort {
  const flashcardsPort = options.dueFlashcardsQueuePort ?? EMPTY_DUE_FLASHCARDS_QUEUE_PORT;

  return {
    async getDueCount({ accountId, examProfileId, civilDate }) {
      const [rawRows, dueCards] = await Promise.all([
        storage.list<EntityRecord>('error_entries', { accountId }),
        flashcardsPort
          .listDueFlashcards({ accountId, examProfileId, civilDate })
          .catch(() => []),
      ]);

      let dueErrors = 0;
      for (const row of rawRows) {
        const entry = validateWithDefault(row, options.validateEntry);
        if (entry && entry.accountId === accountId && isErrorDueOnDate(entry, civilDate)) {
          dueErrors += 1;
        }
      }

      return dueErrors + dueCards.length;
    },
  };
}

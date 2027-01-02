import type {
  BackupSessionLogRecord,
  BackupXpEventRecord,
  ExamProfileRecord,
  GuaraBackupEnvelope,
  UserProfileLocal,
} from '../settings/local-settings.types';
import {
  isValidErrorEntryRecord,
  type ErrorEntry,
} from '../error-notebook/error-notebook.types';
import {
  isValidFlashcardDeckRecord,
  isValidFlashcardRecord,
  type Flashcard,
  type FlashcardDeck,
} from '../flashcards/flashcards.types';
import {
  isValidMicroLessonRecord,
  isValidTopicMasteryState,
  type MicroLesson,
  type TopicMasteryState,
} from '../learning-mode/learning-mode.types';
import {
  isValidTaxonomyAliasRecord,
  type TaxonomyAlias,
} from '../question-bank/taxonomy.types';
import {
  isValidMockExamFormat,
  isValidMockExamMode,
  isValidMockExamStatus,
  type MockExamRun,
} from '../study-engine/mock-exam.types';
import {
  isQuestionReportReason,
  type QuestionAttempt,
  type QuestionReport,
} from '../study-engine/question-session.types';
import { STUDY_PLAN_MAX_MINUTES, STUDY_PLAN_MIN_MINUTES, isValidCivilDate, type StudyBlock } from '../study-plan/study-plan.types';
import { findSecretKeysInValue } from './backup-crypto';
import { verifyBackupChecksum } from './backup-export';

const ALLOWED_ENVELOPE_KEYS = new Set([
  'format',
  'schemaVersion',
  'exportedAt',
  'accountScope',
  'checksumSha256',
  'data',
]);

const ALLOWED_DATA_KEYS = new Set([
  'profile',
  'examProfiles',
  'sessionLogs',
  'xpEvents',
  'studyBlocks',
  'questionAttempts',
  'questionReports',
  'mockExamRuns',
  'errorEntries',
  'flashcardDecks',
  'flashcards',
  'learningLessonCache',
  'learningProgress',
  'taxonomy_aliases',
  'appearance',
]);

export interface ExistingLocalSnapshot {
  readonly profile: UserProfileLocal | null;
  readonly examProfiles: readonly ExamProfileRecord[];
  readonly sessionLogs: readonly BackupSessionLogRecord[];
  readonly xpEvents: readonly BackupXpEventRecord[];
  readonly studyBlocks?: readonly StudyBlock[];
  readonly questionAttempts?: readonly QuestionAttempt[];
  readonly questionReports?: readonly QuestionReport[];
  readonly mockExamRuns?: readonly MockExamRun[];
  readonly errorEntries?: readonly ErrorEntry[];
  readonly flashcardDecks?: readonly FlashcardDeck[];
  readonly flashcards?: readonly Flashcard[];
  readonly learningLessonCache?: readonly MicroLesson[];
  readonly learningProgress?: readonly TopicMasteryState[];
  readonly taxonomy_aliases?: readonly TaxonomyAlias[];
}

export interface BackupImportCollectionDiff {
  readonly newItems: number;
  readonly duplicateItems: number;
  readonly invalidItems: number;
}

export interface BackupImportPreview {
  readonly envelope: GuaraBackupEnvelope;
  readonly profile: {
    readonly action: 'create' | 'update' | 'skip';
  };
  readonly appearance: {
    readonly action: 'apply' | 'skip';
  };
  readonly examProfiles: BackupImportCollectionDiff;
  readonly sessionLogs: BackupImportCollectionDiff;
  readonly xpEvents: BackupImportCollectionDiff;
  readonly studyBlocks: BackupImportCollectionDiff;
  readonly questionAttempts: BackupImportCollectionDiff;
  readonly questionReports: BackupImportCollectionDiff;
  readonly mockExamRuns: BackupImportCollectionDiff;
  readonly errorEntries: BackupImportCollectionDiff;
  readonly flashcardDecks: BackupImportCollectionDiff;
  readonly flashcards: BackupImportCollectionDiff;
  readonly learningLessonCache: BackupImportCollectionDiff;
  readonly learningProgress: BackupImportCollectionDiff;
  readonly taxonomy_aliases: BackupImportCollectionDiff;
  readonly totals: BackupImportCollectionDiff;
  readonly newRecords: {
    readonly examProfiles: readonly ExamProfileRecord[];
    readonly sessionLogs: readonly BackupSessionLogRecord[];
    readonly xpEvents: readonly BackupXpEventRecord[];
    readonly studyBlocks: readonly StudyBlock[];
    readonly questionAttempts: readonly QuestionAttempt[];
    readonly questionReports: readonly QuestionReport[];
    readonly mockExamRuns: readonly MockExamRun[];
    readonly errorEntries: readonly ErrorEntry[];
    readonly flashcardDecks: readonly FlashcardDeck[];
    readonly flashcards: readonly Flashcard[];
    readonly learningLessonCache: readonly MicroLesson[];
    readonly learningProgress: readonly TopicMasteryState[];
    readonly taxonomy_aliases: readonly TaxonomyAlias[];
  };
}

function assertStrictKeys(
  obj: unknown,
  allowed: ReadonlySet<string>,
  label: string,
): Record<string, unknown> {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error(`Estrutura inválida em ${label}.`);
  }
  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Error(`Campo desconhecido não permitido em ${label}: "${key}".`);
    }
  }
  return record;
}

function diffByKeys<T extends { readonly id: string }>(
  incoming: readonly T[],
  existingIds: ReadonlySet<string>,
  existingSecondaryKeys: ReadonlySet<string>,
  getSecondaryKey?: (item: T) => string | undefined,
  isValid?: (item: T) => boolean,
): { readonly diff: BackupImportCollectionDiff; readonly fresh: readonly T[] } {
  const seenIds = new Set(existingIds);
  const seenSecondary = new Set(existingSecondaryKeys);
  const fresh: T[] = [];
  let duplicateItems = 0;
  let invalidItems = 0;

  for (const item of incoming) {
    if (!item || typeof item.id !== 'string' || item.id.trim().length === 0) {
      invalidItems += 1;
      continue;
    }
    if (isValid && !isValid(item)) {
      invalidItems += 1;
      continue;
    }

    const secondary = getSecondaryKey?.(item);
    if (seenIds.has(item.id) || (secondary && seenSecondary.has(secondary))) {
      duplicateItems += 1;
      continue;
    }

    seenIds.add(item.id);
    if (secondary) {
      seenSecondary.add(secondary);
    }
    fresh.push(item);
  }

  return {
    diff: {
      newItems: fresh.length,
      duplicateItems,
      invalidItems,
    },
    fresh,
  };
}

export async function computeBackupImportPreview(
  envelope: GuaraBackupEnvelope,
  existing: ExistingLocalSnapshot,
): Promise<BackupImportPreview> {
  const rawEnvelope = assertStrictKeys(envelope, ALLOWED_ENVELOPE_KEYS, 'backup');
  if (rawEnvelope.format !== 'guara-backup') {
    throw new Error('Formato de backup inválido. Esperado "guara-backup".');
  }
  if (rawEnvelope.schemaVersion !== 1) {
    throw new Error('Versão de backup não suportada.');
  }
  if (rawEnvelope.accountScope !== 'local') {
    throw new Error('Escopo de backup inválido para importação local.');
  }

  const rawData = assertStrictKeys(rawEnvelope.data, ALLOWED_DATA_KEYS, 'data');
  const secretHits = findSecretKeysInValue(rawData);
  if (secretHits.length > 0) {
    throw new Error(`Campo sensível rejeitado por segurança: ${secretHits[0]}.`);
  }

  const checksumOk = await verifyBackupChecksum(envelope);
  if (!checksumOk) {
    throw new Error(
      'A verificação de integridade (checksum) falhou. O arquivo pode ter sido alterado ou corrompido.',
    );
  }

  const examResult = diffByKeys(
    envelope.data.examProfiles,
    new Set(existing.examProfiles.map((item) => item.id)),
    new Set(),
    undefined,
    (item) => typeof item.name === 'string' && item.name.trim().length > 0,
  );

  const sessionResult = diffByKeys(
    envelope.data.sessionLogs,
    new Set(existing.sessionLogs.map((item) => item.id)),
    new Set(existing.sessionLogs.map((item) => item.idempotencyKey)),
    (item) => item.idempotencyKey,
    (item) =>
      Number.isInteger(item.totalQuestions) &&
      item.totalQuestions > 0 &&
      Number.isInteger(item.correctQuestions) &&
      item.correctQuestions >= 0 &&
      item.correctQuestions <= item.totalQuestions,
  );

  const xpResult = diffByKeys(
    envelope.data.xpEvents,
    new Set(existing.xpEvents.map((item) => item.id)),
    new Set(existing.xpEvents.map((item) => item.idempotencyKey)),
    (item) => item.idempotencyKey,
    (item) => Number.isInteger(item.points) && item.points >= 0,
  );

  const studyBlocksResult = diffByKeys(
    envelope.data.studyBlocks ?? [],
    new Set((existing.studyBlocks ?? []).map((item) => item.id)),
    new Set(),
    undefined,
    (item) =>
      typeof item.title === 'string' &&
      item.title.trim().length > 0 &&
      isValidCivilDate(item.plannedDate) &&
      Number.isInteger(item.plannedMinutes) &&
      item.plannedMinutes >= STUDY_PLAN_MIN_MINUTES &&
      item.plannedMinutes <= STUDY_PLAN_MAX_MINUTES,
  );

  const attemptsResult = diffByKeys(
    envelope.data.questionAttempts ?? [],
    new Set((existing.questionAttempts ?? []).map((item) => item.id)),
    new Set((existing.questionAttempts ?? []).map((item) => item.idempotencyKey)),
    (item) => item.idempotencyKey,
    (item) =>
      typeof item.sessionId === 'string' &&
      item.sessionId.trim().length > 0 &&
      typeof item.questionId === 'string' &&
      item.questionId.trim().length > 0 &&
      (item.isCorrect === null || typeof item.isCorrect === 'boolean') &&
      Number.isInteger(item.elapsedMs) &&
      item.elapsedMs >= 0,
  );

  const reportsResult = diffByKeys(
    envelope.data.questionReports ?? [],
    new Set((existing.questionReports ?? []).map((item) => item.id)),
    new Set(),
    undefined,
    (item) =>
      typeof item.questionId === 'string' &&
      item.questionId.trim().length > 0 &&
      isQuestionReportReason(item.reason) &&
      (item.status === 'open' || item.status === 'resolved') &&
      (item.details === undefined || item.details.length <= 500),
  );

  const mockExamsResult = diffByKeys(
    envelope.data.mockExamRuns ?? [],
    new Set((existing.mockExamRuns ?? []).map((item) => item.id)),
    new Set((existing.mockExamRuns ?? []).map((item) => item.idempotencyKey)),
    (item) => item.idempotencyKey,
    (item) =>
      typeof item.examProfileId === 'string' &&
      item.examProfileId.trim().length > 0 &&
      isValidMockExamFormat(item.format) &&
      isValidMockExamMode(item.mode) &&
      isValidMockExamStatus(item.status) &&
      Array.isArray(item.questionIds) &&
      typeof item.durationMs === 'number' &&
      item.durationMs > 0,
  );

  const errorEntriesResult = diffByKeys(
    envelope.data.errorEntries ?? [],
    new Set((existing.errorEntries ?? []).map((item) => item.id)),
    new Set((existing.errorEntries ?? []).map((item) => item.idempotencyKey)),
    (item) => item.idempotencyKey,
    (item) => isValidErrorEntryRecord(item),
  );

  const flashcardDecksResult = diffByKeys(
    envelope.data.flashcardDecks ?? [],
    new Set((existing.flashcardDecks ?? []).map((item) => item.id)),
    new Set(),
    undefined,
    (item) => isValidFlashcardDeckRecord(item),
  );

  const flashcardsResult = diffByKeys(
    envelope.data.flashcards ?? [],
    new Set((existing.flashcards ?? []).map((item) => item.id)),
    new Set((existing.flashcards ?? []).map((item) => item.idempotencyKey)),
    (item) => item.idempotencyKey,
    (item) => isValidFlashcardRecord(item),
  );

  const learningLessonCacheResult = diffByKeys(
    envelope.data.learningLessonCache ?? [],
    new Set((existing.learningLessonCache ?? []).map((item) => item.id)),
    new Set((existing.learningLessonCache ?? []).map((item) => item.cacheKey)),
    (item) => item.cacheKey,
    (item) => isValidMicroLessonRecord(item),
  );

  const learningProgressResult = diffByKeys(
    envelope.data.learningProgress ?? [],
    new Set((existing.learningProgress ?? []).map((item) => item.id)),
    new Set((existing.learningProgress ?? []).map((item) => item.topicId)),
    (item) => item.topicId,
    (item) => isValidTopicMasteryState(item),
  );

  const taxonomyAliasesResult = diffByKeys(
    envelope.data.taxonomy_aliases ?? [],
    new Set((existing.taxonomy_aliases ?? []).map((item) => item.id)),
    new Set((existing.taxonomy_aliases ?? []).map((item) => `${item.dimension}:${item.aliasKey}`)),
    (item) => `${item.dimension}:${item.aliasKey}`,
    (item) => isValidTaxonomyAliasRecord(item),
  );

  const profileAction: 'create' | 'update' | 'skip' = envelope.data.profile
    ? existing.profile
      ? 'update'
      : 'create'
    : 'skip';

  const appearanceAction: 'apply' | 'skip' = envelope.data.appearance ? 'apply' : 'skip';

  return {
    envelope,
    profile: { action: profileAction },
    appearance: { action: appearanceAction },
    examProfiles: examResult.diff,
    sessionLogs: sessionResult.diff,
    xpEvents: xpResult.diff,
    studyBlocks: studyBlocksResult.diff,
    questionAttempts: attemptsResult.diff,
    questionReports: reportsResult.diff,
    mockExamRuns: mockExamsResult.diff,
    errorEntries: errorEntriesResult.diff,
    flashcardDecks: flashcardDecksResult.diff,
    flashcards: flashcardsResult.diff,
    learningLessonCache: learningLessonCacheResult.diff,
    learningProgress: learningProgressResult.diff,
    taxonomy_aliases: taxonomyAliasesResult.diff,
    totals: {
      newItems:
        examResult.diff.newItems +
        sessionResult.diff.newItems +
        xpResult.diff.newItems +
        studyBlocksResult.diff.newItems +
        attemptsResult.diff.newItems +
        reportsResult.diff.newItems +
        mockExamsResult.diff.newItems +
        errorEntriesResult.diff.newItems +
        flashcardDecksResult.diff.newItems +
        flashcardsResult.diff.newItems +
        learningLessonCacheResult.diff.newItems +
        learningProgressResult.diff.newItems +
        taxonomyAliasesResult.diff.newItems,
      duplicateItems:
        examResult.diff.duplicateItems +
        sessionResult.diff.duplicateItems +
        xpResult.diff.duplicateItems +
        studyBlocksResult.diff.duplicateItems +
        attemptsResult.diff.duplicateItems +
        reportsResult.diff.duplicateItems +
        mockExamsResult.diff.duplicateItems +
        errorEntriesResult.diff.duplicateItems +
        flashcardDecksResult.diff.duplicateItems +
        flashcardsResult.diff.duplicateItems +
        learningLessonCacheResult.diff.duplicateItems +
        learningProgressResult.diff.duplicateItems +
        taxonomyAliasesResult.diff.duplicateItems,
      invalidItems:
        examResult.diff.invalidItems +
        sessionResult.diff.invalidItems +
        xpResult.diff.invalidItems +
        studyBlocksResult.diff.invalidItems +
        attemptsResult.diff.invalidItems +
        reportsResult.diff.invalidItems +
        mockExamsResult.diff.invalidItems +
        errorEntriesResult.diff.invalidItems +
        flashcardDecksResult.diff.invalidItems +
        flashcardsResult.diff.invalidItems +
        learningLessonCacheResult.diff.invalidItems +
        learningProgressResult.diff.invalidItems +
        taxonomyAliasesResult.diff.invalidItems,
    },
    newRecords: {
      examProfiles: examResult.fresh,
      sessionLogs: sessionResult.fresh,
      xpEvents: xpResult.fresh,
      studyBlocks: studyBlocksResult.fresh,
      questionAttempts: attemptsResult.fresh,
      questionReports: reportsResult.fresh,
      mockExamRuns: mockExamsResult.fresh,
      errorEntries: errorEntriesResult.fresh,
      flashcardDecks: flashcardDecksResult.fresh,
      flashcards: flashcardsResult.fresh,
      learningLessonCache: learningLessonCacheResult.fresh,
      learningProgress: learningProgressResult.fresh,
      taxonomy_aliases: taxonomyAliasesResult.fresh,
    },
  };
}

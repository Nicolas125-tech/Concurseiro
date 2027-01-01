import {
  buildRoleSearchMessages,
  buildSyllabusParseMessages,
  commitSyllabusImportUseCase,
  computeSyllabusDiff,
  type AiErrorCode,
  type AiRouter,
  type CommitSyllabusImportSummary,
  type DraftSubject,
  type ExamTopicLink,
  type PdfPipelinePort,
  type PdfTextItem,
  type RawDraftSubjectInput,
  type RoleSearchQuery,
  type Subject,
  type SyllabusImportDraft,
  type SyllabusParseSubject,
  type Topic,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { PdfPipelineAdapter } from '@guara/pdf-pipeline';
import { parseAiSyllabusJson } from '@guara/shared-schemas';
import { createWebAiRouter } from './ai-client';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

const CRYPTO_ID_GENERATOR: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return `syl-imp-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  },
};

export interface AiRouterExecutor {
  execute: AiRouter['execute'];
}

export interface SyllabusCatalogSnapshot {
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly links: readonly ExamTopicLink[];
}

export function createDefaultPdfPipeline(): PdfPipelinePort {
  return new PdfPipelineAdapter();
}

export function createDefaultSyllabusAiRouter(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): AiRouterExecutor {
  return createWebAiRouter({ storage, accountId });
}

export function joinPdfItemsAsText(items: readonly PdfTextItem[]): string {
  const byPage = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    if (!item.str.trim()) {
      continue;
    }
    const list = byPage.get(item.pageNumber) ?? [];
    list.push(item);
    byPage.set(item.pageNumber, list);
  }

  const lines: string[] = [];
  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);

  for (const pageNumber of sortedPages) {
    const pageItems = byPage.get(pageNumber) ?? [];
    pageItems.sort((a, b) => {
      const yDiff = b.y - a.y;
      return Math.abs(yDiff) > 3 ? yDiff : a.x - b.x;
    });

    const rows: { y: number; parts: PdfTextItem[] }[] = [];
    for (const item of pageItems) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.y - item.y) <= 3) {
        last.parts.push(item);
      } else {
        rows.push({ y: item.y, parts: [item] });
      }
    }

    for (const row of rows) {
      row.parts.sort((a, b) => a.x - b.x);
      const text = row.parts.map((part) => part.str.trim()).join(' ').trim();
      if (text) {
        lines.push(text);
      }
    }
  }

  return lines.join('\n');
}

export async function loadSyllabusCatalogSnapshot(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<SyllabusCatalogSnapshot> {
  const [subjects, topics, links] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
  ]);
  return { subjects, topics, links };
}

export function buildDiffFromCatalog(params: {
  readonly accountId: string;
  readonly targetExamProfileId: string;
  readonly draftSubjects: readonly RawDraftSubjectInput[];
  readonly catalog: SyllabusCatalogSnapshot;
}): readonly DraftSubject[] {
  return computeSyllabusDiff({
    accountId: params.accountId,
    targetExamProfileId: params.targetExamProfileId,
    draftSubjects: params.draftSubjects,
    existingSubjects: params.catalog.subjects,
    existingTopics: params.catalog.topics,
    existingLinks: params.catalog.links,
  });
}

export async function commitSyllabusImport(
  draft: SyllabusImportDraft,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<CommitSyllabusImportSummary> {
  return commitSyllabusImportUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId,
    draft,
  });
}

export type AiSyllabusResult =
  | {
      readonly ok: true;
      readonly subjects: readonly SyllabusParseSubject[];
      readonly model: string;
    }
  | {
      readonly ok: false;
      readonly code: AiErrorCode | 'INVALID_RESPONSE';
      readonly message: string;
    };

export async function tryRefineSyllabusWithAi(params: {
  readonly aiRouter: AiRouterExecutor;
  readonly rawText: string;
  readonly examName?: string;
  readonly board?: string;
}): Promise<AiSyllabusResult> {
  const messages = buildSyllabusParseMessages(params.rawText, {
    ...(params.examName ? { examName: params.examName } : {}),
    ...(params.board ? { board: params.board } : {}),
  });

  const response = await params.aiRouter.execute({
    taskKey: 'syllabus_parse',
    messages,
  });

  if (!response.ok) {
    return {
      ok: false,
      code: response.code,
      message: response.message,
    };
  }

  const parsed = parseAiSyllabusJson(response.data.text);
  if (!parsed.ok) {
    return {
      ok: false,
      code: 'INVALID_RESPONSE',
      message: parsed.message,
    };
  }

  return {
    ok: true,
    subjects: parsed.data.subjects,
    model: response.data.model,
  };
}

export async function searchSyllabusByRoleWithAi(params: {
  readonly aiRouter: AiRouterExecutor;
  readonly query: RoleSearchQuery;
}): Promise<AiSyllabusResult> {
  const messages = buildRoleSearchMessages(params.query);
  const response = await params.aiRouter.execute({
    taskKey: 'syllabus_parse',
    messages,
  });

  if (!response.ok) {
    return {
      ok: false,
      code: response.code,
      message: response.message,
    };
  }

  const parsed = parseAiSyllabusJson(response.data.text);
  if (!parsed.ok) {
    return {
      ok: false,
      code: 'INVALID_RESPONSE',
      message: parsed.message,
    };
  }

  return {
    ok: true,
    subjects: parsed.data.subjects,
    model: response.data.model,
  };
}

import {
  applyAiPlanOrder,
  completeStudyBlockUseCase,
  deleteStudyBlockUseCase,
  generateWeeklyPlan,
  generateWeeklyPlanUseCase,
  importPlanBlocksUseCase,
  listStudyBlocksForWeekUseCase,
  postponeStudyBlockUseCase,
  reopenStudyBlockUseCase,
  saveManualStudyBlockUseCase,
  type ImportPlanBlockDraft,
  type StudyBlock,
  type StudyBlockWeight,
  type Subject,
  type Topic,
  type ExamTopicLink,
  countCompletedMilestones,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { parseAiPlanGenerateJson } from '@guara/shared-schemas';
import { createWebAiRouter } from './ai-client';
import { emitGamificationXp } from './gamification-xp-emitter';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';

export const SYSTEM_STUDY_PLAN_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let seq = 0;
export const CRYPTO_STUDY_PLAN_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    seq += 1;
    return `blk-${Date.now()}-${seq}`;
  },
};

export const studyPlanQueryKeys = {
  all: (accountId: string) => ['study-plan', accountId] as const,
  week: (accountId: string, examProfileId: string | null, weekStartDate: string) =>
    ['study-plan', accountId, examProfileId ?? 'none', weekStartDate] as const,
  catalog: (accountId: string, examProfileId: string | null) =>
    ['study-plan', accountId, examProfileId ?? 'none', 'catalog'] as const,
};

export interface StudyPlanCatalogData {
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly topicCountForExam: number;
  readonly examLinks: readonly ExamTopicLink[];
}

export async function fetchStudyPlanCatalog(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<StudyPlanCatalogData> {
  const [subjects, topics, links] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
  ]);

  const examLinks = links.filter((link) => link.examProfileId === examProfileId && !link.deletedAt);
  const linkedSubjectIds = new Set(examLinks.map((link) => link.subjectId));
  const examSubjects = subjects
    .filter((subject) => !subject.deletedAt && (linkedSubjectIds.has(subject.id) || examLinks.length === 0))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  return {
    subjects: examSubjects,
    topics: topics.filter((topic) => !topic.deletedAt),
    topicCountForExam: examLinks.length,
    examLinks,
  };
}

export async function fetchWeekStudyBlocks(
  examProfileId: string,
  weekStartDate: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly StudyBlock[]> {
  return listStudyBlocksForWeekUseCase(storage, accountId, examProfileId, weekStartDate);
}

export interface GeneratePlanWithOptionalAiResult {
  readonly ok: boolean;
  readonly blocks?: readonly StudyBlock[];
  readonly replacedCount?: number;
  readonly usedAi?: boolean;
  readonly notice?: string;
  readonly error?: string;
}

export async function generatePlanWithOptionalAi(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly weekStartDate: string;
  readonly dailyMinutes: number;
  readonly studyDays: readonly number[];
  readonly useAiOrdering: boolean;
}): Promise<GeneratePlanWithOptionalAiResult> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_STUDY_PLAN_CLOCK;
  const idGenerator = params.idGenerator ?? CRYPTO_STUDY_PLAN_ID_GEN;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;

  let aiRefinement:
    | { readonly orderedBlockIds?: readonly string[]; readonly notesById?: Readonly<Record<string, string>> }
    | undefined;
  let replayIds: readonly string[] | undefined;
  let usedAi = false;
  let notice: string | undefined;

  if (params.useAiOrdering) {
    try {
      const catalog = await fetchStudyPlanCatalog(params.examProfileId, storage, accountId);
      const subjectById = new Map(catalog.subjects.map((item) => [item.id, item]));
      const topicById = new Map(catalog.topics.map((item) => [item.id, item]));
      const candidates = catalog.examLinks
        .map((link) => {
          const subject = subjectById.get(link.subjectId);
          const topic = topicById.get(link.topicId);
          if (!subject || !topic) return null;
          return {
            subjectId: subject.id,
            subjectName: subject.name,
            topicId: topic.id,
            topicName: topic.name,
            weight: link.weight,
            completedMilestones: countCompletedMilestones(link.milestones),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const previewNowIso = clock.nowIso();
      const preview = generateWeeklyPlan({
        accountId,
        examProfileId: params.examProfileId,
        weekStartDate: params.weekStartDate,
        dailyMinutes: params.dailyMinutes,
        studyDays: params.studyDays,
        candidates,
        nowIso: previewNowIso,
        idGenerator,
      });

      if (preview.ok && preview.blocks.length > 0) {
        const router = createWebAiRouter({ storage, accountId });
        const serializedBlocks = preview.blocks.map((block) => ({
          id: block.id,
          plannedDate: block.plannedDate,
          title: block.title,
          plannedMinutes: block.plannedMinutes,
          weight: block.weight,
        }));
        const aiResult = await router.execute({
          taskKey: 'plan_generate',
          temperature: 0.2,
          maxTokens: 1200,
          timeoutMs: 12_000,
          messages: [
            {
              role: 'system',
              content:
                'Reordene os IDs de blocos de estudo para alternar assuntos com equilíbrio. Responda apenas em JSON válido com { "orderedBlockIds": string[], "summary"?: string } sem inventar IDs nem alterar durações.',
            },
            {
              role: 'user',
              content: JSON.stringify(serializedBlocks),
            },
          ],
        });

        if (aiResult.ok) {
          const parsedAi = parseAiPlanGenerateJson(aiResult.data.text);
          if (parsedAi.ok) {
            const reorderedPreview = applyAiPlanOrder(
              preview.blocks,
              parsedAi.data.orderedBlockIds,
              parsedAi.data.notesById,
            );
            const matchedAiOrder = reorderedPreview.some((block) => block.source === 'generated_ai');
            if (matchedAiOrder && reorderedPreview.length === preview.blocks.length) {
              replayIds = preview.blocks.map((block) => block.id);
              aiRefinement = {
                orderedBlockIds: parsedAi.data.orderedBlockIds,
                ...(parsedAi.data.notesById ? { notesById: parsedAi.data.notesById } : {}),
              };
              usedAi = true;
              notice = parsedAi.data.summary ?? 'Ordem ajustada com auxílio de IA.';
            } else {
              notice =
                'Não foi possível aplicar a sugestão da IA. O plano automático determinístico foi mantido.';
            }
          } else {
            notice =
              'Não foi possível aplicar a sugestão da IA. O plano automático determinístico foi mantido.';
          }
        } else {
          notice =
            'IA indisponível ou offline agora. O plano automático determinístico foi gerado normalmente.';
        }
      }
    } catch {
      notice =
        'IA indisponível no momento. O plano automático determinístico foi gerado normalmente.';
    }
  }

  let replayIdx = 0;
  const capturedReplayIds = replayIds;
  const effectiveIdGenerator: IdGeneratorPort = capturedReplayIds
    ? {
        generate: () => {
          const reused = capturedReplayIds[replayIdx];
          replayIdx += 1;
          return reused ?? idGenerator.generate();
        },
      }
    : idGenerator;

  const result = await generateWeeklyPlanUseCase({
    storage,
    clock,
    idGenerator: effectiveIdGenerator,
    accountId,
    examProfileId: params.examProfileId,
    weekStartDate: params.weekStartDate,
    dailyMinutes: params.dailyMinutes,
    studyDays: params.studyDays,
    ...(aiRefinement ? { aiRefinement } : {}),
  });

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  return {
    ok: true,
    blocks: result.blocks,
    replacedCount: result.replacedCount,
    usedAi,
    ...(notice ? { notice } : {}),
  };
}

export async function commitPlanImport(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly rows: readonly ImportPlanBlockDraft[];
}) {
  return importPlanBlocksUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_STUDY_PLAN_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_STUDY_PLAN_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    rows: params.rows,
  });
}

export async function saveManualBlock(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly blockId?: string;
  readonly input: {
    readonly subjectId: string;
    readonly topicId?: string;
    readonly title: string;
    readonly plannedDate: string;
    readonly plannedMinutes: number;
    readonly weight: StudyBlockWeight;
    readonly notes?: string;
  };
}) {
  return saveManualStudyBlockUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_STUDY_PLAN_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_STUDY_PLAN_ID_GEN,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    ...(params.blockId ? { blockId: params.blockId } : {}),
    input: params.input,
  });
}

export async function completeBlock(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly blockId: string;
}) {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_STUDY_PLAN_CLOCK;
  const accountId = params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID;
  const saved = await completeStudyBlockUseCase({
    storage,
    clock,
    accountId,
    examProfileId: params.examProfileId,
    blockId: params.blockId,
  });
  await emitGamificationXp({
    storage,
    clock,
    idGenerator: CRYPTO_STUDY_PLAN_ID_GEN,
    accountId,
    xpInput: { source: 'study_block_completed' },
    idempotencyKey: `xp:study-block:${params.blockId}`,
    referenceId: params.blockId,
  });
  return saved;
}

export async function reopenBlock(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly blockId: string;
}) {
  return reopenStudyBlockUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_STUDY_PLAN_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    blockId: params.blockId,
  });
}

export async function postponeBlock(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly blockId: string;
  readonly studyDays?: readonly number[];
  readonly mode?: 'move' | 'archive';
}) {
  return postponeStudyBlockUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_STUDY_PLAN_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    blockId: params.blockId,
    ...(params.studyDays ? { studyDays: params.studyDays } : {}),
    ...(params.mode ? { mode: params.mode } : {}),
  });
}

export async function removeBlock(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly examProfileId: string;
  readonly blockId: string;
}) {
  await deleteStudyBlockUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_STUDY_PLAN_CLOCK,
    accountId: params.accountId ?? DEFAULT_LOCAL_ACCOUNT_ID,
    examProfileId: params.examProfileId,
    blockId: params.blockId,
  });
}

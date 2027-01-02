import {
  buildErrorNotebookInboxKey,
  finishMockExamUseCase,
  getActiveMockExamUseCase,
  listMockHistoryUseCase,
  saveMockAnswerUseCase,
  startMockExamUseCase,
  toggleMockPauseUseCase,
  type ExamPackage,
  type FinishMockExamResult,
  type MockExamConfigInput,
  type MockExamErrorNotebookPort,
  type MockExamRun,
  type Question,
  type QuestionAsset,
  type SharedPassage,
  type StartMockExamResult,
  type Subject,
  type UpdateMockExamResult,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { emitGamificationXp } from './gamification-xp-emitter';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  getAppSetting,
  setAppSetting,
  storageAdapter,
} from './storage-client';

export const SYSTEM_MOCK_EXAM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let mockSeq = 0;
export const CRYPTO_MOCK_EXAM_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    mockSeq += 1;
    return `mock-${Date.now()}-${mockSeq}`;
  },
};

export const mockExamQueryKeys = {
  all: (accountId: string) => ['mock-exam', accountId] as const,
  pool: (accountId: string, examProfileId: string | null) =>
    ['mock-exam', accountId, examProfileId ?? 'none', 'pool'] as const,
  active: (accountId: string, examProfileId: string | null) =>
    ['mock-exam', accountId, examProfileId ?? 'none', 'active'] as const,
  report: (accountId: string, examProfileId: string | null, runId: string | null) =>
    ['mock-exam', accountId, examProfileId ?? 'none', 'report', runId ?? 'latest'] as const,
  history: (accountId: string, examProfileId: string | null) =>
    ['mock-exam', accountId, examProfileId ?? 'none', 'history'] as const,
};

export interface MockExamPoolData {
  readonly packages: readonly ExamPackage[];
  readonly passages: readonly SharedPassage[];
  readonly questions: readonly Question[];
  readonly assets: readonly QuestionAsset[];
  readonly subjects: readonly Subject[];
  readonly activeRun: MockExamRun | null;
  readonly history: readonly MockExamRun[];
}

export async function fetchMockExamPool(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<MockExamPoolData> {
  const [packages, passages, questions, assets, subjects, activeRun, history] =
    await Promise.all([
      storage.list<ExamPackage>('exam_packages', { accountId }),
      storage.list<SharedPassage>('shared_passages', { accountId }),
      storage.list<Question>('questions', { accountId }),
      storage.list<QuestionAsset>('question_assets', { accountId }),
      storage.list<Subject>('subjects', { accountId }),
      getActiveMockExamUseCase({ storage, accountId, examProfileId }),
      listMockHistoryUseCase({ storage, accountId, examProfileId }),
    ]);

  return {
    packages: packages.filter((item) => !item.deletedAt),
    passages: passages.filter((item) => !item.deletedAt),
    questions: questions.filter((item) => !item.deletedAt),
    assets: assets.filter((item) => !item.deletedAt),
    subjects: subjects
      .filter((item) => !item.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    activeRun,
    history,
  };
}

export async function loadMockExamById(
  runId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<MockExamRun | null> {
  return storage.getById<MockExamRun>('mock_exam_runs', accountId, runId);
}

export async function startMockExam(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId: string;
  readonly config: MockExamConfigInput;
  readonly availableQuestions: readonly Question[];
  readonly availablePackages: readonly ExamPackage[];
}): Promise<StartMockExamResult> {
  return startMockExamUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_MOCK_EXAM_CLOCK,
    idGenerator: params.idGenerator ?? CRYPTO_MOCK_EXAM_ID_GEN,
    accountId: params.accountId,
    config: params.config,
    availableQuestions: params.availableQuestions,
    availablePackages: params.availablePackages,
  });
}

export async function saveMockExamAnswer(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId: string;
  readonly runId: string;
  readonly questionId: string;
  readonly selectedOption: string | null;
  readonly isBlank: boolean;
  readonly flaggedForReview: boolean;
  readonly struckOptions?: readonly string[];
}): Promise<UpdateMockExamResult> {
  return saveMockAnswerUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_MOCK_EXAM_CLOCK,
    accountId: params.accountId,
    runId: params.runId,
    questionId: params.questionId,
    selectedOption: params.selectedOption,
    isBlank: params.isBlank,
    flaggedForReview: params.flaggedForReview,
    ...(params.struckOptions !== undefined ? { struckOptions: params.struckOptions } : {}),
  });
}

export async function toggleMockExamPause(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId: string;
  readonly runId: string;
}): Promise<UpdateMockExamResult> {
  return toggleMockPauseUseCase({
    storage: params.storage ?? storageAdapter,
    clock: params.clock ?? SYSTEM_MOCK_EXAM_CLOCK,
    accountId: params.accountId,
    runId: params.runId,
  });
}

export async function finishMockExam(params: {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId: string;
  readonly runId: string;
  readonly cutoffScore?: number | null | undefined;
  readonly abandon?: boolean;
}): Promise<FinishMockExamResult> {
  const storage = params.storage ?? storageAdapter;
  const clock = params.clock ?? SYSTEM_MOCK_EXAM_CLOCK;
  const idGenerator = params.idGenerator ?? CRYPTO_MOCK_EXAM_ID_GEN;
  const result = await finishMockExamUseCase({
    storage,
    clock,
    idGenerator,
    accountId: params.accountId,
    runId: params.runId,
    cutoffScore: params.cutoffScore,
    ...(params.abandon !== undefined ? { abandon: params.abandon } : {}),
  });
  if (
    result.ok &&
    !params.abandon &&
    !result.alreadyCompleted &&
    result.run.status === 'completed'
  ) {
    await emitGamificationXp({
      storage,
      clock,
      idGenerator,
      accountId: params.accountId,
      xpInput: { source: 'mock_exam_completed' },
      idempotencyKey: `xp:mock-exam:${result.run.idempotencyKey}`,
      referenceId: result.run.id,
    });
  }
  return result;
}

/**
 * Adaptador local de encaminhamento desacoplado para a fila do Caderno de Erros.
 * Persiste IDs únicos sob app_settings escopados por accountId + examProfileId.
 */
export function createLocalErrorNotebookHandoffPort(
  storage: StoragePort = storageAdapter,
): MockExamErrorNotebookPort {
  return {
    async sendWrongQuestions({ accountId, examProfileId, mockExamRunId, wrongQuestionIds }) {
      const uniqueIncoming = Array.from(new Set(wrongQuestionIds.filter((id) => id.trim().length > 0)));
      if (uniqueIncoming.length === 0) {
        return {
          ok: true,
          queuedCount: 0,
          message: 'Nenhuma questão errada para enviar.',
        };
      }

      const key = buildErrorNotebookInboxKey(examProfileId);
      const raw = await getAppSetting(storage, accountId, key);
      let existingItems: { readonly questionId: string; readonly mockExamRunId: string }[] = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            existingItems = parsed.filter(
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
          existingItems = [];
        }
      }

      const existingKeys = new Set(
        existingItems.map((item) => `${item.mockExamRunId}:${item.questionId}`),
      );
      const added: { readonly questionId: string; readonly mockExamRunId: string }[] = [];
      for (const questionId of uniqueIncoming) {
        const entryKey = `${mockExamRunId}:${questionId}`;
        if (!existingKeys.has(entryKey)) {
          existingKeys.add(entryKey);
          added.push({ questionId, mockExamRunId });
        }
      }

      await setAppSetting(storage, accountId, key, JSON.stringify([...existingItems, ...added]));
      return {
        ok: true,
        queuedCount: uniqueIncoming.length,
        message:
          added.length === 0
            ? 'As questões erradas deste simulado já estavam separadas para o Caderno de Erros.'
            : `${added.length} ${added.length === 1 ? 'questão errada separada' : 'questões erradas separadas'} para o Caderno de Erros.`,
      };
    },
  };
}

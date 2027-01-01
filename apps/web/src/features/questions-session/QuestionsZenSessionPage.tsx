import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { BookMarked, BookOpen, CheckCircle2, Flag, Sparkles, Strikethrough, XCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ERROR_PROMPT_SUMMARY_MAX_LENGTH,
  EXPRESS_REVIEW_DURATION_MS,
  computeAttemptAccuracy,
  evaluateQuestionAttempt,
  getElapsedCountdownMs,
  getRemainingMs,
  normalizeAnswerOption,
  pauseCountdown,
  resumeCountdown,
  type ActiveQuestionSessionState,
  type CountdownTimerState,
  type ExplainMoreRouterExecutor,
  type ExplainMoreUseCaseResult,
  type Question,
  type QuestionAlternative,
  type QuestionReportReason,
  type QuestionSessionAnswerSnapshot,
  type QuestionSessionFinishReason,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, ObjectStoragePort, StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GuaraMascot,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  createErrorEntry,
  errorNotebookQueryKeys,
} from '../../lib/error-notebook-client';
import { objectStorageAdapter } from '../../lib/question-bank-client';
import {
  CRYPTO_QUESTION_SESSION_ID_GEN,
  SYSTEM_QUESTION_SESSION_CLOCK,
  fetchQuestionSessionPool,
  finalizeQuestionSessionLog,
  loadActiveQuestionSession,
  questionSessionQueryKeys,
  requestExplainMore,
  saveActiveQuestionSession,
  saveTopicLinkNotes,
  submitQuestionAttempt,
  submitQuestionReport,
} from '../../lib/question-session-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { useZenSessionStore } from '../../stores/zen-session.store';
import { ExplainMorePanel } from './ExplainMorePanel';
import { ExpressReviewBanner } from './ExpressReviewBanner';
import { MaterialSplitPanel } from './MaterialSplitPanel';
import { ReportQuestionDialog } from './ReportQuestionDialog';
import { ErrorEntryDialog, type ErrorEntryFormValues } from '../review/ErrorEntryDialog';

export interface QuestionsZenSessionPageProps {
  readonly storage?: StoragePort;
  readonly objectStorage?: ObjectStoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly aiRouter?: ExplainMoreRouterExecutor;
}

function getOptionDisplayCode(letter: QuestionAlternative['letter']): string {
  if (letter === 'C_TF') return 'C';
  if (letter === 'E_TF') return 'E';
  return letter;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
}

const DESKTOP_SPLIT_MEDIA_QUERY = '(min-width: 48.0625em)';

function useIsDesktopSplit(): boolean {
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof globalThis.matchMedia !== 'function') {
      return true;
    }
    return globalThis.matchMedia(DESKTOP_SPLIT_MEDIA_QUERY).matches;
  });

  useEffect(() => {
    if (typeof globalThis.matchMedia !== 'function') {
      return undefined;
    }
    const query = globalThis.matchMedia(DESKTOP_SPLIT_MEDIA_QUERY);
    const onChange = () => setIsDesktop(query.matches);
    onChange();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

function QuestionAssetsGallery({
  assets,
  objectStorage,
}: {
  readonly assets: readonly { readonly id: string; readonly objectKey: string; readonly mimeType: 'image/webp'; readonly altText: string }[];
  readonly objectStorage: ObjectStoragePort;
}) {
  const [urlsById, setUrlsById] = useState<Readonly<Record<string, string>>>({});

  useEffect(() => {
    let active = true;
    const createdUrls: string[] = [];

    async function loadImages() {
      const next: Record<string, string> = {};
      for (const asset of assets) {
        try {
          const stored = await objectStorage.get(asset.objectKey);
          if (!stored || !active) {
            continue;
          }
          const copy = new Uint8Array(stored.data.byteLength);
          copy.set(stored.data);
          const url = URL.createObjectURL(new Blob([copy], { type: asset.mimeType }));
          createdUrls.push(url);
          next[asset.id] = url;
        } catch {
          // Ignora falha pontual de imagem sem bloquear leitura da questão.
        }
      }
      if (active) {
        setUrlsById(next);
      }
    }

    if (assets.length > 0 && typeof globalThis.URL?.createObjectURL === 'function') {
      void loadImages();
    }

    return () => {
      active = false;
      if (typeof globalThis.URL?.revokeObjectURL === 'function') {
        for (const url of createdUrls) {
          URL.revokeObjectURL(url);
        }
      }
    };
  }, [assets, objectStorage]);

  if (assets.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      {assets.map((asset) => {
        const src = urlsById[asset.id];
        if (!src) {
          return null;
        }
        return (
          <figure key={asset.id} className="flex flex-col gap-1.5">
            <img
              src={src}
              alt={asset.altText || 'Imagem de apoio da questão'}
              className="max-h-96 w-auto max-w-full rounded-md border border-border object-contain"
            />
            {asset.altText ? (
              <figcaption className="text-xs text-muted-foreground">{asset.altText}</figcaption>
            ) : null}
          </figure>
        );
      })}
    </div>
  );
}

export function QuestionsZenSessionPage({
  storage = storageAdapter,
  objectStorage = objectStorageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_QUESTION_SESSION_CLOCK,
  idGenerator = CRYPTO_QUESTION_SESSION_ID_GEN,
  aiRouter,
}: QuestionsZenSessionPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const quickModalOpen = useUiStore((state) => state.quickModalOpen);
  const accountId = accountIdProp ?? storeAccountId;

  const materialOpen = useZenSessionStore((state) => state.materialOpen);
  const setMaterialOpen = useZenSessionStore((state) => state.setMaterialOpen);
  const toggleMaterial = useZenSessionStore((state) => state.toggleMaterial);
  const configureZenSession = useZenSessionStore((state) => state.configureZenSession);
  const setCountdownConfig = useZenSessionStore((state) => state.setCountdownConfig);
  const setProgressRatio = useZenSessionStore((state) => state.setProgressRatio);
  const resetZenSession = useZenSessionStore((state) => state.resetZenSession);

  const isDesktop = useIsDesktopSplit();
  const questionStartedAtRef = useRef<number>(clock.nowMs());
  const focusedOptionRef = useRef<string | null>(null);
  const finishingExpressRef = useRef<string | null>(null);

  const [sessionDraft, setSessionDraft] = useState<{
    readonly scopeKey: string;
    readonly state: ActiveQuestionSessionState;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [actionErrorState, setActionErrorState] = useState<{
    readonly questionId: string;
    readonly message: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [errorDialogOpen, setErrorDialogOpen] = useState(false);
  const [savingErrorEntry, setSavingErrorEntry] = useState(false);
  const [explainState, setExplainState] = useState<{
    readonly questionId: string;
    readonly loading: boolean;
    readonly result: ExplainMoreUseCaseResult | null;
  } | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    configureZenSession({ hasMaterialControl: true, progressRatio: null });
    return () => {
      resetZenSession();
    };
  }, [configureZenSession, resetZenSession]);

  const { data: profiles = [], isLoading: profilesLoading } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);

  const { data: pool, isLoading: poolLoading } = useQuery({
    queryKey: questionSessionQueryKeys.pool(accountId, activeExamId),
    queryFn: () => fetchQuestionSessionPool(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const { data: loadedSession, isLoading: sessionLoading } = useQuery({
    queryKey: questionSessionQueryKeys.active(accountId, activeExamId),
    queryFn: () => loadActiveQuestionSession(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const sessionScopeKey = `${accountId}:${activeExamId ?? 'none'}:${loadedSession?.sessionId ?? 'none'}`;
  const sessionState =
    sessionDraft && sessionDraft.scopeKey === sessionScopeKey
      ? sessionDraft.state
      : (loadedSession ?? null);

  const sessionQuestions = useMemo(() => {
    if (!pool || !sessionState) {
      return [];
    }
    const enabledPackageIds = new Set(
      pool.packages.filter((pkg) => pkg.enabled && !pkg.deletedAt).map((pkg) => pkg.id),
    );
    const byId = new Map<string, Question>();
    for (const q of pool.questions) {
      if (!q.deletedAt && q.origin === 'real_exam' && enabledPackageIds.has(q.examPackageId)) {
        byId.set(q.id, q);
      }
    }
    return sessionState.questionIds
      .map((id) => byId.get(id))
      .filter((item): item is Question => item !== undefined);
  }, [pool, sessionState]);

  const safeIndex =
    sessionQuestions.length > 0 && sessionState
      ? Math.min(sessionState.currentIndex, sessionQuestions.length - 1)
      : 0;
  const currentQuestion = sessionQuestions[safeIndex] ?? null;

  useEffect(() => {
    if (!sessionState || sessionQuestions.length === 0) {
      setProgressRatio(null);
      return;
    }
    if (sessionState.finishedAt) {
      setProgressRatio(1);
      return;
    }
    setProgressRatio((safeIndex + 1) / sessionQuestions.length);
  }, [sessionState, sessionQuestions.length, safeIndex, setProgressRatio]);

  useEffect(() => {
    focusedOptionRef.current = null;
    questionStartedAtRef.current = clock.nowMs();
  }, [currentQuestion?.id, clock]);

  const actionError =
    actionErrorState && actionErrorState.questionId === (currentQuestion?.id ?? '')
      ? actionErrorState.message
      : null;
  const explainLoading =
    explainState !== null &&
    explainState.questionId === (currentQuestion?.id ?? '') &&
    explainState.loading;
  const explainResult =
    explainState !== null && explainState.questionId === (currentQuestion?.id ?? '')
      ? explainState.result
      : null;

  const currentAnswer: QuestionSessionAnswerSnapshot = useMemo(() => {
    if (!sessionState || !currentQuestion) {
      return {
        struckOptions: [],
        confirmed: false,
        isCorrect: null,
        elapsedMs: 0,
      };
    }
    return (
      sessionState.answersByQuestionId[currentQuestion.id] ?? {
        struckOptions: [],
        confirmed: false,
        isCorrect: null,
        elapsedMs: 0,
      }
    );
  }, [sessionState, currentQuestion]);

  const currentPassage = useMemo(() => {
    if (!pool || !currentQuestion?.sharedPassageId) {
      return null;
    }
    return pool.passages.find((item) => item.id === currentQuestion.sharedPassageId) ?? null;
  }, [pool, currentQuestion]);

  const currentAssets = useMemo(() => {
    if (!pool || !currentQuestion) {
      return [];
    }
    const assetIds = new Set<string>([
      ...currentQuestion.assetIds,
      ...(currentPassage?.assetIds ?? []),
    ]);
    return pool.assets.filter((item) => assetIds.has(item.id));
  }, [pool, currentQuestion, currentPassage]);

  const currentSubject = useMemo(() => {
    if (!pool || !currentQuestion?.subjectId) {
      return null;
    }
    return pool.subjects.find((item) => item.id === currentQuestion.subjectId) ?? null;
  }, [pool, currentQuestion]);

  const currentTopic = useMemo(() => {
    if (!pool || !currentQuestion?.topicId) {
      return null;
    }
    return pool.topics.find((item) => item.id === currentQuestion.topicId) ?? null;
  }, [pool, currentQuestion]);

  const currentTopicLink = useMemo(() => {
    if (!pool || !currentQuestion?.topicId) {
      return null;
    }
    return pool.examTopicLinks.find((item) => item.topicId === currentQuestion.topicId) ?? null;
  }, [pool, currentQuestion]);

  const persistState = useCallback(
    async (next: ActiveQuestionSessionState) => {
      setSessionDraft({ scopeKey: sessionScopeKey, state: next });
      await saveActiveQuestionSession(next, storage);
    },
    [storage, sessionScopeKey],
  );

  const isExpressSession = sessionState?.mode === 'express_5min' && Boolean(sessionState.countdown);

  const finalizeExpressSession = useCallback(
    async (reason: QuestionSessionFinishReason, navigateAfterExit = false) => {
      if (!sessionState || sessionState.mode !== 'express_5min' || !sessionState.countdown) {
        return;
      }
      if (sessionState.finishedAt || finishingExpressRef.current === sessionState.sessionId) {
        if (navigateAfterExit) {
          await navigate({ to: '/estudar/questoes' });
        }
        return;
      }
      finishingExpressRef.current = sessionState.sessionId;
      const nowMs = clock.nowMs();
      const nowIso = clock.nowIso();
      const elapsedMs = getElapsedCountdownMs(sessionState.countdown, nowMs);
      const remainingMs = reason === 'time_up' ? 0 : getRemainingMs(sessionState.countdown, nowMs);
      const finishedCountdown: CountdownTimerState = {
        ...sessionState.countdown,
        remainingMs,
        targetEndAtMs: null,
        status: 'finished',
      };

      const answersList = Object.values(sessionState.answersByQuestionId);
      const accuracy = computeAttemptAccuracy(answersList);
      try {
        await finalizeQuestionSessionLog({
          storage,
          clock,
          idGenerator,
          accountId,
          sessionId: sessionState.sessionId,
          totalQuestions: accuracy.valid > 0 ? accuracy.valid : accuracy.total,
          correctQuestions: accuracy.correct,
          elapsedMs,
          subjectQuery: currentSubject?.name ?? 'Revisão Expressa',
          ...(currentQuestion?.board ? { board: currentQuestion.board } : {}),
          mode: 'express_5min',
          startedAt: sessionState.startedAt,
        });
        await persistState({
          ...sessionState,
          countdown: finishedCountdown,
          updatedAt: nowIso,
          finishedAt: nowIso,
          finishReason: reason,
        });
        await queryClient.invalidateQueries({
          queryKey: questionSessionQueryKeys.all(accountId),
        });
        if (navigateAfterExit) {
          setExitConfirmOpen(false);
          await navigate({ to: '/estudar/questoes' });
        }
      } catch (error) {
        finishingExpressRef.current = null;
        setActionErrorState({
          questionId: currentQuestion?.id ?? '',
          message:
            error instanceof Error
              ? error.message
              : 'Não foi possível encerrar a Revisão Expressa agora.',
        });
      }
    },
    [
      sessionState,
      clock,
      storage,
      idGenerator,
      accountId,
      currentSubject,
      currentQuestion,
      persistState,
      queryClient,
      navigate,
    ],
  );

  const handleToggleExpressCountdown = useCallback(async () => {
    if (!sessionState || sessionState.mode !== 'express_5min' || !sessionState.countdown || sessionState.finishedAt) {
      return;
    }
    const nowMs = clock.nowMs();
    const nextCountdown =
      sessionState.countdown.status === 'running'
        ? pauseCountdown(sessionState.countdown, nowMs)
        : resumeCountdown(sessionState.countdown, nowMs);

    if (nextCountdown.status === 'finished') {
      await finalizeExpressSession('time_up');
      return;
    }

    await persistState({
      ...sessionState,
      countdown: nextCountdown,
      updatedAt: clock.nowIso(),
    });
  }, [sessionState, clock, finalizeExpressSession, persistState]);

  useEffect(() => {
    if (!sessionState || !isExpressSession || !sessionState.countdown) {
      setCountdownConfig({
        countdown: null,
        countdownLabel: null,
        onToggleCountdown: null,
        onCountdownExpire: null,
        exitGuardActive: false,
        onRequestExit: null,
      });
      return;
    }

    const activeCountdown: CountdownTimerState = sessionState.finishedAt
      ? { ...sessionState.countdown, targetEndAtMs: null, status: 'finished' }
      : sessionState.countdown;

    setCountdownConfig({
      countdown: activeCountdown,
      countdownLabel: 'Revisão Expressa',
      onToggleCountdown: () => {
        void handleToggleExpressCountdown();
      },
      onCountdownExpire: () => {
        void finalizeExpressSession('time_up');
      },
      exitGuardActive: !sessionState.finishedAt,
      onRequestExit: () => setExitConfirmOpen(true),
    });
  }, [
    sessionState,
    isExpressSession,
    setCountdownConfig,
    handleToggleExpressCountdown,
    finalizeExpressSession,
  ]);

  useEffect(() => {
    if (
      !sessionState ||
      !isExpressSession ||
      sessionState.finishedAt ||
      !sessionState.countdown ||
      sessionState.countdown.status !== 'running'
    ) {
      return;
    }
    if (getRemainingMs(sessionState.countdown, clock.nowMs()) === 0) {
      const timerId = globalThis.setTimeout(() => {
        void finalizeExpressSession('time_up');
      }, 0);
      return () => globalThis.clearTimeout(timerId);
    }
    return undefined;
  }, [sessionState, isExpressSession, clock, finalizeExpressSession]);

  const handleSelectOption = useCallback(
    async (optionCode: string) => {
      if (!sessionState || !currentQuestion || currentQuestion.answerStatus === 'annulled' || currentAnswer.confirmed) {
        return;
      }
      const nextAnswer: QuestionSessionAnswerSnapshot = {
        ...currentAnswer,
        selectedOption: optionCode,
      };
      const nextState: ActiveQuestionSessionState = {
        ...sessionState,
        answersByQuestionId: {
          ...sessionState.answersByQuestionId,
          [currentQuestion.id]: nextAnswer,
        },
        updatedAt: clock.nowIso(),
      };
      await persistState(nextState);
    },
    [sessionState, currentQuestion, currentAnswer, clock, persistState],
  );

  const handleToggleStrike = useCallback(
    async (optionCode: string) => {
      if (!sessionState || !currentQuestion || currentAnswer.confirmed) {
        return;
      }
      const struckSet = new Set(currentAnswer.struckOptions);
      if (struckSet.has(optionCode)) {
        struckSet.delete(optionCode);
      } else {
        struckSet.add(optionCode);
      }
      const nextAnswer: QuestionSessionAnswerSnapshot = {
        ...currentAnswer,
        struckOptions: Array.from(struckSet),
      };
      const nextState: ActiveQuestionSessionState = {
        ...sessionState,
        answersByQuestionId: {
          ...sessionState.answersByQuestionId,
          [currentQuestion.id]: nextAnswer,
        },
        updatedAt: clock.nowIso(),
      };
      await persistState(nextState);
    },
    [sessionState, currentQuestion, currentAnswer, clock, persistState],
  );

  const handleConfirmAnswer = useCallback(async () => {
    if (
      !sessionState ||
      !currentQuestion ||
      currentQuestion.answerStatus === 'annulled' ||
      currentAnswer.confirmed ||
      !currentAnswer.selectedOption ||
      busy
    ) {
      return;
    }

    setBusy(true);
    setActionErrorState(null);
    try {
      const elapsedMs = Math.max(0, clock.nowMs() - questionStartedAtRef.current);
      const isCorrect = evaluateQuestionAttempt(currentQuestion, currentAnswer.selectedOption);
      await submitQuestionAttempt({
        storage,
        clock,
        idGenerator,
        accountId,
        sessionId: sessionState.sessionId,
        examProfileId: sessionState.examProfileId,
        question: currentQuestion,
        selectedOption: currentAnswer.selectedOption,
        struckOptions: currentAnswer.struckOptions,
        elapsedMs,
      });

      const nextAnswer: QuestionSessionAnswerSnapshot = {
        ...currentAnswer,
        confirmed: true,
        isCorrect,
        elapsedMs,
      };
      await persistState({
        ...sessionState,
        answersByQuestionId: {
          ...sessionState.answersByQuestionId,
          [currentQuestion.id]: nextAnswer,
        },
        updatedAt: clock.nowIso(),
      });
      await queryClient.invalidateQueries({
        queryKey: questionSessionQueryKeys.pool(accountId, sessionState.examProfileId),
      });
    } catch (error) {
      setActionErrorState({
        questionId: currentQuestion.id,
        message:
          error instanceof Error ? error.message : 'Não foi possível registrar sua resposta.',
      });
    } finally {
      setBusy(false);
    }
  }, [
    sessionState,
    currentQuestion,
    currentAnswer,
    busy,
    clock,
    storage,
    idGenerator,
    accountId,
    persistState,
    queryClient,
  ]);

  const handleAdvanceOrFinish = useCallback(async () => {
    if (!sessionState || !currentQuestion || busy) {
      return;
    }

    const isAnnulled = currentQuestion.answerStatus === 'annulled';
    if (!isAnnulled && !currentAnswer.confirmed) {
      return;
    }

    setBusy(true);
    setActionErrorState(null);
    try {
      const workingAnswers = { ...sessionState.answersByQuestionId };
      if (isAnnulled && !currentAnswer.confirmed) {
        const elapsedMs = Math.max(0, clock.nowMs() - questionStartedAtRef.current);
        await submitQuestionAttempt({
          storage,
          clock,
          idGenerator,
          accountId,
          sessionId: sessionState.sessionId,
          examProfileId: sessionState.examProfileId,
          question: currentQuestion,
          struckOptions: currentAnswer.struckOptions,
          elapsedMs,
        });
        workingAnswers[currentQuestion.id] = {
          ...currentAnswer,
          confirmed: true,
          isCorrect: null,
          elapsedMs,
        };
      }

      const isLast = safeIndex >= sessionQuestions.length - 1;
      const nowIso = clock.nowIso();

      if (isLast) {
        const allEntries = Object.values(workingAnswers);
        const accuracy = computeAttemptAccuracy(allEntries);
        const isExpress = sessionState.mode === 'express_5min' && Boolean(sessionState.countdown);
        const nowMs = clock.nowMs();
        const totalElapsedMs =
          isExpress && sessionState.countdown
            ? getElapsedCountdownMs(sessionState.countdown, nowMs)
            : Math.max(0, Date.parse(nowIso) - Date.parse(sessionState.startedAt));
        const subjectQuery =
          currentSubject?.name ?? (isExpress ? 'Revisão Expressa' : 'Questões reais');
        const finishedCountdown: CountdownTimerState | undefined =
          isExpress && sessionState.countdown
            ? {
                ...sessionState.countdown,
                remainingMs: getRemainingMs(sessionState.countdown, nowMs),
                targetEndAtMs: null,
                status: 'finished',
              }
            : sessionState.countdown;
        await finalizeQuestionSessionLog({
          storage,
          clock,
          idGenerator,
          accountId,
          sessionId: sessionState.sessionId,
          totalQuestions: accuracy.valid > 0 ? accuracy.valid : accuracy.total,
          correctQuestions: accuracy.correct,
          elapsedMs: totalElapsedMs,
          subjectQuery,
          board: currentQuestion.board,
          ...(isExpress ? { mode: 'express_5min' as const } : { mode: 'standard' as const }),
          startedAt: sessionState.startedAt,
        });
        await persistState({
          ...sessionState,
          answersByQuestionId: workingAnswers,
          currentIndex: safeIndex,
          updatedAt: nowIso,
          finishedAt: nowIso,
          finishReason: 'completed',
          ...(finishedCountdown ? { countdown: finishedCountdown } : {}),
        });
        await queryClient.invalidateQueries({
          queryKey: questionSessionQueryKeys.all(accountId),
        });
      } else {
        await persistState({
          ...sessionState,
          answersByQuestionId: workingAnswers,
          currentIndex: safeIndex + 1,
          updatedAt: nowIso,
        });
      }
    } catch (error) {
      setActionErrorState({
        questionId: currentQuestion.id,
        message:
          error instanceof Error
            ? error.message
            : 'Não foi possível avançar para a próxima questão.',
      });
    } finally {
      setBusy(false);
    }
  }, [
    sessionState,
    currentQuestion,
    currentAnswer,
    busy,
    clock,
    storage,
    idGenerator,
    accountId,
    safeIndex,
    sessionQuestions.length,
    currentSubject,
    persistState,
    queryClient,
  ]);

  const handleExplainMore = useCallback(async () => {
    if (!currentQuestion) {
      return;
    }
    const targetQuestionId = currentQuestion.id;
    setExplainState({ questionId: targetQuestionId, loading: true, result: null });
    setActionErrorState(null);
    const result = await requestExplainMore({
      storage,
      accountId,
      question: currentQuestion,
      ...(currentAnswer.selectedOption ? { selectedOption: currentAnswer.selectedOption } : {}),
      ...(currentPassage?.content ? { sharedPassageContent: currentPassage.content } : {}),
      ...(aiRouter ? { aiRouter } : {}),
      isOffline: !isOnline,
    });
    setExplainState({ questionId: targetQuestionId, loading: false, result });
  }, [storage, accountId, currentQuestion, currentAnswer.selectedOption, currentPassage, aiRouter, isOnline]);

  const handleSubmitReport = useCallback(
    async (input: { readonly reason: QuestionReportReason; readonly details: string }) => {
      if (!currentQuestion) {
        return { ok: false as const, error: 'Nenhuma questão selecionada.' };
      }
      const res = await submitQuestionReport({
        storage,
        clock,
        idGenerator,
        accountId,
        questionId: currentQuestion.id,
        reason: input.reason,
        details: input.details,
      });
      if (!res.ok) {
        return res;
      }
      setStatusMessage('Reporte salvo localmente.');
      return { ok: true as const };
    },
    [storage, clock, idGenerator, accountId, currentQuestion],
  );

  const handleSaveErrorEntry = useCallback(
    async (values: ErrorEntryFormValues) => {
      if (!currentQuestion) {
        return { ok: false as const, error: 'Nenhuma questão selecionada.' };
      }
      setSavingErrorEntry(true);
      try {
        const res = await createErrorEntry({
          storage,
          clock,
          idGenerator,
          accountId,
          input: {
            ...(activeExamId ? { examProfileId: activeExamId } : {}),
            questionId: currentQuestion.id,
            subjectId: values.subjectId,
            topicId: values.topicId,
            promptSummary: values.promptSummary,
            ...(values.expectedAnswerSummary.trim()
              ? { expectedAnswerSummary: values.expectedAnswerSummary }
              : {}),
            reason: values.reason,
            ...(values.note.trim() ? { note: values.note } : {}),
            idempotencyKey: `question:${activeExamId ?? 'shared'}:${currentQuestion.id}`,
          },
        });
        if (!res.ok) {
          return res;
        }
        setStatusMessage(
          res.duplicated
            ? 'Esta questão já estava no Caderno de Erros.'
            : 'Registrado no Caderno de Erros.',
        );
        void queryClient.invalidateQueries({ queryKey: errorNotebookQueryKeys.all(accountId) });
        void queryClient.invalidateQueries({ queryKey: ['daily-trail', accountId] });
        return { ok: true as const };
      } finally {
        setSavingErrorEntry(false);
      }
    },
    [currentQuestion, storage, clock, idGenerator, accountId, activeExamId, queryClient],
  );

  const handleSaveNotes = useCallback(
    async (notes: string) => {
      if (!currentTopicLink) {
        return;
      }
      setSavingNotes(true);
      try {
        await saveTopicLinkNotes({ storage, clock, link: currentTopicLink, notes });
        await queryClient.invalidateQueries({
          queryKey: questionSessionQueryKeys.pool(accountId, activeExamId),
        });
      } finally {
        setSavingNotes(false);
      }
    },
    [currentTopicLink, storage, clock, queryClient, accountId, activeExamId],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (
        reportOpen ||
        errorDialogOpen ||
        exitConfirmOpen ||
        quickModalOpen ||
        (!isDesktop && materialOpen) ||
        document.querySelector('[role="dialog"]') !== null
      ) {
        return;
      }
      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }
      if (!currentQuestion || sessionState?.finishedAt) {
        return;
      }

      const key = event.key.toLowerCase();

      if (key === 'm') {
        event.preventDefault();
        toggleMaterial();
        return;
      }

      if (key === 'enter') {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          ((target.tagName === 'BUTTON' && !target.hasAttribute('data-option-letter')) ||
            target.tagName === 'A')
        ) {
          return;
        }
        event.preventDefault();
        if (currentQuestion.answerStatus === 'annulled' || currentAnswer.confirmed) {
          void handleAdvanceOrFinish();
        } else if (currentAnswer.selectedOption) {
          void handleConfirmAnswer();
        }
        return;
      }

      if (key === 'x') {
        const targetCode = focusedOptionRef.current ?? currentAnswer.selectedOption;
        if (targetCode) {
          event.preventDefault();
          void handleToggleStrike(targetCode);
        }
        return;
      }

      const upper = key.toUpperCase();
      if (['A', 'B', 'C', 'D', 'E'].includes(upper)) {
        const matched = currentQuestion.alternatives.find(
          (alt) => getOptionDisplayCode(alt.letter) === upper,
        );
        if (matched) {
          event.preventDefault();
          focusedOptionRef.current = matched.letter;
          void handleSelectOption(matched.letter);
          const btn = document.querySelector<HTMLButtonElement>(
            `button[data-option-letter="${matched.letter}"]`,
          );
          btn?.focus();
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    reportOpen,
    errorDialogOpen,
    exitConfirmOpen,
    quickModalOpen,
    isDesktop,
    materialOpen,
    currentQuestion,
    currentAnswer.confirmed,
    currentAnswer.selectedOption,
    sessionState?.finishedAt,
    toggleMaterial,
    handleAdvanceOrFinish,
    handleConfirmAnswer,
    handleToggleStrike,
    handleSelectOption,
  ]);

  const isLoading =
    profilesLoading || (Boolean(activeExamId) && (poolLoading || sessionLoading));

  const summary = useMemo(() => {
    if (!sessionState) {
      return computeAttemptAccuracy([]);
    }
    return computeAttemptAccuracy(Object.values(sessionState.answersByQuestionId));
  }, [sessionState]);

  if (isLoading) {
    return (
      <div className="guara-page flex min-w-0 flex-col py-12">
        <p role="status" className="text-sm text-muted-foreground">
          Preparando sessão de questões…
        </p>
      </div>
    );
  }

  if (!activeExamId || !sessionState || sessionQuestions.length === 0 || !currentQuestion) {
    return (
      <div className="guara-page flex min-w-0 flex-col items-center gap-5 py-12 text-center">
        <GuaraMascot
          state="empty"
          alt="Lobo-guará aguardando o início de uma sessão de questões."
          size="md"
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Nenhuma sessão ativa
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            Escolha os filtros de matéria, banca e volume ou importe um PDF de prova real para começar.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/estudar/questoes"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Escolher questões
          </Link>
          <Link
            to="/edital/provas/importar-pdf"
            className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
          >
            Importar PDF de prova
          </Link>
        </div>
      </div>
    );
  }

  if (sessionState.finishedAt) {
    if (sessionState.mode === 'express_5min') {
      const durationMs = sessionState.countdown?.durationMs ?? EXPRESS_REVIEW_DURATION_MS;
      const remainingMs = sessionState.countdown?.remainingMs ?? 0;
      const elapsedMs = Math.max(0, durationMs - remainingMs);
      return (
        <ExpressReviewBanner
          answers={Object.values(sessionState.answersByQuestionId)}
          elapsedMs={elapsedMs}
          finishReason={sessionState.finishReason ?? 'completed'}
        />
      );
    }

    return (
      <div
        data-testid="question-session-summary"
        className="guara-page-narrow flex min-w-0 flex-col items-center gap-6 py-12 text-center"
      >
        <GuaraMascot
          state="celebration"
          alt="Lobo-guará celebrando a conclusão da sessão de questões."
          size="md"
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Sessão concluída
          </h1>
          <p className="text-sm text-muted-foreground">
            Suas tentativas foram salvas neste dispositivo.
          </p>
        </div>

        <dl className="grid w-full grid-cols-2 gap-4 border-y border-border py-6 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Questões</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {summary.total}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Acertos</dt>
            <dd className="font-mono text-2xl font-bold tabular text-success">
              {summary.correct}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Aproveitamento</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {summary.accuracyPercent}%
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Anuladas</dt>
            <dd className="font-mono text-2xl font-bold tabular text-muted-foreground">
              {summary.annulled}
            </dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/estudar/questoes"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Nova sessão
          </Link>
          <Link
            to="/hoje"
            className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
          >
            Voltar para Hoje
          </Link>
        </div>
      </div>
    );
  }

  const isAnnulled = currentQuestion.answerStatus === 'annulled';
  const isLastQuestion = safeIndex >= sessionQuestions.length - 1;
  const officialNormalized = normalizeAnswerOption(currentQuestion.officialAnswer);

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <div
        data-testid="questions-zen-layout"
        data-material-open={materialOpen ? 'true' : 'false'}
        className="guara-zen-split min-w-0"
      >
        <article className="flex min-w-0 flex-col gap-6">
          <header className="flex flex-col gap-2 border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                data-testid="question-progress-label"
                className="font-mono text-xs font-semibold tabular text-muted-foreground"
              >
                Questão {safeIndex + 1} de {sessionQuestions.length}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {isAnnulled ? (
                  <Badge variant="warning">Questão anulada pela banca</Badge>
                ) : null}
                {currentQuestion.answerStatus === 'changed' ? (
                  <Badge variant="outline">Gabarito alterado</Badge>
                ) : null}
              </div>
            </div>
            <p
              data-testid="question-official-origin"
              className="text-xs font-semibold text-muted-foreground"
            >
              {currentQuestion.board} · {currentQuestion.year} · {currentQuestion.agency} ·{' '}
              {currentQuestion.role}
            </p>
          </header>

          {statusMessage ? (
            <p role="status" aria-live="polite" className="text-sm font-medium text-success">
              {statusMessage}
            </p>
          ) : null}

          {actionError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {actionError}
            </p>
          ) : null}

          {currentPassage ? (
            <section
              aria-label="Texto-base da questão"
              className="flex flex-col gap-2 border-l-2 border-border pl-4"
            >
              {currentPassage.title ? (
                <h2 className="font-display text-sm font-bold text-foreground">
                  {currentPassage.title}
                </h2>
              ) : null}
              <p className="prose-measure whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
                {currentPassage.content}
              </p>
            </section>
          ) : null}

          <div className="flex flex-col gap-4">
            <h1 className="prose-measure whitespace-pre-wrap break-words font-sans text-base font-medium leading-relaxed text-foreground">
              {currentQuestion.statement}
            </h1>
            <QuestionAssetsGallery
              key={currentQuestion.id}
              assets={currentAssets}
              objectStorage={objectStorage}
            />
          </div>

          <ul aria-label="Alternativas" className="flex flex-col gap-2.5">
            {currentQuestion.alternatives.map((alternative) => {
              const displayCode = getOptionDisplayCode(alternative.letter);
              const isSelected = currentAnswer.selectedOption === alternative.letter;
              const isStruck = currentAnswer.struckOptions.includes(alternative.letter);
              const isOfficial =
                normalizeAnswerOption(alternative.letter) === officialNormalized;

              let feedback: 'none' | 'correct' | 'wrong' = 'none';
              if (currentAnswer.confirmed && !isAnnulled) {
                if (isOfficial) {
                  feedback = 'correct';
                } else if (isSelected && !isOfficial) {
                  feedback = 'wrong';
                }
              }

              return (
                <li
                  key={alternative.letter}
                  className="flex min-w-0 items-stretch gap-2"
                  onContextMenu={(event) => {
                    if (!currentAnswer.confirmed) {
                      event.preventDefault();
                      void handleToggleStrike(alternative.letter);
                    }
                  }}
                >
                  <button
                    type="button"
                    data-option-letter={alternative.letter}
                    aria-pressed={isSelected}
                    aria-label={`Alternativa ${displayCode}: ${alternative.text}`}
                    disabled={currentAnswer.confirmed || isAnnulled}
                    data-selected={isSelected ? 'true' : 'false'}
                    data-feedback={feedback}
                    onFocus={() => {
                      focusedOptionRef.current = alternative.letter;
                    }}
                    onClick={() => void handleSelectOption(alternative.letter)}
                    className={cn(
                      'guara-option-btn guara-pressable flex min-h-12 min-w-0 flex-1 items-start gap-3 px-3.5 py-3 text-left text-sm cursor-pointer disabled:cursor-default',
                      isStruck && !currentAnswer.confirmed ? 'opacity-60' : '',
                    )}
                  >
                    <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm bg-secondary font-mono text-xs font-bold text-foreground">
                      {displayCode}
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 break-words leading-snug',
                        isStruck ? 'line-through' : '',
                      )}
                    >
                      {alternative.text}
                    </span>
                  </button>

                  {!currentAnswer.confirmed && !isAnnulled ? (
                    <button
                      type="button"
                      aria-pressed={isStruck}
                      aria-label={`Riscar alternativa ${displayCode}`}
                      title={`Riscar alternativa ${displayCode} (X)`}
                      onClick={() => void handleToggleStrike(alternative.letter)}
                      className={cn(
                        'guara-pressable inline-flex min-h-12 w-10 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground',
                        isStruck ? 'bg-secondary text-foreground' : 'bg-card',
                      )}
                    >
                      <Strikethrough className="size-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {isAnnulled ? (
            <p
              data-testid="question-annulled-notice"
              className="prose-measure text-sm font-medium text-warning"
            >
              Questão anulada pela banca. Ela não altera sua taxa de acerto e você pode avançar normalmente.
            </p>
          ) : currentAnswer.confirmed ? (
            <div
              data-testid="question-feedback-banner"
              role="status"
              aria-live="polite"
              className={cn(
                'flex items-start gap-2.5 border-l-2 pl-3 text-sm',
                currentAnswer.isCorrect ? 'border-success text-success' : 'border-destructive text-destructive',
              )}
            >
              {currentAnswer.isCorrect ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              )}
              <span className="font-semibold">
                {currentAnswer.isCorrect
                  ? 'Resposta correta.'
                  : currentQuestion.officialAnswer
                    ? `Resposta incorreta. Gabarito oficial: ${getOptionDisplayCode(currentQuestion.officialAnswer as QuestionAlternative['letter'])}.`
                    : 'Resposta registrada sem gabarito oficial.'}
              </span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={toggleMaterial}
                aria-pressed={materialOpen}
              >
                <BookOpen className="size-4" aria-hidden="true" />
                Material
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={explainLoading}
                onClick={() => void handleExplainMore()}
              >
                <Sparkles className="size-4" aria-hidden="true" />
                Explicar melhor
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setReportOpen(true)}
              >
                <Flag className="size-4" aria-hidden="true" />
                Reportar questão
              </Button>
              {currentAnswer.confirmed && currentAnswer.isCorrect === false && !isAnnulled ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setErrorDialogOpen(true)}
                >
                  <BookMarked className="size-4" aria-hidden="true" />
                  Registrar no Caderno de Erros
                </Button>
              ) : null}
            </div>

            {isAnnulled || currentAnswer.confirmed ? (
              <Button
                type="button"
                variant="default"
                size="md"
                disabled={busy}
                onClick={() => void handleAdvanceOrFinish()}
              >
                {isLastQuestion ? 'Finalizar sessão' : 'Próxima questão'}
              </Button>
            ) : (
              <Button
                type="button"
                variant="default"
                size="md"
                disabled={busy || !currentAnswer.selectedOption}
                onClick={() => void handleConfirmAnswer()}
              >
                Confirmar resposta
              </Button>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            Atalhos: A–E ou C/E para escolher · X para riscar · Enter para confirmar ou avançar · M para Material
          </p>

          <ExplainMorePanel
            loading={explainLoading}
            result={explainResult}
            onRetry={() => void handleExplainMore()}
            onClose={() => setExplainState(null)}
          />
        </article>

        <MaterialSplitPanel
          open={materialOpen}
          isDesktop={isDesktop}
          onOpenChange={setMaterialOpen}
          subject={currentSubject}
          topic={currentTopic}
          link={currentTopicLink}
          savingNotes={savingNotes}
          onSaveNotes={handleSaveNotes}
        />
      </div>

      <ReportQuestionDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        onSubmit={handleSubmitReport}
      />

      <ErrorEntryDialog
        open={errorDialogOpen}
        onOpenChange={setErrorDialogOpen}
        subjects={pool?.subjects ?? []}
        topics={pool?.topics ?? []}
        busy={savingErrorEntry}
        prefill={{
          questionId: currentQuestion.id,
          ...(currentQuestion.subjectId ? { subjectId: currentQuestion.subjectId } : {}),
          ...(currentQuestion.topicId ? { topicId: currentQuestion.topicId } : {}),
          promptSummary: currentQuestion.statement.trim().slice(0, ERROR_PROMPT_SUMMARY_MAX_LENGTH),
          ...(currentQuestion.officialAnswer
            ? {
                expectedAnswerSummary: `Gabarito oficial: ${getOptionDisplayCode(currentQuestion.officialAnswer as QuestionAlternative['letter'])}`,
              }
            : {}),
        }}
        onSubmit={handleSaveErrorEntry}
      />

      <Dialog open={exitConfirmOpen} onOpenChange={setExitConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sair da Revisão Expressa?</DialogTitle>
            <DialogDescription>
              Suas tentativas já respondidas ficam salvas neste dispositivo.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}>
              Continuar revisão
            </DialogClose>
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => void finalizeExpressSession('exited', true)}
            >
              Encerrar e sair
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default QuestionsZenSessionPage;

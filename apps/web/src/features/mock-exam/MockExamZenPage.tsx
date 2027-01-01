import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Flag,
  MinusCircle,
  Strikethrough,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  calculatePacing,
  evaluateMockExamItemOutcome,
  type CountdownTimerState,
  type MockExamRun,
  type Question,
  type QuestionAlternative,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, ObjectStoragePort, StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Dialog,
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
  CRYPTO_MOCK_EXAM_ID_GEN,
  SYSTEM_MOCK_EXAM_CLOCK,
  fetchMockExamPool,
  finishMockExam,
  loadMockExamById,
  mockExamQueryKeys,
  saveMockExamAnswer,
  toggleMockExamPause,
} from '../../lib/mock-exam-client';
import { objectStorageAdapter } from '../../lib/question-bank-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { useZenSessionStore } from '../../stores/zen-session.store';
import { QuestionMapDrawer } from './QuestionMapDrawer';

export interface MockExamZenPageProps {
  readonly storage?: StoragePort;
  readonly objectStorage?: ObjectStoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly runIdOverride?: string | undefined;
}

function getOptionDisplayCode(letter: QuestionAlternative['letter']): string {
  if (letter === 'C_TF') return 'C';
  if (letter === 'E_TF') return 'E';
  return letter;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return target.closest('[contenteditable="true"]') !== null;
}

function MockQuestionAssets({
  assets,
  objectStorage,
}: {
  readonly assets: readonly {
    readonly id: string;
    readonly objectKey: string;
    readonly mimeType: 'image/webp';
    readonly altText: string;
  }[];
  readonly objectStorage: ObjectStoragePort;
}) {
  const [urlsById, setUrlsById] = useState<Readonly<Record<string, string>>>({});

  useEffect(() => {
    let active = true;
    const created: string[] = [];

    async function load() {
      const next: Record<string, string> = {};
      for (const asset of assets) {
        try {
          const stored = await objectStorage.get(asset.objectKey);
          if (!stored || !active) continue;
          const bytes = new Uint8Array(stored.data.byteLength);
          bytes.set(stored.data);
          const url = URL.createObjectURL(new Blob([bytes], { type: asset.mimeType }));
          created.push(url);
          next[asset.id] = url;
        } catch {
          // Falha de imagem individual não bloqueia resolução da prova.
        }
      }
      if (active) setUrlsById(next);
    }

    if (assets.length > 0) void load();
    return () => {
      active = false;
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [assets, objectStorage]);

  if (assets.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {assets.map((asset) => {
        const src = urlsById[asset.id];
        if (!src) return null;
        return (
          <img
            key={asset.id}
            src={src}
            alt={asset.altText}
            className="max-h-72 w-auto max-w-full rounded-md border border-border object-contain"
          />
        );
      })}
    </div>
  );
}

function buildCountdownFromRun(run: MockExamRun, nowMs: number): CountdownTimerState {
  if (run.pausedRemainingMs !== null && run.pausedRemainingMs !== undefined) {
    return {
      durationMs: run.durationMs,
      remainingMs: Math.max(0, run.pausedRemainingMs),
      targetEndAtMs: null,
      status: 'paused',
    };
  }
  const remaining = Math.max(0, run.targetEndAtMs - nowMs);
  if (remaining === 0) {
    return {
      durationMs: run.durationMs,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    };
  }
  return {
    durationMs: run.durationMs,
    remainingMs: remaining,
    targetEndAtMs: run.targetEndAtMs,
    status: 'running',
  };
}

export function MockExamZenPage({
  storage = storageAdapter,
  objectStorage = objectStorageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_MOCK_EXAM_CLOCK,
  idGenerator = CRYPTO_MOCK_EXAM_ID_GEN,
  runIdOverride,
}: MockExamZenPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as { readonly id?: string };
  const requestedRunId =
    runIdOverride ?? (typeof search.id === 'string' && search.id.trim().length > 0 ? search.id.trim() : null);

  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const configureZenSession = useZenSessionStore((state) => state.configureZenSession);
  const setCountdownConfig = useZenSessionStore((state) => state.setCountdownConfig);
  const setMapConfig = useZenSessionStore((state) => state.setMapConfig);
  const resetZenSession = useZenSessionStore((state) => state.resetZenSession);

  const [runState, setRunState] = useState<MockExamRun | null>(null);
  const latestRunRef = useRef<MockExamRun | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [currentIndex, setCurrentIndex] = useState(0);
  const [mapOpen, setMapOpen] = useState(false);
  const [exitDialogOpen, setExitDialogOpen] = useState(false);
  const [finishDialogOpen, setFinishDialogOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [pacingNowMs, setPacingNowMs] = useState(() => clock.nowMs());
  const autoFinishedRunRef = useRef<string | null>(null);

  const { data: profiles = [] } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);
  const activeExam = profiles.find((item) => item.id === activeExamId) ?? null;

  const { data: pool, isLoading: loadingPool } = useQuery({
    queryKey: mockExamQueryKeys.pool(accountId, activeExamId),
    queryFn: () => fetchMockExamPool(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const { data: fetchedRun, isLoading: loadingRun } = useQuery({
    queryKey: mockExamQueryKeys.active(accountId, requestedRunId ?? activeExamId),
    queryFn: async () => {
      if (requestedRunId) {
        return loadMockExamById(requestedRunId, storage, accountId);
      }
      return pool?.activeRun ?? null;
    },
    enabled: Boolean(requestedRunId || pool),
  });

  useEffect(() => {
    if (
      fetchedRun &&
      (!latestRunRef.current || latestRunRef.current.id !== fetchedRun.id)
    ) {
      latestRunRef.current = fetchedRun;
      setRunState(fetchedRun);
    }
  }, [fetchedRun]);

  const effectiveRun = runState ?? fetchedRun ?? null;

  // Atualiza instante para cálculo discreto de ritmo (não renderiza segundo relógio)
  useEffect(() => {
    if (!effectiveRun || effectiveRun.status !== 'in_progress') {
      return undefined;
    }
    const id = globalThis.setInterval(() => {
      setPacingNowMs(clock.nowMs());
    }, 5000);
    return () => globalThis.clearInterval(id);
  }, [effectiveRun, clock]);

  const questions = useMemo(() => {
    if (!effectiveRun || !pool) return [];
    const byId = new Map<string, Question>();
    for (const q of pool.questions) {
      if (!q.deletedAt && q.origin === 'real_exam') {
        byId.set(q.id, q);
      }
    }
    return effectiveRun.questionIds
      .map((id) => byId.get(id))
      .filter((q): q is Question => q !== undefined);
  }, [effectiveRun, pool]);

  const handleFinishExam = useCallback(async () => {
    const activeRun = latestRunRef.current ?? effectiveRun;
    if (!activeRun || finishing) return;
    setFinishing(true);
    try {
      await saveQueueRef.current;
      const result = await finishMockExam({
        storage,
        clock,
        idGenerator,
        accountId,
        runId: activeRun.id,
        cutoffScore: activeExam?.cutoffScore ?? null,
      });
      await queryClient.invalidateQueries({ queryKey: mockExamQueryKeys.all(accountId) });
      if (result.ok) {
        latestRunRef.current = result.run;
        setRunState(result.run);
        void navigate({
          to: '/estudar/simulado/boletim',
          search: { id: result.run.id },
          replace: true,
        });
      }
    } finally {
      setFinishing(false);
    }
  }, [effectiveRun, finishing, storage, clock, idGenerator, accountId, activeExam, queryClient, navigate]);

  const handleTogglePause = useCallback(async () => {
    const activeRun = latestRunRef.current ?? effectiveRun;
    if (!activeRun || activeRun.mode === 'real_exam') return;
    await saveQueueRef.current;
    const res = await toggleMockExamPause({
      storage,
      clock,
      accountId,
      runId: activeRun.id,
    });
    if (res.ok) {
      latestRunRef.current = res.run;
      setRunState(res.run);
      setPacingNowMs(clock.nowMs());
    }
  }, [effectiveRun, storage, clock, accountId]);

  // Se o simulado já estiver concluído ou o prazo tiver expirado ao recarregar, entrega automaticamente
  useEffect(() => {
    if (!effectiveRun) return;
    if (effectiveRun.status === 'completed') {
      void navigate({
        to: '/estudar/simulado/boletim',
        search: { id: effectiveRun.id },
        replace: true,
      });
      return;
    }
    if (
      effectiveRun.status === 'in_progress' &&
      (effectiveRun.pausedRemainingMs === null || effectiveRun.pausedRemainingMs === undefined) &&
      effectiveRun.targetEndAtMs <= clock.nowMs() &&
      autoFinishedRunRef.current !== effectiveRun.id
    ) {
      autoFinishedRunRef.current = effectiveRun.id;
      void handleFinishExam();
    }
  }, [effectiveRun, clock, navigate, handleFinishExam]);

  const answeredCount = useMemo(() => {
    if (!effectiveRun) return 0;
    let count = 0;
    for (const qid of effectiveRun.questionIds) {
      const ans = effectiveRun.answers[qid];
      if (ans && !ans.isBlank && ans.selectedOption) {
        count += 1;
      }
    }
    return count;
  }, [effectiveRun]);

  const unansweredCount = useMemo(() => {
    if (!effectiveRun) return 0;
    let count = 0;
    for (const qid of effectiveRun.questionIds) {
      const ans = effectiveRun.answers[qid];
      if (!ans || (!ans.isBlank && !ans.selectedOption)) {
        count += 1;
      }
    }
    return count;
  }, [effectiveRun]);

  const countdown = useMemo(() => {
    if (!effectiveRun) return null;
    return buildCountdownFromRun(effectiveRun, clock.nowMs());
  }, [effectiveRun, clock]);

  const pacing = useMemo(() => {
    if (!effectiveRun || questions.length === 0) {
      return { targetSecondsPerQuestion: 0, currentAvgSecondsPerQuestion: 0, isAboveTarget: false };
    }
    const remainingMs =
      effectiveRun.pausedRemainingMs !== null && effectiveRun.pausedRemainingMs !== undefined
        ? Math.max(0, effectiveRun.pausedRemainingMs)
        : Math.max(0, effectiveRun.targetEndAtMs - pacingNowMs);
    const elapsedMs = Math.min(
      effectiveRun.durationMs,
      Math.max(0, effectiveRun.durationMs - remainingMs),
    );
    return calculatePacing({
      durationMs: effectiveRun.durationMs,
      totalQuestions: questions.length,
      elapsedMs,
      answeredCount,
    });
  }, [effectiveRun, questions.length, pacingNowMs, answeredCount]);

  // Configura ZenBar (exatamente 1 cronômetro, zero botão Pausar em Prova real)
  useEffect(() => {
    if (!effectiveRun || questions.length === 0) {
      resetZenSession();
      return undefined;
    }
    configureZenSession({
      hasMaterialControl: false,
      progressRatio: (currentIndex + 1) / questions.length,
    });
    setCountdownConfig({
      countdown,
      countdownLabel:
        effectiveRun.mode === 'real_exam' ? 'Simulado · Prova real' : 'Simulado · Treino',
      onToggleCountdown: effectiveRun.mode === 'training' ? () => void handleTogglePause() : null,
      onCountdownExpire: () => {
        if (autoFinishedRunRef.current !== effectiveRun.id) {
          autoFinishedRunRef.current = effectiveRun.id;
          void handleFinishExam();
        }
      },
      hidePauseButton: effectiveRun.mode === 'real_exam',
      pacingAlertLabel: null,
      exitGuardActive: true,
      onRequestExit: () => setExitDialogOpen(true),
    });
    setMapConfig({
      hasMapControl: true,
      mapLabel: `${currentIndex + 1} / ${questions.length}`,
      onOpenMap: () => setMapOpen(true),
    });
    return undefined;
  }, [
    effectiveRun,
    questions.length,
    currentIndex,
    countdown,
    configureZenSession,
    setCountdownConfig,
    setMapConfig,
    resetZenSession,
    handleTogglePause,
    handleFinishExam,
  ]);

  useEffect(() => {
    return () => {
      resetZenSession();
    };
  }, [resetZenSession]);

  const currentQuestion = questions[currentIndex] ?? null;
  const currentAnswer = currentQuestion && effectiveRun
    ? effectiveRun.answers[currentQuestion.id]
    : undefined;

  const persistAnswer = useCallback(
    (patch: {
      readonly selectedOption?: string | null;
      readonly isBlank?: boolean;
      readonly flaggedForReview?: boolean;
      readonly struckOptions?: readonly string[];
    }) => {
      const baseRun = latestRunRef.current ?? effectiveRun;
      if (!baseRun || !currentQuestion) return;

      const questionId = currentQuestion.id;
      const previous = baseRun.answers[questionId];
      const nextIsBlank = patch.isBlank ?? previous?.isBlank ?? false;
      const nextSelected = nextIsBlank
        ? null
        : patch.selectedOption !== undefined
          ? patch.selectedOption
          : (previous?.selectedOption ?? null);
      const nextFlagged = patch.flaggedForReview ?? previous?.flaggedForReview ?? false;
      const nextStruck = patch.struckOptions ?? previous?.struckOptions;
      const nowIso = clock.nowIso();

      const optimisticAnswer = {
        questionId,
        selectedOption: nextSelected,
        isBlank: nextIsBlank || nextSelected === null,
        flaggedForReview: nextFlagged,
        ...(nextStruck !== undefined ? { struckOptions: [...nextStruck] } : {}),
        answeredAt: nowIso,
      };
      const optimisticRun: MockExamRun = {
        ...baseRun,
        answers: {
          ...baseRun.answers,
          [questionId]: optimisticAnswer,
        },
        updatedAt: nowIso,
        revision: baseRun.revision + 1,
      };

      latestRunRef.current = optimisticRun;
      setRunState(optimisticRun);
      setPacingNowMs(clock.nowMs());

      saveQueueRef.current = saveQueueRef.current.then(async () => {
        const res = await saveMockExamAnswer({
          storage,
          clock,
          accountId,
          runId: optimisticRun.id,
          questionId,
          selectedOption: optimisticAnswer.selectedOption,
          isBlank: optimisticAnswer.isBlank,
          flaggedForReview: optimisticAnswer.flaggedForReview,
          ...(nextStruck !== undefined ? { struckOptions: [...nextStruck] } : {}),
        });
        if (res.ok && latestRunRef.current?.id === res.run.id) {
          if (res.run.revision >= latestRunRef.current.revision) {
            latestRunRef.current = res.run;
            setRunState(res.run);
          }
        }
      });
    },
    [effectiveRun, currentQuestion, storage, clock, accountId],
  );

  // Atalhos de teclado seguros (desabilitados em inputs e diálogos abertos)
  useEffect(() => {
    if (!currentQuestion || !effectiveRun) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (exitDialogOpen || finishDialogOpen || mapOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === 'm') {
        event.preventDefault();
        setMapOpen(true);
        return;
      }
      if (key === 'arrowleft') {
        event.preventDefault();
        setCurrentIndex((idx) => Math.max(0, idx - 1));
        return;
      }
      if (key === 'arrowright') {
        event.preventDefault();
        setCurrentIndex((idx) => Math.min(questions.length - 1, idx + 1));
        return;
      }

      const alternatives =
        currentQuestion.alternatives.length > 0
          ? currentQuestion.alternatives
          : effectiveRun.format === 'cebraspe'
            ? ([
                { letter: 'C_TF', text: 'Certo' },
                { letter: 'E_TF', text: 'Errado' },
              ] as const)
            : [];

      const match = alternatives.find(
        (alt) => getOptionDisplayCode(alt.letter).toLowerCase() === key,
      );
      if (match) {
        event.preventDefault();
        persistAnswer({
          selectedOption: match.letter,
          isBlank: false,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentQuestion,
    effectiveRun,
    exitDialogOpen,
    finishDialogOpen,
    mapOpen,
    questions.length,
    persistAnswer,
  ]);

  if (loadingPool || loadingRun) {
    return (
      <div className="guara-page flex items-center justify-center py-12" role="status">
        <p className="text-sm text-muted-foreground">Carregando prova…</p>
      </div>
    );
  }

  if (!effectiveRun || questions.length === 0 || !currentQuestion) {
    return (
      <div className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center">
        <GuaraMascot state="empty" size="md" alt="Guará sem simulado ativo" />
        <h1 className="font-display text-2xl font-bold text-foreground">
          Nenhum simulado ativo
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Configure formato, quantidade e tempo antes de iniciar uma nova prova.
        </p>
        <Link
          to="/estudar/simulado"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Configurar simulado
        </Link>
      </div>
    );
  }

  const passage = currentQuestion.sharedPassageId
    ? pool?.passages.find((p) => p.id === currentQuestion.sharedPassageId)
    : undefined;

  const questionAssets = (pool?.assets ?? []).filter((asset) =>
    currentQuestion.assetIds.includes(asset.id),
  );

  const alternatives: readonly QuestionAlternative[] =
    currentQuestion.alternatives.length > 0
      ? currentQuestion.alternatives
      : effectiveRun.format === 'cebraspe'
        ? [
            { letter: 'C_TF', text: 'Certo' },
            { letter: 'E_TF', text: 'Errado' },
          ]
        : [];

  const struckSet = new Set(currentAnswer?.struckOptions ?? []);
  const isFlagged = currentAnswer?.flaggedForReview === true;
  const isBlank = currentAnswer?.isBlank === true;
  const isLastQuestion = currentIndex === questions.length - 1;

  // No modo Prova real nunca avaliamos nem vazamos gabarito antes da entrega
  const showTrainingFeedback =
    effectiveRun.mode === 'training' &&
    !isBlank &&
    Boolean(currentAnswer?.selectedOption);
  const trainingOutcome = showTrainingFeedback
    ? evaluateMockExamItemOutcome(currentQuestion, currentAnswer)
    : null;

  return (
    <div className="guara-page-narrow flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-mono tabular">
            Questão {currentIndex + 1} de {questions.length}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {currentQuestion.board} · {currentQuestion.year} · {currentQuestion.agency}
          </span>
        </div>

        {pacing.isAboveTarget ? (
          <Badge
            variant="warning"
            data-testid="mock-pacing-alert"
            className="gap-1"
          >
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            <span>Ritmo acima do alvo</span>
          </Badge>
        ) : null}
      </div>

      {passage ? (
        <section
          aria-label="Texto-base compartilhado"
          className="rounded-lg border border-border bg-secondary p-4 text-sm leading-relaxed text-foreground"
        >
          {passage.title ? (
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {passage.title}
            </h2>
          ) : null}
          <p className="whitespace-pre-line">{passage.content}</p>
        </section>
      ) : null}

      <MockQuestionAssets assets={questionAssets} objectStorage={objectStorage} />

      <article className="flex flex-col gap-5">
        <p className="text-base leading-relaxed text-foreground whitespace-pre-line">
          {currentQuestion.statement}
        </p>

        <div className="flex flex-col gap-2.5">
          {alternatives.map((alternative) => {
            const code = getOptionDisplayCode(alternative.letter);
            const selected = !isBlank && currentAnswer?.selectedOption === alternative.letter;
            const struck = struckSet.has(alternative.letter);

            const feedbackAttr =
              trainingOutcome === 'correct' && selected
                ? 'correct'
                : trainingOutcome === 'wrong' && selected
                  ? 'wrong'
                  : 'none';

            return (
              <div key={alternative.letter} className="flex items-stretch gap-2">
                <button
                  type="button"
                  aria-pressed={selected}
                  data-selected={selected ? 'true' : 'false'}
                  data-feedback={feedbackAttr}
                  onClick={() => {
                    persistAnswer({
                      selectedOption: alternative.letter,
                      isBlank: false,
                    });
                  }}
                  className={cn(
                    'guara-option-btn guara-pressable flex min-w-0 flex-1 cursor-pointer items-start gap-3 px-4 py-3 text-left text-sm',
                    struck && 'opacity-55 line-through',
                  )}
                >
                  <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-border bg-secondary font-mono text-xs font-bold text-foreground">
                    {code}
                  </span>
                  <span className="min-w-0 flex-1 leading-snug">{alternative.text}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={struck}
                  aria-label={`Riscar alternativa ${code}`}
                  onClick={() => {
                    const next = new Set(struckSet);
                    if (next.has(alternative.letter)) {
                      next.delete(alternative.letter);
                    } else {
                      next.add(alternative.letter);
                    }
                    persistAnswer({
                      struckOptions: Array.from(next),
                    });
                  }}
                  className={cn(
                    'guara-pressable inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md border',
                    struck
                      ? 'border-warning-border bg-warning-soft text-warning'
                      : 'border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground',
                  )}
                >
                  <Strikethrough className="size-4" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {effectiveRun.format === 'cebraspe' ? (
            <Button
              type="button"
              variant={isBlank ? 'secondary' : 'outline'}
              size="sm"
              aria-pressed={isBlank}
              onClick={() => {
                persistAnswer({
                  selectedOption: null,
                  isBlank: true,
                });
              }}
              className="gap-1.5"
            >
              <MinusCircle className="size-4" aria-hidden="true" />
              <span>Deixar em branco</span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant={isFlagged ? 'secondary' : 'outline'}
            size="sm"
            aria-pressed={isFlagged}
            onClick={() => {
              persistAnswer({
                flaggedForReview: !isFlagged,
              });
            }}
            className="gap-1.5"
          >
            <Flag className="size-4" aria-hidden="true" />
            <span>{isFlagged ? 'Dúvida marcada' : 'Marcar como dúvida'}</span>
          </Button>
        </div>

        {showTrainingFeedback && trainingOutcome ? (
          <div
            data-testid="mock-training-feedback"
            className={cn(
              'rounded-lg border px-4 py-3 text-sm font-medium',
              trainingOutcome === 'correct'
                ? 'border-success-border bg-success-soft text-success'
                : trainingOutcome === 'annulled'
                  ? 'border-warning-border bg-warning-soft text-warning'
                  : 'border-destructive-border bg-destructive-soft text-destructive',
            )}
          >
            {trainingOutcome === 'correct'
              ? 'Resposta correta.'
              : trainingOutcome === 'annulled'
                ? 'Questão anulada pela banca — não penaliza sua nota.'
                : 'Resposta incorreta. Revise o conceito após finalizar a prova.'}
          </div>
        ) : null}
      </article>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={currentIndex === 0}
            onClick={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
            className="gap-1"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            <span>Anterior</span>
          </Button>
          {!isLastQuestion ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setCurrentIndex((idx) => Math.min(questions.length - 1, idx + 1))}
              className="gap-1"
            >
              <span>Próxima</span>
              <ChevronRight className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>

        <Button
          type="button"
          variant={isLastQuestion ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFinishDialogOpen(true)}
        >
          Entregar prova
        </Button>
      </footer>

      <QuestionMapDrawer
        open={mapOpen}
        onOpenChange={setMapOpen}
        questionIds={effectiveRun.questionIds}
        answers={effectiveRun.answers}
        currentIndex={currentIndex}
        onSelectIndex={setCurrentIndex}
      />

      <Dialog open={exitDialogOpen} onOpenChange={setExitDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sair da prova?</DialogTitle>
            <DialogDescription>
              Suas respostas já estão salvas. No modo Prova real, o relógio continua correndo enquanto você estiver fora.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setExitDialogOpen(false)}
            >
              Continuar prova
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setExitDialogOpen(false);
                void navigate({ to: '/estudar/simulado' });
              }}
            >
              Sair mesmo assim
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={finishDialogOpen} onOpenChange={setFinishDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Entregar simulado?</DialogTitle>
            <DialogDescription>
              {unansweredCount > 0
                ? `Há ${unansweredCount} ${unansweredCount === 1 ? 'questão sem resposta' : 'questões sem resposta'}. Ao entregar, você será levado ao boletim final.`
                : 'Todas as questões foram revisadas. Ao entregar, você verá o boletim completo.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFinishDialogOpen(false)}
            >
              Voltar à prova
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={finishing}
              onClick={() => {
                setFinishDialogOpen(false);
                void handleFinishExam();
              }}
            >
              {finishing ? 'Entregando…' : 'Confirmar entrega'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default MockExamZenPage;

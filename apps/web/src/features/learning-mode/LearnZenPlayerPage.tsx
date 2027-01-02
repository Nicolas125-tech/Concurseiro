import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { Lightbulb } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ERROR_PROMPT_SUMMARY_MAX_LENGTH,
  MASTERY_LEVEL_LABELS,
  answerExercise,
  createLessonRun,
  normalizeExerciseAnswer,
  type LessonRunState,
  type MasteryLevel,
  type MicroLesson,
  type MiniExercise,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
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
import { dailyTrailQueryKeys } from '../../lib/daily-trail-client';
import { dashboardQueryKeys } from '../../lib/dashboard-client';
import { createErrorEntry, errorNotebookQueryKeys } from '../../lib/error-notebook-client';
import { gamificationQueryKeys } from '../../lib/gamification-client';
import {
  CRYPTO_LEARNING_ID_GEN,
  SYSTEM_LEARNING_CLOCK,
  fetchLearningLessons,
  finalizeMicroLesson,
  learningModeQueryKeys,
} from '../../lib/learning-mode-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { useZenSessionStore } from '../../stores/zen-session.store';
import { FillBlankChipsExercise } from './FillBlankChipsExercise';
import { LearnFeedbackPanel } from './LearnFeedbackPanel';

export interface LearnZenPlayerPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly lessonIdOverride?: string;
}

interface FeedbackState {
  readonly isCorrect: boolean;
  readonly explanation: string;
  readonly nextRun: LessonRunState;
  readonly sentToErrorNotebook: boolean;
  readonly sendingToErrorNotebook: boolean;
  readonly errorNotebookMessage: string | null;
  readonly errorNotebookError: string | null;
}

interface CompletionState {
  readonly saving: boolean;
  readonly saved: boolean;
  readonly masteryLevel: MasteryLevel | null;
  readonly xpAwarded: number | null;
  readonly error: string | null;
}

const MCQ_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName.toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const control = target.closest('button, a');
  if (!control) {
    return false;
  }
  if (control instanceof HTMLButtonElement && control.disabled) {
    return false;
  }
  return true;
}

function shouldAllowMultipleChips(exercise: MiniExercise): boolean {
  const blankCount = (exercise.prompt.match(/_{3,}/g) ?? []).length;
  if (blankCount > 1) {
    return true;
  }
  const expectedNorm = normalizeExerciseAnswer(exercise.correctAnswer);
  if (!expectedNorm.includes(' ')) {
    return false;
  }
  const chips = exercise.chips ?? [];
  return chips.every((chip) => normalizeExerciseAnswer(chip) !== expectedNorm);
}

function getTrueFalseShortcutCode(option: string, index: number): 'C' | 'E' {
  const norm = normalizeExerciseAnswer(option);
  if (norm.startsWith('c')) {
    return 'C';
  }
  if (norm.startsWith('e')) {
    return 'E';
  }
  return index === 0 ? 'C' : 'E';
}

export function LearnZenPlayerPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_LEARNING_CLOCK,
  idGenerator = CRYPTO_LEARNING_ID_GEN,
  lessonIdOverride,
}: LearnZenPlayerPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const params = useParams({ strict: false }) as { readonly licaoId?: string };
  const requestedLessonId = (lessonIdOverride ?? params.licaoId ?? '').trim();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const quickModalOpen = useUiStore((state) => state.quickModalOpen);
  const accountId = accountIdProp ?? storeAccountId;

  const configureZenSession = useZenSessionStore((state) => state.configureZenSession);
  const setProgressRatio = useZenSessionStore((state) => state.setProgressRatio);
  const setComboCount = useZenSessionStore((state) => state.setComboCount);
  const setCountdownConfig = useZenSessionStore((state) => state.setCountdownConfig);
  const resetZenSession = useZenSessionStore((state) => state.resetZenSession);

  const [phase, setPhase] = useState<'cards' | 'exercise' | 'completed'>('cards');
  const [run, setRun] = useState<LessonRunState | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [selectedChips, setSelectedChips] = useState<readonly string[]>([]);
  const [hintVisible, setHintVisible] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [completion, setCompletion] = useState<CompletionState>({
    saving: false,
    saved: false,
    masteryLevel: null,
    xpAwarded: null,
    error: null,
  });

  const initializedLessonIdRef = useRef<string | null>(null);
  const completionKeyRef = useRef<string>('');
  const finalizingRef = useRef(false);

  const { data, isLoading } = useQuery({
    queryKey: learningModeQueryKeys.list(accountId, undefined),
    queryFn: () => fetchLearningLessons({ storage, accountId }),
  });

  const lesson: MicroLesson | null = useMemo(() => {
    const list = data?.lessons ?? [];
    if (!requestedLessonId) {
      return null;
    }
    const exact = list.find((item) => item.id === requestedLessonId);
    if (exact) {
      return exact;
    }
    if (requestedLessonId === 'sessao' && list.length > 0) {
      return list[0] ?? null;
    }
    return null;
  }, [data?.lessons, requestedLessonId]);

  const initialMasteryLevel: MasteryLevel = useMemo(() => {
    if (!lesson) {
      return 'beginner';
    }
    return data?.masteryByTopicId[lesson.topicId]?.masteryLevel ?? 'beginner';
  }, [data?.masteryByTopicId, lesson]);

  useEffect(() => {
    if (!lesson || initializedLessonIdRef.current === lesson.id) {
      return;
    }
    initializedLessonIdRef.current = lesson.id;
    completionKeyRef.current = idGenerator.generate();
    setRun(createLessonRun(lesson));
    setPhase(lesson.cards.length > 0 ? 'cards' : 'exercise');
    setSelectedOption(null);
    setSelectedChips([]);
    setHintVisible(false);
    setValidationError(null);
    setFeedback(null);
    setCompletion({
      saving: false,
      saved: false,
      masteryLevel: null,
      xpAwarded: null,
      error: null,
    });
  }, [idGenerator, lesson]);

  useEffect(() => {
    configureZenSession({ hasMaterialControl: false, progressRatio: 0 });
    setComboCount(0);
    return () => {
      resetZenSession();
    };
  }, [configureZenSession, resetZenSession, setComboCount]);

  const effectiveRun = feedback ? feedback.nextRun : run;
  const totalExercises = effectiveRun?.totalExercises ?? lesson?.exercises.length ?? 0;
  const completedCount = effectiveRun?.correctExerciseIds.length ?? 0;
  const liveCombo = effectiveRun?.comboCount ?? 0;

  useEffect(() => {
    const ratio =
      phase === 'completed'
        ? 1
        : totalExercises > 0
          ? completedCount / totalExercises
          : 0;
    setProgressRatio(ratio);
  }, [completedCount, phase, setProgressRatio, totalExercises]);

  useEffect(() => {
    setComboCount(liveCombo);
  }, [liveCombo, setComboCount]);

  const handleRequestExit = useCallback(() => {
    setExitConfirmOpen(true);
  }, []);

  useEffect(() => {
    const guardActive = Boolean(lesson) && phase !== 'completed';
    setCountdownConfig({
      countdown: null,
      countdownLabel: null,
      onToggleCountdown: null,
      onCountdownExpire: null,
      exitGuardActive: guardActive,
      onRequestExit: guardActive ? handleRequestExit : null,
    });
  }, [handleRequestExit, lesson, phase, setCountdownConfig]);

  const currentExercise: MiniExercise | null =
    phase === 'exercise' ? run?.pendingQueue[0] ?? null : null;

  const persistCompletion = useCallback(
    async (targetLesson: MicroLesson, completedRun: LessonRunState) => {
      if (finalizingRef.current) {
        return;
      }
      finalizingRef.current = true;
      setCompletion({
        saving: true,
        saved: false,
        masteryLevel: null,
        xpAwarded: null,
        error: null,
      });

      try {
        const result = await finalizeMicroLesson({
          storage,
          clock,
          idGenerator,
          accountId,
          lesson: targetLesson,
          run: completedRun,
          completionIdempotencyKey: completionKeyRef.current || targetLesson.id,
        });
        if (!result.ok) {
          setCompletion({
            saving: false,
            saved: false,
            masteryLevel: null,
            xpAwarded: null,
            error: result.error,
          });
          return;
        }
        setCompletion({
          saving: false,
          saved: true,
          masteryLevel: result.mastery.masteryLevel,
          xpAwarded: result.xpAwarded,
          error: null,
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: learningModeQueryKeys.all(accountId) }),
          queryClient.invalidateQueries({ queryKey: gamificationQueryKeys.all(accountId) }),
          queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.all(accountId) }),
          queryClient.invalidateQueries({ queryKey: dailyTrailQueryKeys.all(accountId) }),
        ]);
      } catch {
        setCompletion({
          saving: false,
          saved: false,
          masteryLevel: null,
          xpAwarded: null,
          error: 'Não foi possível salvar a conclusão da micro-lição agora. Tente novamente.',
        });
      } finally {
        finalizingRef.current = false;
      }
    },
    [accountId, clock, idGenerator, queryClient, storage],
  );

  const handleConfirm = useCallback(() => {
    if (!currentExercise || !run || feedback) {
      return;
    }

    let rawAnswer = '';
    if (currentExercise.format === 'fill_blank_chips') {
      rawAnswer = selectedChips.join(' ');
      if (normalizeExerciseAnswer(rawAnswer).length === 0) {
        setValidationError('Selecione pelo menos um chip para completar a lacuna.');
        return;
      }
    } else {
      if (!selectedOption) {
        setValidationError(
          currentExercise.format === 'true_false'
            ? 'Escolha Certo ou Errado antes de confirmar.'
            : 'Selecione uma alternativa antes de confirmar.',
        );
        return;
      }
      rawAnswer = selectedOption;
    }

    setValidationError(null);
    const evaluated = answerExercise({
      run,
      answer: rawAnswer,
      masteryLevel: initialMasteryLevel,
    });

    setFeedback({
      isCorrect: evaluated.isCorrect,
      explanation: evaluated.explanation,
      nextRun: evaluated.run,
      sentToErrorNotebook: false,
      sendingToErrorNotebook: false,
      errorNotebookMessage: null,
      errorNotebookError: null,
    });
  }, [currentExercise, feedback, initialMasteryLevel, run, selectedChips, selectedOption]);

  const handleAdvance = useCallback(() => {
    if (!feedback || !lesson) {
      return;
    }
    const nextRun = feedback.nextRun;
    setRun(nextRun);
    setFeedback(null);
    setSelectedOption(null);
    setSelectedChips([]);
    setHintVisible(false);
    setValidationError(null);

    if (nextRun.completed) {
      setPhase('completed');
      void persistCompletion(lesson, nextRun);
    }
  }, [feedback, lesson, persistCompletion]);

  const handleSendToErrorNotebook = useCallback(async () => {
    if (!lesson || !currentExercise || !feedback || feedback.sentToErrorNotebook || feedback.sendingToErrorNotebook) {
      return;
    }
    setFeedback((prev) =>
      prev
        ? {
            ...prev,
            sendingToErrorNotebook: true,
            errorNotebookError: null,
            errorNotebookMessage: null,
          }
        : prev,
    );

    try {
      const promptSummary = currentExercise.prompt
        .trim()
        .slice(0, ERROR_PROMPT_SUMMARY_MAX_LENGTH);
      const result = await createErrorEntry({
        storage,
        clock,
        idGenerator,
        accountId,
        input: {
          subjectId: lesson.subjectId,
          topicId: lesson.topicId,
          promptSummary: promptSummary.length >= 3 ? promptSummary : lesson.title,
          expectedAnswerSummary: currentExercise.correctAnswer,
          reason: 'theory_gap',
          note: 'Enviado durante micro-lição de fixação.',
          idempotencyKey: `learn:${lesson.id}:${currentExercise.id}`,
        },
      });
      if (!result.ok) {
        setFeedback((prev) =>
          prev
            ? {
                ...prev,
                sendingToErrorNotebook: false,
                errorNotebookError: result.error,
              }
            : prev,
        );
        return;
      }

      setFeedback((prev) =>
        prev
          ? {
              ...prev,
              sentToErrorNotebook: true,
              sendingToErrorNotebook: false,
              errorNotebookMessage: result.duplicated
                ? 'Este item já estava salvo no Caderno de Erros.'
                : 'Salvo no Caderno de Erros.',
            }
          : prev,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: errorNotebookQueryKeys.all(accountId) }),
        queryClient.invalidateQueries({ queryKey: ['daily-trail', accountId] }),
      ]);
    } catch {
      setFeedback((prev) =>
        prev
          ? {
              ...prev,
              sendingToErrorNotebook: false,
              errorNotebookError: 'Não foi possível salvar no Caderno de Erros agora.',
            }
          : prev,
      );
    }
  }, [accountId, clock, currentExercise, feedback, idGenerator, lesson, queryClient, storage]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        exitConfirmOpen ||
        quickModalOpen
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]') !== null) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }
      if (phase !== 'exercise' || !currentExercise) {
        return;
      }

      const key = event.key.toLowerCase();

      if (key === 'enter') {
        if (isInteractiveActivationTarget(event.target)) {
          return;
        }
        event.preventDefault();
        if (feedback) {
          handleAdvance();
        } else {
          handleConfirm();
        }
        return;
      }

      if (feedback) {
        return;
      }

      if (currentExercise.format === 'mcq_commented') {
        const idx = MCQ_LETTERS.findIndex((letter) => letter.toLowerCase() === key);
        const options = currentExercise.options ?? [];
        const picked = idx >= 0 ? options[idx] : undefined;
        if (picked !== undefined) {
          event.preventDefault();
          setSelectedOption(picked);
          setValidationError(null);
        }
        return;
      }

      if (currentExercise.format === 'true_false') {
        const options = currentExercise.options ?? ['Certo', 'Errado'];
        if (key === 'c') {
          const opt =
            options.find((item, idx) => getTrueFalseShortcutCode(item, idx) === 'C') ?? options[0];
          if (opt !== undefined) {
            event.preventDefault();
            setSelectedOption(opt);
            setValidationError(null);
          }
        } else if (key === 'e') {
          const opt =
            options.find((item, idx) => getTrueFalseShortcutCode(item, idx) === 'E') ?? options[1];
          if (opt !== undefined) {
            event.preventDefault();
            setSelectedOption(opt);
            setValidationError(null);
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentExercise,
    exitConfirmOpen,
    feedback,
    handleAdvance,
    handleConfirm,
    phase,
    quickModalOpen,
  ]);

  if (isLoading) {
    return (
      <div className="guara-page-narrow flex min-w-0 flex-col py-12">
        <p role="status" className="text-sm text-muted-foreground">
          Preparando micro-lição…
        </p>
      </div>
    );
  }

  if (!lesson || !run) {
    return (
      <div
        data-testid="learn-not-found"
        className="guara-page-narrow flex min-w-0 flex-col items-center gap-5 py-12 text-center"
      >
        <GuaraMascot
          state="empty"
          size="md"
          alt="Lobo-guará aguardando o retorno ao catálogo de micro-lições."
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Micro-lição não encontrada
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            Esta lição não está disponível no cache local deste dispositivo ou o endereço não existe mais.
          </p>
        </div>
        <Link
          to="/estudar/aprender"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Voltar para Aprender
        </Link>
      </div>
    );
  }

  const exitDialog = (
    <Dialog open={exitConfirmOpen} onOpenChange={setExitConfirmOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sair da micro-lição?</DialogTitle>
          <DialogDescription>
            O XP de lições já concluídas permanece salvo. Você pode voltar para esta micro-lição a qualquer momento no cache local.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}>
            Continuar lição
          </DialogClose>
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => {
              setExitConfirmOpen(false);
              void navigate({ to: '/estudar/aprender' });
            }}
          >
            Sair para Aprender
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (phase === 'completed') {
    const masteryLabel = completion.masteryLevel
      ? MASTERY_LEVEL_LABELS[completion.masteryLevel]
      : MASTERY_LEVEL_LABELS[initialMasteryLevel];
    return (
      <div
        data-testid="learn-completed-screen"
        className="guara-page-narrow flex min-w-0 flex-col items-center gap-6 py-10 text-center"
      >
        <GuaraMascot
          state="celebration"
          size="md"
          alt="Lobo-guará celebrando a conclusão da micro-lição."
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Micro-lição concluída
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            {lesson.title}
          </p>
        </div>

        <dl className="grid w-full grid-cols-2 gap-4 border-y border-border py-5 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">1ª tentativa</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {run.firstTryAccuracyPercent}%
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Maior combo</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {run.maxComboCount}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">XP ganho</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {completion.xpAwarded !== null ? `+${completion.xpAwarded}` : '—'}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Domínio</dt>
            <dd className="font-display text-lg font-bold text-foreground">
              {masteryLabel}
            </dd>
          </div>
        </dl>

        {completion.saving ? (
          <p role="status" className="text-sm text-muted-foreground">
            Salvando progresso…
          </p>
        ) : null}

        {completion.error ? (
          <div className="flex flex-col items-center gap-3">
            <p role="alert" className="text-sm font-medium text-destructive">
              {completion.error}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void persistCompletion(lesson, run)}
            >
              Tentar salvar novamente
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/estudar/aprender"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Voltar para Aprender
          </Link>
          <Link
            to="/hoje"
            className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
          >
            Ir para Hoje
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="guara-page-narrow flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-2 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            data-testid="learn-fixation-badge"
            className="max-w-full rounded-md whitespace-normal break-words py-1 text-left leading-snug"
          >
            Exercício de fixação — não é questão oficial de prova
          </Badge>
          {run.isRepracticePass && phase === 'exercise' ? (
            <Badge
              variant="warning"
              data-testid="learn-repractice-badge"
              className="max-w-full whitespace-normal text-left leading-snug"
            >
              Re-prática
            </Badge>
          ) : null}
        </div>
        <h1 className="break-words font-display text-2xl font-bold tracking-tight text-foreground">
          {lesson.title}
        </h1>
        <p className="tabular text-xs text-muted-foreground">
          {phase === 'cards'
            ? `${lesson.estimatedMinutes} min · ${lesson.cards.length} cartão(ões) de teoria · ${lesson.exercises.length} exercício(s)`
            : `Progresso: ${completedCount} de ${totalExercises} concluídos · Domínio: ${MASTERY_LEVEL_LABELS[initialMasteryLevel]}`}
        </p>
      </div>

      {phase === 'cards' ? (
        <section aria-label="Cartões de teoria" className="flex min-w-0 flex-col gap-6">
          <div className="flex min-w-0 flex-col divide-y divide-border">
            {lesson.cards.map((card, idx) => (
              <article key={card.id} className="flex min-w-0 flex-col gap-2 py-5 first:pt-0">
                <span className="font-mono text-xs font-semibold tabular text-muted-foreground">
                  Cartão {idx + 1} de {lesson.cards.length}
                </span>
                <h2 className="break-words font-display text-lg font-bold tracking-tight text-foreground">
                  {card.title}
                </h2>
                <p className="prose-measure break-words text-base leading-relaxed text-muted-foreground">
                  {card.body}
                </p>
              </article>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="default"
              size="md"
              onClick={() => setPhase('exercise')}
            >
              Começar exercícios
            </Button>
          </div>
        </section>
      ) : currentExercise ? (
        <section
          aria-label="Exercício de fixação"
          data-testid={`learn-exercise-${currentExercise.id}`}
          className="flex min-w-0 flex-col gap-6"
        >
          {currentExercise.format === 'fill_blank_chips' ? (
            <FillBlankChipsExercise
              prompt={currentExercise.prompt}
              chips={currentExercise.chips ?? []}
              selectedChips={selectedChips}
              allowMultiple={shouldAllowMultipleChips(currentExercise)}
              disabled={Boolean(feedback)}
              onChange={(next) => {
                setSelectedChips(next);
                if (validationError) {
                  setValidationError(null);
                }
              }}
            />
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              <p className="prose-measure break-words font-display text-xl font-semibold leading-snug text-foreground">
                {currentExercise.prompt}
              </p>
              <div
                role="group"
                aria-label="Alternativas do exercício"
                className="flex min-w-0 flex-col gap-2.5"
              >
                {(currentExercise.format === 'true_false'
                  ? currentExercise.options ?? ['Certo', 'Errado']
                  : currentExercise.options ?? []
                ).map((option, index) => {
                  const keyHint =
                    currentExercise.format === 'true_false'
                      ? getTrueFalseShortcutCode(option, index)
                      : MCQ_LETTERS[index] ?? String(index + 1);
                  const isSelected = selectedOption === option;
                  const feedbackState =
                    feedback === null
                      ? 'none'
                      : normalizeExerciseAnswer(option) ===
                          normalizeExerciseAnswer(currentExercise.correctAnswer)
                        ? 'correct'
                        : isSelected
                          ? 'wrong'
                          : 'none';

                  return (
                    <button
                      key={`${option}-${index}`}
                      type="button"
                      disabled={Boolean(feedback)}
                      aria-pressed={isSelected}
                      data-selected={isSelected ? 'true' : 'false'}
                      data-feedback={feedbackState}
                      onClick={() => {
                        setSelectedOption(option);
                        if (validationError) {
                          setValidationError(null);
                        }
                      }}
                      className="guara-pressable guara-option-btn flex min-h-12 w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-3 text-left disabled:cursor-default"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm border border-border bg-secondary font-mono text-xs font-bold text-foreground"
                      >
                        {keyHint}
                      </span>
                      <span className="min-w-0 flex-1 break-words text-sm font-medium text-foreground">
                        {option}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {currentExercise.format === 'true_false'
                  ? 'Atalhos: C para Certo, E para Errado e Enter para confirmar.'
                  : 'Atalhos: teclas A–E para escolher e Enter para confirmar.'}
              </p>
            </div>
          )}

          {hintVisible ? (
            <aside
              data-testid="learn-hint-panel"
              role="status"
              aria-live="polite"
              className="flex items-start gap-2.5 rounded-md border border-border bg-secondary px-4 py-3 text-sm text-foreground"
            >
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <p className="prose-measure min-w-0 break-words">{currentExercise.hint}</p>
            </aside>
          ) : null}

          {validationError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {validationError}
            </p>
          ) : null}

          {feedback ? (
            <LearnFeedbackPanel
              isCorrect={feedback.isCorrect}
              explanation={feedback.explanation}
              comboCount={feedback.nextRun.comboCount}
              sentToErrorNotebook={feedback.sentToErrorNotebook}
              sendingToErrorNotebook={feedback.sendingToErrorNotebook}
              errorNotebookMessage={feedback.errorNotebookMessage}
              errorNotebookError={feedback.errorNotebookError}
              isFinalExercise={feedback.nextRun.completed}
              onSendToErrorNotebook={() => void handleSendToErrorNotebook()}
              onAdvance={handleAdvance}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                size="md"
                aria-expanded={hintVisible}
                onClick={() => setHintVisible((prev) => !prev)}
              >
                <Lightbulb data-icon="inline-start" className="size-4" aria-hidden="true" />
                {hintVisible ? 'Ocultar dica' : 'Ver dica'}
              </Button>

              <Button
                type="button"
                variant="default"
                size="md"
                onClick={handleConfirm}
              >
                Confirmar
              </Button>
            </div>
          )}
        </section>
      ) : null}

      {exitDialog}
    </div>
  );
}

export default LearnZenPlayerPage;

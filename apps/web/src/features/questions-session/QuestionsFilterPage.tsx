import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';
import { useMemo, useState, useTransition } from 'react';
import {
  EXPRESS_REVIEW_DURATION_MS,
  QUESTION_SESSION_DEFAULT_TARGET_ACCURACY,
  QUESTION_SESSION_VOLUMES,
  createCountdown,
  filterEligibleRealQuestions,
  resolveFinalSprintStatus,
  selectExpressReviewQueue,
  selectReinforcementQuestions,
  selectWeightedQuestions,
  type ActiveQuestionSessionState,
  type OpenErrorsPort,
  type QuestionSessionMode,
  type QuestionSessionVolume,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  Button,
  GuaraMascot,
  ToggleGroup,
  ToggleGroupItem,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  fetchFinalSprintManualEnabled,
  finalSprintQueryKeys,
  updateFinalSprintManualEnabled,
} from '../../lib/final-sprint-client';
import {
  CRYPTO_QUESTION_SESSION_ID_GEN,
  SYSTEM_QUESTION_SESSION_CLOCK,
  fetchQuestionSessionPool,
  questionSessionQueryKeys,
  saveActiveQuestionSession,
} from '../../lib/question-session-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { FinalSprintBadge } from './FinalSprintBadge';

export interface QuestionsFilterPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly openErrorsPort?: OpenErrorsPort;
}

export function QuestionsFilterPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_QUESTION_SESSION_CLOCK,
  idGenerator = CRYPTO_QUESTION_SESSION_ID_GEN,
  openErrorsPort,
}: QuestionsFilterPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const [mode, setMode] = useState<QuestionSessionMode>('weighted');
  const [subjectId, setSubjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [board, setBoard] = useState('');
  const [year, setYear] = useState('');
  const [volume, setVolume] = useState<QuestionSessionVolume>(10);
  const [starting, setStarting] = useState(false);
  const [togglingSprint, setTogglingSprint] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const { data: profiles = [], isLoading: profilesLoading } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);
  const activeExam = profiles.find((item) => item.id === activeExamId) ?? null;

  const { data: pool, isLoading: poolLoading } = useQuery({
    queryKey: questionSessionQueryKeys.pool(accountId, activeExamId),
    queryFn: () => fetchQuestionSessionPool(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const { data: openErrorRefs = { questionIds: [], topicIds: [] } } = useQuery({
    queryKey: ['questions-session', accountId, activeExamId ?? 'none', 'open-errors'],
    queryFn: () =>
      openErrorsPort
        ? openErrorsPort.getOpenErrorRefs({ accountId, examProfileId: activeExamId! })
        : Promise.resolve({ questionIds: [], topicIds: [] }),
    enabled: Boolean(activeExamId && openErrorsPort),
  });

  const { data: finalSprintManual = false } = useQuery({
    queryKey: finalSprintQueryKeys.manual(accountId, activeExamId),
    queryFn: () => fetchFinalSprintManualEnabled(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const finalSprintStatus = useMemo(
    () =>
      activeExam
        ? resolveFinalSprintStatus(
            activeExam.examDate,
            clock.nowIso(),
            finalSprintManual,
            activeExam.status,
          )
        : null,
    [activeExam, clock, finalSprintManual],
  );

  const allEligibleQuestions = useMemo(() => {
    if (!pool) {
      return [];
    }
    return filterEligibleRealQuestions(pool.questions, pool.packages, {});
  }, [pool]);

  const availableBoards = useMemo(() => {
    const set = new Set<string>();
    for (const q of allEligibleQuestions) {
      const label = q.board.trim();
      if (label) {
        set.add(label);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [allEligibleQuestions]);

  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const q of allEligibleQuestions) {
      set.add(q.year);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [allEligibleQuestions]);

  const availableTopics = useMemo(() => {
    if (!pool) {
      return [];
    }
    return subjectId
      ? pool.topics.filter((item) => item.subjectId === subjectId)
      : pool.topics;
  }, [pool, subjectId]);

  const selectedQuestions = useMemo(() => {
    if (!pool) {
      return [];
    }
    const parsedYear = year ? Number(year) : undefined;
    const filters = {
      ...(subjectId ? { subjectId } : {}),
      ...(topicId ? { topicId } : {}),
      ...(board ? { board } : {}),
      ...(parsedYear !== undefined && Number.isInteger(parsedYear) ? { year: parsedYear } : {}),
      volume,
      targetAccuracyPercent: QUESTION_SESSION_DEFAULT_TARGET_ACCURACY,
    };

    const nowMs = clock.nowMs();
    const isFinalSprint = finalSprintStatus?.active ?? false;
    if (mode === 'express_5min') {
      return selectExpressReviewQueue({
        questions: pool.questions,
        packages: pool.packages,
        attempts: pool.attempts,
        examTopicLinks: pool.examTopicLinks,
        dueReviewQuestionIds: openErrorRefs.questionIds,
        dueReviewTopicIds: openErrorRefs.topicIds,
        finalSprint: isFinalSprint,
        filters: {
          ...(subjectId ? { subjectId } : {}),
          ...(topicId ? { topicId } : {}),
          ...(board ? { board } : {}),
          ...(parsedYear !== undefined && Number.isInteger(parsedYear) ? { year: parsedYear } : {}),
        },
        nowMs,
      });
    }

    if (mode === 'reinforcement') {
      return selectReinforcementQuestions({
        questions: pool.questions,
        packages: pool.packages,
        attempts: pool.attempts,
        examTopicLinks: pool.examTopicLinks,
        openErrorQuestionIds: openErrorRefs.questionIds,
        openErrorTopicIds: openErrorRefs.topicIds,
        dueReviewQuestionIds: openErrorRefs.questionIds,
        dueReviewTopicIds: openErrorRefs.topicIds,
        finalSprint: isFinalSprint,
        filters,
        nowMs,
      });
    }

    return selectWeightedQuestions({
      questions: pool.questions,
      packages: pool.packages,
      attempts: pool.attempts,
      examTopicLinks: pool.examTopicLinks,
      dueReviewQuestionIds: openErrorRefs.questionIds,
      dueReviewTopicIds: openErrorRefs.topicIds,
      finalSprint: isFinalSprint,
      filters,
      nowMs,
    });
  }, [pool, mode, subjectId, topicId, board, year, volume, clock, openErrorRefs, finalSprintStatus]);

  async function handleToggleFinalSprint(nextEnabled: boolean) {
    if (!activeExamId) {
      return;
    }
    setTogglingSprint(true);
    setStartError(null);
    try {
      await updateFinalSprintManualEnabled({
        examProfileId: activeExamId,
        enabled: nextEnabled,
        storage,
        accountId,
        clock,
        idGenerator,
      });
      await queryClient.invalidateQueries({
        queryKey: finalSprintQueryKeys.all(accountId),
      });
    } catch (error) {
      setStartError(
        error instanceof Error
          ? error.message
          : 'Não foi possível atualizar a preferência de Reta Final agora.',
      );
    } finally {
      setTogglingSprint(false);
    }
  }

  const hasActiveFilters = Boolean(subjectId || topicId || board || year);
  const isLoading = profilesLoading || (Boolean(activeExamId) && poolLoading);

  function handleClearFilters() {
    startTransition(() => {
      setSubjectId('');
      setTopicId('');
      setBoard('');
      setYear('');
    });
  }

  async function handleStartSession() {
    if (!activeExamId || selectedQuestions.length === 0) {
      return;
    }
    setStarting(true);
    setStartError(null);
    try {
      const nowMs = clock.nowMs();
      const nowIso = clock.nowIso();
      const isExpress = mode === 'express_5min';
      const sessionState: ActiveQuestionSessionState = {
        sessionId: idGenerator.generate(),
        accountId,
        examProfileId: activeExamId,
        mode,
        questionIds: selectedQuestions.map((item) => item.id),
        currentIndex: 0,
        answersByQuestionId: {},
        startedAt: nowIso,
        updatedAt: nowIso,
        ...(isExpress
          ? { countdown: createCountdown(EXPRESS_REVIEW_DURATION_MS, nowMs) }
          : {}),
        ...(finalSprintStatus?.active ? { finalSprintActive: true } : {}),
      };
      await saveActiveQuestionSession(sessionState, storage);
      await queryClient.invalidateQueries({
        queryKey: questionSessionQueryKeys.active(accountId, activeExamId),
      });
      await navigate({ to: '/estudar/questoes/sessao' });
    } catch (error) {
      setStartError(
        error instanceof Error
          ? error.message
          : 'Não foi possível iniciar a sessão de questões agora.',
      );
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Questões
          </h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {isLoading
              ? 'Verificando banco de provas reais…'
              : `${selectedQuestions.length} ${selectedQuestions.length === 1 ? 'questão pronta' : 'questões prontas'} para esta sessão`}
          </p>
        </div>
        <Link
          to="/estudar"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
        >
          Voltar para Estudar
        </Link>
      </header>

      {startError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {startError}
        </p>
      ) : null}

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando filtros…
        </p>
      ) : !activeExam ? (
        <section
          data-testid="questions-filter-empty"
          className="flex flex-col items-center gap-5 py-10 text-center"
        >
          <GuaraMascot
            state="empty"
            alt="Lobo-guará aguardando a configuração de um concurso ativo."
            size="md"
          />
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
              Configure um concurso antes de resolver
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Escolha seu concurso ou importe um PDF de prova real para montar sua sessão.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/inicio-guiado/concurso"
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Configurar concurso
            </Link>
            <Link
              to="/edital/provas/importar-pdf"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Importar PDF de prova
            </Link>
          </div>
        </section>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-label="Modo de seleção" className="flex flex-col gap-3 border-b border-border pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-semibold text-foreground">Modo da sessão</span>
              {finalSprintStatus ? (
                <FinalSprintBadge
                  status={finalSprintStatus}
                  showManualToggle
                  manualEnabled={finalSprintManual}
                  busy={togglingSprint}
                  onToggleManual={(next) => void handleToggleFinalSprint(next)}
                />
              ) : null}
            </div>
            <ToggleGroup
              aria-label="Escolher modo da sessão"
              className="w-fit flex-wrap"
            >
              <ToggleGroupItem
                value="weighted"
                aria-pressed={mode === 'weighted'}
                data-pressed={mode === 'weighted' ? '' : undefined}
                onClick={() => startTransition(() => setMode('weighted'))}
              >
                Sessão ponderada
              </ToggleGroupItem>
              <ToggleGroupItem
                value="reinforcement"
                aria-pressed={mode === 'reinforcement'}
                data-pressed={mode === 'reinforcement' ? '' : undefined}
                onClick={() => startTransition(() => setMode('reinforcement'))}
              >
                Reforço
              </ToggleGroupItem>
              <ToggleGroupItem
                value="express_5min"
                aria-pressed={mode === 'express_5min'}
                data-pressed={mode === 'express_5min' ? '' : undefined}
                onClick={() => startTransition(() => setMode('express_5min'))}
              >
                Revisão Expressa (5 min)
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="prose-measure text-xs text-muted-foreground">
              {mode === 'weighted'
                ? 'Prioriza matérias de maior peso, menor acerto histórico e maior tempo sem revisar.'
                : mode === 'reinforcement'
                  ? 'Reúne apenas questões reais de tópicos abaixo de 70% de acerto ou com erros abertos.'
                  : 'Até 10 questões reais prioritárias em 5 minutos, com cronômetro regressivo único em modo foco.'}
            </p>
          </section>

          <section aria-label="Filtros de questões" className="grid grid-cols-1 gap-4 border-b border-border pb-6 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="filter-subject" className="text-sm font-semibold text-foreground">
                Matéria
              </label>
              <select
                id="filter-subject"
                value={subjectId}
                onChange={(event) => {
                  const nextSubject = event.target.value;
                  startTransition(() => {
                    setSubjectId(nextSubject);
                    setTopicId('');
                  });
                }}
                className="guara-native-select min-h-10 w-full px-3 text-sm"
              >
                <option value="">Todas as matérias</option>
                {(pool?.subjects ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="filter-topic" className="text-sm font-semibold text-foreground">
                Tópico
              </label>
              <select
                id="filter-topic"
                value={topicId}
                onChange={(event) => {
                  const nextTopic = event.target.value;
                  startTransition(() => setTopicId(nextTopic));
                }}
                className="guara-native-select min-h-10 w-full px-3 text-sm"
              >
                <option value="">Todos os tópicos</option>
                {availableTopics.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="filter-board" className="text-sm font-semibold text-foreground">
                Banca
              </label>
              <select
                id="filter-board"
                value={board}
                onChange={(event) => {
                  const nextBoard = event.target.value;
                  startTransition(() => setBoard(nextBoard));
                }}
                className="guara-native-select min-h-10 w-full px-3 text-sm"
              >
                <option value="">Todas as bancas</option>
                {availableBoards.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="filter-year" className="text-sm font-semibold text-foreground">
                Ano
              </label>
              <select
                id="filter-year"
                value={year}
                onChange={(event) => {
                  const nextYear = event.target.value;
                  startTransition(() => setYear(nextYear));
                }}
                className="guara-native-select min-h-10 w-full px-3 text-sm"
              >
                <option value="">Todos os anos</option>
                {availableYears.map((item) => (
                  <option key={item} value={String(item)}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
          </section>

          <section aria-label="Volume de questões" className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
            {mode === 'express_5min' ? (
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-foreground">Duração fixa</span>
                <p className="text-xs text-muted-foreground tabular-nums">
                  5 min · até 10 questões reais prioritárias
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-semibold text-foreground">Volume</span>
                <ToggleGroup aria-label="Quantidade de questões">
                  {QUESTION_SESSION_VOLUMES.map((item) => (
                    <ToggleGroupItem
                      key={item}
                      value={String(item)}
                      aria-pressed={volume === item}
                      data-pressed={volume === item ? '' : undefined}
                      onClick={() => startTransition(() => setVolume(item))}
                    >
                      <span className="font-mono tabular">{item}</span>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            )}

            {hasActiveFilters ? (
              <Button type="button" variant="ghost" size="sm" onClick={handleClearFilters}>
                <RotateCcw className="size-4" aria-hidden="true" />
                Limpar filtros
              </Button>
            ) : null}
          </section>

          {selectedQuestions.length === 0 ? (
            <section
              data-testid="questions-filter-empty"
              className="flex flex-col items-center gap-5 py-8 text-center"
            >
              <GuaraMascot
                state="empty"
                alt="Lobo-guará indicando que não há questões reais correspondentes aos filtros."
                size="md"
              />
              <div className="flex flex-col gap-2">
                <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                  {allEligibleQuestions.length === 0
                    ? 'Seu banco ainda não tem provas ativas'
                    : mode === 'reinforcement'
                      ? 'Nenhum item em reforço com estes filtros'
                      : 'Nenhuma questão encontrada para estes filtros'}
                </h2>
                <p className="prose-measure text-sm text-muted-foreground">
                  {allEligibleQuestions.length === 0
                    ? 'Importe um PDF de prova real ou ative um pacote no Banco de Provas para começar.'
                    : 'Limpe os filtros atuais, alterne para Sessão ponderada ou importe uma nova prova em PDF.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Link
                  to="/edital/provas/importar-pdf"
                  className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
                >
                  Importar PDF de prova
                </Link>
                {hasActiveFilters ? (
                  <Button type="button" variant="secondary" size="md" onClick={handleClearFilters}>
                    Limpar filtros
                  </Button>
                ) : mode === 'reinforcement' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => setMode('weighted')}
                  >
                    Usar sessão ponderada
                  </Button>
                ) : null}
              </div>
            </section>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-muted-foreground">
                A sessão abre em modo foco com cronômetro único, painel de material e atalhos de teclado.
              </p>
              <Button
                type="button"
                variant="default"
                size="md"
                disabled={starting}
                onClick={() => void handleStartSession()}
              >
                {mode === 'express_5min' ? 'Iniciar Revisão 5 min' : 'Iniciar sessão'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default QuestionsFilterPage;

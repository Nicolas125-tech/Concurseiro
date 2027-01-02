import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState, useTransition } from 'react';
import {
  EXPRESS_REVIEW_DURATION_MS,
  QUESTION_SESSION_DEFAULT_TARGET_ACCURACY,
  QUESTION_SESSION_VOLUMES,
  createCountdown,
  createLocalQuestionSearchIndex,
  filterEligibleRealQuestions,
  resolveFinalSprintStatus,
  selectExpressReviewQueue,
  selectReinforcementQuestions,
  selectWeightedQuestions,
  type ActiveQuestionSessionState,
  type OpenErrorsPort,
  type QuestionAnswerStatus,
  type QuestionSessionMode,
  type QuestionSessionVolume,
} from '@guara/core';
import type {
  ClockPort,
  IdGeneratorPort,
  QuestionSearchPort,
  QuestionSearchQuery,
  StoragePort,
} from '@guara/core/ports';
import {
  Badge,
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
  questionSearchQueryKeys,
  readSearchUrlParams,
  resolveQuestionSearchAdapter,
  writeSearchUrlParams,
} from '../../lib/question-search-client';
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
import { QuestionSearchBar } from '../question-bank/QuestionSearchBar';
import { FinalSprintBadge } from './FinalSprintBadge';

export interface QuestionsFilterPageProps {
  readonly storage?: StoragePort;
  readonly searchPort?: QuestionSearchPort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly openErrorsPort?: OpenErrorsPort;
}

const PAGE_SIZE = 20;

const ANSWER_STATUS_META: Readonly<
  Record<QuestionAnswerStatus, { readonly label: string; readonly variant: 'success' | 'danger' | 'warning' }>
> = {
  valid: { label: 'Válida', variant: 'success' },
  annulled: { label: 'Anulada', variant: 'danger' },
  changed: { label: 'Alterada', variant: 'warning' },
};

export function QuestionsFilterPage({
  storage = storageAdapter,
  searchPort: searchPortProp,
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

  const searchAdapter = useMemo(
    () => resolveQuestionSearchAdapter(storage, searchPortProp),
    [storage, searchPortProp],
  );
  const initialUrlState = useMemo(() => readSearchUrlParams(), []);

  const [mode, setMode] = useState<QuestionSessionMode>('weighted');
  const [searchQuery, setSearchQuery] = useState(initialUrlState.query);
  const [subjectIds, setSubjectIds] = useState<readonly string[]>(initialUrlState.subjectIds);
  const [topicIds, setTopicIds] = useState<readonly string[]>(initialUrlState.topicIds);
  const [boardKeys, setBoardKeys] = useState<readonly string[]>(initialUrlState.boardKeys);
  const [agencyKeys, setAgencyKeys] = useState<readonly string[]>(initialUrlState.agencyKeys);
  const [roleKeys, setRoleKeys] = useState<readonly string[]>(initialUrlState.roleKeys);
  const [answerStatuses, setAnswerStatuses] = useState<readonly QuestionAnswerStatus[]>(
    initialUrlState.answerStatuses,
  );
  const [yearFrom, setYearFrom] = useState<number | undefined>(initialUrlState.yearFrom);
  const [yearTo, setYearTo] = useState<number | undefined>(initialUrlState.yearTo);
  const [yearFromRaw, setYearFromRaw] = useState(
    initialUrlState.yearFrom !== undefined ? String(initialUrlState.yearFrom) : '',
  );
  const [yearToRaw, setYearToRaw] = useState(
    initialUrlState.yearTo !== undefined ? String(initialUrlState.yearTo) : '',
  );
  const [cursorStack, setCursorStack] = useState<readonly (string | null)[]>([
    initialUrlState.cursor,
  ]);
  const [volume, setVolume] = useState<QuestionSessionVolume>(10);
  const [starting, setStarting] = useState(false);
  const [togglingSprint, setTogglingSprint] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const activeCursor = cursorStack[cursorStack.length - 1] ?? null;

  useEffect(() => {
    writeSearchUrlParams({
      query: searchQuery,
      boardKeys,
      agencyKeys,
      roleKeys,
      ...(yearFrom !== undefined ? { yearFrom } : {}),
      ...(yearTo !== undefined ? { yearTo } : {}),
      subjectIds,
      topicIds,
      answerStatuses,
      cursor: activeCursor,
    });
  }, [
    searchQuery,
    boardKeys,
    agencyKeys,
    roleKeys,
    yearFrom,
    yearTo,
    subjectIds,
    topicIds,
    answerStatuses,
    activeCursor,
  ]);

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

  const searchRequest: QuestionSearchQuery = useMemo(
    () => ({
      accountId,
      ...(searchQuery.trim() ? { query: searchQuery } : {}),
      ...(boardKeys.length > 0 ? { boardKeys } : {}),
      ...(agencyKeys.length > 0 ? { agencyKeys } : {}),
      ...(roleKeys.length > 0 ? { roleKeys } : {}),
      ...(yearFrom !== undefined ? { yearFrom } : {}),
      ...(yearTo !== undefined ? { yearTo } : {}),
      ...(subjectIds.length > 0 ? { subjectIds } : {}),
      ...(topicIds.length > 0 ? { topicIds } : {}),
      ...(answerStatuses.length > 0 ? { answerStatuses } : {}),
      onlyEnabledPackages: true,
      cursor: activeCursor,
      pageSize: PAGE_SIZE,
    }),
    [
      accountId,
      searchQuery,
      boardKeys,
      agencyKeys,
      roleKeys,
      yearFrom,
      yearTo,
      subjectIds,
      topicIds,
      answerStatuses,
      activeCursor,
    ],
  );

  const { data: searchResult, isFetching: isSearching } = useQuery({
    queryKey: questionSearchQueryKeys.search('t23', searchRequest),
    queryFn: () => searchAdapter.search(searchRequest),
    enabled: Boolean(activeExamId),
    placeholderData: (prev) => prev,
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

  const poolSearchIndex = useMemo(() => {
    if (!pool) {
      return null;
    }
    return createLocalQuestionSearchIndex({
      accountId,
      questions: pool.questions,
      packages: pool.packages,
    });
  }, [pool, accountId]);

  const matchedSessionCandidates = useMemo(() => {
    if (!pool || !poolSearchIndex) {
      return [];
    }
    const baseQuery: QuestionSearchQuery = {
      accountId,
      ...(searchQuery.trim() ? { query: searchQuery } : {}),
      ...(boardKeys.length > 0 ? { boardKeys } : {}),
      ...(agencyKeys.length > 0 ? { agencyKeys } : {}),
      ...(roleKeys.length > 0 ? { roleKeys } : {}),
      ...(yearFrom !== undefined ? { yearFrom } : {}),
      ...(yearTo !== undefined ? { yearTo } : {}),
      ...(subjectIds.length > 0 ? { subjectIds } : {}),
      ...(topicIds.length > 0 ? { topicIds } : {}),
      ...(answerStatuses.length > 0 ? { answerStatuses } : {}),
      onlyEnabledPackages: true,
      pageSize: 50,
    };
    const collected = [];
    let cursor: string | null = null;
    do {
      const page = poolSearchIndex.search({ ...baseQuery, cursor });
      collected.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return collected;
  }, [
    pool,
    poolSearchIndex,
    accountId,
    searchQuery,
    boardKeys,
    agencyKeys,
    roleKeys,
    yearFrom,
    yearTo,
    subjectIds,
    topicIds,
    answerStatuses,
  ]);

  const selectedQuestions = useMemo(() => {
    if (!pool) {
      return [];
    }
    const filters = {
      volume,
      targetAccuracyPercent: QUESTION_SESSION_DEFAULT_TARGET_ACCURACY,
    };

    const nowMs = clock.nowMs();
    const isFinalSprint = finalSprintStatus?.active ?? false;
    if (mode === 'express_5min') {
      return selectExpressReviewQueue({
        questions: matchedSessionCandidates,
        packages: pool.packages,
        attempts: pool.attempts,
        examTopicLinks: pool.examTopicLinks,
        dueReviewQuestionIds: openErrorRefs.questionIds,
        dueReviewTopicIds: openErrorRefs.topicIds,
        finalSprint: isFinalSprint,
        filters: {},
        nowMs,
      });
    }

    if (mode === 'reinforcement') {
      return selectReinforcementQuestions({
        questions: matchedSessionCandidates,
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
      questions: matchedSessionCandidates,
      packages: pool.packages,
      attempts: pool.attempts,
      examTopicLinks: pool.examTopicLinks,
      dueReviewQuestionIds: openErrorRefs.questionIds,
      dueReviewTopicIds: openErrorRefs.topicIds,
      finalSprint: isFinalSprint,
      filters,
      nowMs,
    });
  }, [pool, matchedSessionCandidates, mode, volume, clock, openErrorRefs, finalSprintStatus]);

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

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      subjectIds.length > 0 ||
      topicIds.length > 0 ||
      boardKeys.length > 0 ||
      agencyKeys.length > 0 ||
      roleKeys.length > 0 ||
      answerStatuses.length > 0 ||
      yearFrom !== undefined ||
      yearTo !== undefined,
  );
  const isLoading = profilesLoading || (Boolean(activeExamId) && poolLoading);

  function resetPagination() {
    setCursorStack([null]);
  }

  function handleClearFilters() {
    startTransition(() => {
      setSearchQuery('');
      setSubjectIds([]);
      setTopicIds([]);
      setBoardKeys([]);
      setAgencyKeys([]);
      setRoleKeys([]);
      setAnswerStatuses([]);
      setYearFrom(undefined);
      setYearTo(undefined);
      setYearFromRaw('');
      setYearToRaw('');
      resetPagination();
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

  const matchedPreviewItems = searchResult?.items ?? [];
  const matchedTotal = searchResult?.total ?? matchedSessionCandidates.length;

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

          <QuestionSearchBar
            query={searchQuery}
            boardKeys={boardKeys}
            agencyKeys={agencyKeys}
            roleKeys={roleKeys}
            answerStatuses={answerStatuses}
            yearFromRaw={yearFromRaw}
            yearToRaw={yearToRaw}
            subjectIds={subjectIds}
            topicIds={topicIds}
            subjects={pool?.subjects ?? []}
            topics={pool?.topics ?? []}
            showHierarchy
            facets={searchResult?.facets}
            total={matchedTotal}
            isLoading={isSearching && !searchResult}
            hasActiveFilters={hasActiveFilters}
            onQueryChange={(next) => {
              setSearchQuery(next);
              resetPagination();
            }}
            onBoardChange={(next) => {
              setBoardKeys(next);
              resetPagination();
            }}
            onAgencyChange={(next) => {
              setAgencyKeys(next);
              resetPagination();
            }}
            onRoleChange={(next) => {
              setRoleKeys(next);
              resetPagination();
            }}
            onAnswerStatusChange={(next) => {
              setAnswerStatuses(next);
              resetPagination();
            }}
            onSubjectChange={(next) => {
              setSubjectIds(next);
              resetPagination();
            }}
            onTopicChange={(next) => {
              setTopicIds(next);
              resetPagination();
            }}
            onYearRawChange={(fromRaw, toRaw) => {
              setYearFromRaw(fromRaw);
              setYearToRaw(toRaw);
            }}
            onYearRangeChange={(from, to) => {
              setYearFrom(from);
              setYearTo(to);
              resetPagination();
            }}
            onClearFilters={handleClearFilters}
            showClearButton={selectedQuestions.length > 0 || !hasActiveFilters}
            canPrevPage={cursorStack.length > 1}
            canNextPage={Boolean(searchResult?.nextCursor)}
            pageNumber={cursorStack.length}
            onPrevPage={() => setCursorStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))}
            onNextPage={() => {
              const next = searchResult?.nextCursor;
              if (next) {
                setCursorStack((prev) => [...prev, next]);
              }
            }}
          />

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
            <>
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

              {matchedPreviewItems.length > 0 ? (
                <section
                  aria-label="Questões reais compatíveis"
                  data-testid="questions-filter-results"
                  className="flex min-w-0 flex-col gap-3 border-t border-border pt-6"
                >
                  <h2 className="font-display text-base font-bold text-foreground">
                    Questões reais correspondentes
                  </h2>
                  <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-b border-border">
                    {matchedPreviewItems.map((question) => {
                      const statusMeta = ANSWER_STATUS_META[question.answerStatus];
                      return (
                        <li key={question.id} className="flex min-w-0 flex-col gap-1.5 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline">{question.board}</Badge>
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              {question.year}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {question.agency} · {question.role}
                            </span>
                            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                          </div>
                          <p className="prose-measure break-words text-sm text-foreground">
                            {question.statement}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default QuestionsFilterPage;

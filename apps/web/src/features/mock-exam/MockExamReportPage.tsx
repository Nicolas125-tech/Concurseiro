import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { BookMarked, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  computeMockExamSubjectBreakdown,
  evaluateMockExamItemOutcome,
  getMockExamWrongQuestionIds,
  type MockExamErrorNotebookPort,
  type Question,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  GuaraMascot,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  createDirectErrorNotebookMockPort,
  errorNotebookQueryKeys,
} from '../../lib/error-notebook-client';
import {
  fetchMockExamPool,
  loadMockExamById,
  mockExamQueryKeys,
} from '../../lib/mock-exam-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';

export interface MockExamReportPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly errorNotebookPort?: MockExamErrorNotebookPort;
  readonly runIdOverride?: string | undefined;
}

function formatOptionLabel(option: string | null | undefined): string {
  if (!option) return '—';
  if (option === 'C_TF') return 'Certo';
  if (option === 'E_TF') return 'Errado';
  return option;
}

function formatDecimalPt(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(1).replace('.', ',');
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function MockExamReportPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  errorNotebookPort,
  runIdOverride,
}: MockExamReportPageProps) {
  const search = useSearch({ strict: false }) as { readonly id?: string };
  const requestedId =
    runIdOverride ?? (typeof search.id === 'string' && search.id.trim().length > 0 ? search.id.trim() : null);

  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const [notebookFeedback, setNotebookFeedback] = useState<string | null>(null);
  const [sendingNotebook, setSendingNotebook] = useState(false);

  const queryClient = useQueryClient();
  const resolvedErrorPort = useMemo(
    () => errorNotebookPort ?? createDirectErrorNotebookMockPort(storage),
    [errorNotebookPort, storage],
  );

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

  const { data: explicitRun, isLoading: loadingRun } = useQuery({
    queryKey: mockExamQueryKeys.report(accountId, activeExamId, requestedId),
    queryFn: () => (requestedId ? loadMockExamById(requestedId, storage, accountId) : Promise.resolve(null)),
    enabled: Boolean(requestedId),
  });

  const selectedRun = requestedId ? explicitRun ?? null : pool?.history[0] ?? null;

  const questions = useMemo(() => {
    if (!selectedRun || !pool) return [];
    const byId = new Map<string, Question>();
    for (const q of pool.questions) {
      byId.set(q.id, q);
    }
    return selectedRun.questionIds
      .map((id) => byId.get(id))
      .filter((q): q is Question => q !== undefined);
  }, [selectedRun, pool]);

  const subjectNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const subj of pool?.subjects ?? []) {
      map[subj.id] = subj.name;
    }
    return map;
  }, [pool]);

  const subjectBreakdown = useMemo(() => {
    if (!selectedRun || questions.length === 0) return [];
    return computeMockExamSubjectBreakdown({
      format: selectedRun.format,
      questions,
      answers: selectedRun.answers,
      subjectNamesById,
    });
  }, [selectedRun, questions, subjectNamesById]);

  const wrongQuestionIds = useMemo(() => {
    if (!selectedRun) return [];
    return getMockExamWrongQuestionIds(questions, selectedRun.answers);
  }, [selectedRun, questions]);

  async function handleSendToErrorNotebook() {
    if (!selectedRun || sendingNotebook) return;
    setSendingNotebook(true);
    try {
      const result = await resolvedErrorPort.sendWrongQuestions({
        accountId,
        examProfileId: selectedRun.examProfileId,
        mockExamRunId: selectedRun.id,
        wrongQuestionIds,
      });
      setNotebookFeedback(result.message);
      void queryClient.invalidateQueries({ queryKey: errorNotebookQueryKeys.all(accountId) });
      void queryClient.invalidateQueries({ queryKey: ['daily-trail', accountId] });
    } finally {
      setSendingNotebook(false);
    }
  }

  if (loadingPool || loadingRun) {
    return (
      <div className="guara-page flex items-center justify-center py-12" role="status">
        <p className="text-sm text-muted-foreground">Carregando boletim…</p>
      </div>
    );
  }

  // Fallback limpo para ID inexistente (zero tela branca)
  if (requestedId && !selectedRun) {
    return (
      <div
        data-testid="mock-report-not-found"
        className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center"
      >
        <GuaraMascot state="empty" size="md" alt="Guará sem boletim encontrado" />
        <h1 className="font-display text-2xl font-bold text-foreground">
          Simulado não encontrado
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          O boletim solicitado não existe nesta conta ou foi removido.
        </p>
        <Link
          to="/estudar/simulado"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Voltar para Simulado
        </Link>
      </div>
    );
  }

  if (!selectedRun || !selectedRun.score) {
    return (
      <div className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center">
        <GuaraMascot state="empty" size="md" alt="Guará aguardando primeiro simulado" />
        <h1 className="font-display text-2xl font-bold text-foreground">
          Nenhum simulado concluído
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Finalize uma prova para acompanhar sua nota líquida, distância até o corte e evolução.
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

  const score = selectedRun.score;
  const validDenominator = Math.max(0, score.totalQuestions - score.annulledCount);
  const progressRatio = Math.min(1, Math.max(0, score.netPercent / 100));
  const history = pool?.history ?? [];

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
              Boletim do simulado
            </h1>
            <Badge variant="outline">
              {selectedRun.format === 'cebraspe' ? 'Cebraspe (C/E)' : 'Múltipla escolha'}
            </Badge>
            <Badge variant="secondary">
              {selectedRun.mode === 'real_exam' ? 'Prova real' : 'Treino'}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {activeExam?.name ?? 'Concurso ativo'} ·{' '}
            {formatShortDate(selectedRun.finishedAt ?? selectedRun.startedAt)}
          </p>
        </div>

        <Link
          to="/estudar/simulado"
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
        >
          Novo simulado
        </Link>
      </header>

      <section
        data-testid="mock-report-summary"
        aria-label="Resumo da nota e desempenho"
        className="grid gap-6 border-b border-border pb-6 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-muted-foreground">Acerto geral</span>
          <span className="font-mono text-2xl font-bold tabular text-foreground">
            {score.correctCount}/{validDenominator}
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground">
            Nota líquida projetada
          </span>
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tabular text-foreground">
              {formatDecimalPt(score.netPercent)}%
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular">
              ({score.netScore} pts)
            </span>
          </div>
          <div className="guara-progress-track" aria-hidden="true">
            <div
              className="guara-progress-fill"
              style={{ transform: `scaleX(${progressRatio})`, transformOrigin: 'left center' }}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground">Nota de corte</span>
          {score.cutoffDiff !== null ? (
            <Badge
              variant={score.cutoffDiff >= 0 ? 'success' : 'danger'}
              className="w-fit font-mono tabular"
            >
              {score.cutoffDiff > 0
                ? `+${formatDecimalPt(score.cutoffDiff)} pp acima do corte`
                : score.cutoffDiff < 0
                  ? `${formatDecimalPt(score.cutoffDiff)} pp abaixo do corte`
                  : 'No corte'}
            </Badge>
          ) : (
            <p className="text-xs font-medium text-muted-foreground">
              Nota de corte não definida neste concurso
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-muted-foreground">
            Tempo médio por questão
          </span>
          <span className="font-mono text-2xl font-bold tabular text-foreground">
            {formatDecimalPt(score.avgSecondsPerQuestion)} s
          </span>
        </div>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-4 text-sm tabular">
            <span className="font-semibold text-success">Certas: {score.correctCount}</span>
            <span className="font-semibold text-destructive">Erradas: {score.wrongCount}</span>
            <span className="font-semibold text-muted-foreground">Em branco: {score.blankCount}</span>
            <span className="font-semibold text-warning">Anuladas: {score.annulledCount}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Anuladas não penalizam a nota líquida.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={wrongQuestionIds.length === 0 || sendingNotebook}
            onClick={() => void handleSendToErrorNotebook()}
            className="gap-1.5"
          >
            <BookMarked className="size-4" aria-hidden="true" />
            <span>Enviar erradas ao Caderno de Erros</span>
          </Button>
          {notebookFeedback ? (
            <span role="status" className="text-xs font-medium text-muted-foreground">
              {notebookFeedback}
            </span>
          ) : null}
        </div>
      </section>

      {subjectBreakdown.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-lg font-bold text-foreground">
            Desempenho por matéria
          </h2>
          <ul className="flex flex-col divide-y divide-border border-y border-border">
            {subjectBreakdown.map((item) => (
              <li key={item.subjectId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {item.subjectName}
                  </p>
                  <p className="text-xs text-muted-foreground tabular">
                    {item.correctCount} certas · {item.wrongCount} erradas · {item.blankCount} em branco
                    {item.annulledCount > 0 ? ` · ${item.annulledCount} anuladas` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3 sm:w-52">
                  <div className="guara-progress-track flex-1" aria-hidden="true">
                    <div
                      className="guara-progress-fill"
                      style={{
                        transform: `scaleX(${Math.min(1, Math.max(0, item.netPercent / 100))})`,
                        transformOrigin: 'left center',
                      }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-xs font-bold tabular text-foreground">
                    {formatDecimalPt(item.netPercent)}%
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-bold text-foreground">Revisão item a item</h2>
        <ul className="flex flex-col divide-y divide-border border-y border-border">
          {questions.map((question, idx) => {
            const answer = selectedRun.answers[question.id];
            const outcome = evaluateMockExamItemOutcome(question, answer);

            return (
              <li key={question.id} className="flex flex-col gap-2 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold tabular text-muted-foreground">
                    Questão {idx + 1} · {question.board} {question.year}
                  </span>
                  {outcome === 'correct' ? (
                    <Badge variant="success" className="gap-1">
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      Correta
                    </Badge>
                  ) : outcome === 'wrong' ? (
                    <Badge variant="danger" className="gap-1">
                      <XCircle className="size-3.5" aria-hidden="true" />
                      Errada
                    </Badge>
                  ) : outcome === 'annulled' ? (
                    <Badge variant="warning">Anulada</Badge>
                  ) : (
                    <Badge variant="secondary" className="gap-1">
                      <MinusCircle className="size-3.5" aria-hidden="true" />
                      Em branco
                    </Badge>
                  )}
                </div>
                <p className="text-sm leading-relaxed text-foreground">{question.statement}</p>
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground tabular">
                  <span>
                    Sua resposta:{' '}
                    <strong className="text-foreground">
                      {answer?.isBlank ? 'Em branco' : formatOptionLabel(answer?.selectedOption)}
                    </strong>
                  </span>
                  <span>
                    Gabarito oficial:{' '}
                    <strong className="text-foreground">
                      {outcome === 'annulled' ? 'Anulada' : formatOptionLabel(question.officialAnswer)}
                    </strong>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {history.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-lg font-bold text-foreground">
            Histórico comparativo
          </h2>
          <ul className="flex flex-col divide-y divide-border border-y border-border">
            {history.map((run) => {
              const runScore = run.score;
              const isSelected = run.id === selectedRun.id;
              return (
                <li
                  key={run.id}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-3 py-3 text-sm',
                    isSelected && 'font-semibold',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs tabular text-muted-foreground">
                      {formatShortDate(run.finishedAt ?? run.startedAt)}
                    </span>
                    <span className="text-foreground">
                      {run.format === 'cebraspe' ? 'Cebraspe' : 'Múltipla escolha'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      ({run.mode === 'real_exam' ? 'Prova real' : 'Treino'})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs tabular">
                    <span className="font-mono font-bold text-foreground">
                      {runScore ? `${formatDecimalPt(runScore.netPercent)}%` : '—'}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      {runScore ? `${formatDecimalPt(runScore.avgSecondsPerQuestion)} s/q` : '—'}
                    </span>
                    <span className="text-muted-foreground">
                      {runScore?.cutoffDiff !== null && runScore?.cutoffDiff !== undefined
                        ? runScore.cutoffDiff >= 0
                          ? `+${formatDecimalPt(runScore.cutoffDiff)} pp`
                          : `${formatDecimalPt(runScore.cutoffDiff)} pp`
                        : 'Sem corte'}
                    </span>
                    <Link
                      to="/estudar/simulado/boletim"
                      search={{ id: run.id }}
                      className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                    >
                      {isSelected ? 'Atual' : 'Abrir'}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default MockExamReportPage;

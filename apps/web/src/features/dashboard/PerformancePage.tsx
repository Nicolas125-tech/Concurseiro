import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import {
  classifyAccuracyTone,
  formatFocusMinutesLabel,
  getTodayCivilDate,
  type AccuracyTone,
  type MockExamRun,
  type StreakDayStatus,
} from '@guara/core';
import type { ClockPort, EntityId, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  CRYPTO_DASHBOARD_ID_GEN,
  SYSTEM_DASHBOARD_CLOCK,
  dashboardQueryKeys,
  fetchPerformanceSnapshot,
} from '../../lib/dashboard-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { GamificationOverviewSection } from '../gamification/GamificationOverviewSection';

export interface PerformancePageProps {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly listMockHistory?: (args: {
    readonly storage: StoragePort;
    readonly accountId: string;
    readonly examProfileId: EntityId;
  }) => Promise<readonly MockExamRun[]>;
}

const ACCURACY_BAR_CLASS: Readonly<Record<AccuracyTone, string>> = {
  success: 'guara-accuracy-bar-success',
  warning: 'guara-accuracy-bar-warning',
  danger: 'guara-accuracy-bar-danger',
};

function formatDayMonth(civilDate: string): string {
  const parts = civilDate.split('-');
  if (parts.length !== 3) return civilDate;
  return `${parts[2]}/${parts[1]}`;
}

function getDayStatusLabel(date: string, status: StreakDayStatus): string {
  const label = formatDayMonth(date);
  if (status === 'active') return `${label}: dia com estudo registrado`;
  if (status === 'shielded') return `${label}: dia protegido por escudo semanal`;
  return `${label}: sem estudo registrado`;
}

function formatCutoffLabel(run: MockExamRun): {
  readonly label: string;
  readonly variant: 'success' | 'danger' | 'outline';
} {
  const diff = run.score?.cutoffDiff;
  if (diff === null || diff === undefined || !Number.isFinite(diff)) {
    return { label: 'Sem corte definido', variant: 'outline' };
  }
  const rounded = diff.toFixed(1).replace('.', ',');
  if (diff > 0) {
    return { label: `+${rounded} acima do corte`, variant: 'success' };
  }
  if (diff < 0) {
    return { label: `${rounded} abaixo do corte`, variant: 'danger' };
  }
  return { label: 'No corte', variant: 'success' };
}

export function PerformancePage({
  storage = storageAdapter,
  clock = SYSTEM_DASHBOARD_CLOCK,
  idGenerator = CRYPTO_DASHBOARD_ID_GEN,
  accountId: accountIdProp,
  listMockHistory,
}: PerformancePageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;
  const civilDate = useMemo(() => getTodayCivilDate(clock), [clock]);

  const { data: profiles = [] } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });

  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(
    profiles,
    storedExamId,
    storeActiveExamId,
  );

  const {
    data: snapshot,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: dashboardQueryKeys.performance(accountId, activeExamId, civilDate),
    queryFn: () =>
      fetchPerformanceSnapshot({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
        ...(listMockHistory ? { listMockHistory } : {}),
      }),
  });

  const totalWeeklyMin = snapshot?.weeklyFocus.totalMinutes ?? 0;
  const studyMin = snapshot?.weeklyFocus.studyMinutes ?? 0;
  const workMin = snapshot?.weeklyFocus.workMinutes ?? 0;
  const studyShare = totalWeeklyMin > 0 ? Math.min(1, studyMin / totalWeeklyMin) : 0;
  const workShare = totalWeeklyMin > 0 ? Math.min(1, workMin / totalWeeklyMin) : 0;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Desempenho
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            Dados reais de acerto por matéria, horas líquidas, constância e simulados.
          </p>
        </div>
        <Link
          to="/hoje"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
        >
          Voltar para Hoje
        </Link>
      </header>

      {isLoading || !snapshot ? (
        <p role="status" className="py-6 text-sm text-muted-foreground">
          Carregando desempenho…
        </p>
      ) : (
        <>
          <section
            data-testid="perf-subject-accuracy"
            aria-label="Acerto por matéria"
            className="flex min-w-0 flex-col gap-4 border-b border-border pb-6"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Acerto por matéria
              </h2>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                Geral: {snapshot.totalCorrect}/{snapshot.totalAnswered} (
                {snapshot.overallAccuracyPercent}%)
              </span>
            </div>

            {snapshot.subjectAccuracy.length === 0 ? (
              <div
                data-testid="perf-subject-accuracy-empty"
                className="flex flex-col items-start gap-4 py-3 sm:flex-row sm:items-center"
              >
                <GuaraMascot
                  state="empty"
                  size="sm"
                  alt="Lobo-guará aguardando questões reais para exibir o acerto por matéria."
                />
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-semibold text-foreground">
                    Nenhuma questão corrigida ainda
                  </p>
                  <p className="prose-measure text-xs text-muted-foreground">
                    Resolva questões reais para acompanhar seu percentual por disciplina (0% atual).
                  </p>
                </div>
              </div>
            ) : (
              <ul className="flex min-w-0 flex-col gap-3">
                {snapshot.subjectAccuracy.map((stat) => {
                  const tone = classifyAccuracyTone(stat.accuracyPercent);
                  const ratio = Math.min(1, Math.max(0, stat.accuracyPercent / 100));
                  return (
                    <li key={stat.subjectId} className="flex min-w-0 flex-col gap-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span className="min-w-0 break-words font-medium text-foreground">
                          {stat.subjectName}
                        </span>
                        <span className="shrink-0 font-mono text-xs font-semibold text-foreground tabular-nums">
                          {stat.correctCount}/{stat.totalAnswered} ({stat.accuracyPercent}%)
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`Acerto em ${stat.subjectName}`}
                        aria-valuenow={stat.accuracyPercent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="guara-progress-track h-2 w-full"
                      >
                        <div
                          className={cn(
                            'guara-progress-fill guara-gamification-bar-fill',
                            ACCURACY_BAR_CLASS[tone],
                          )}
                          style={{ transform: `scaleX(${ratio})` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            data-testid="perf-weekly-hours"
            aria-label="Horas semanais"
            className="flex min-w-0 flex-col gap-4 border-b border-border pb-6"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Horas semanais
              </h2>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                Total: {formatFocusMinutesLabel(totalWeeklyMin)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-foreground">Estudo</span>
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {formatFocusMinutesLabel(studyMin)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Proporção de horas de estudo na semana"
                  aria-valuenow={Math.round(studyShare * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="guara-progress-track h-2 w-full"
                >
                  <div
                    className="guara-progress-fill guara-gamification-bar-fill guara-hours-bar-study"
                    style={{ transform: `scaleX(${studyShare})` }}
                  />
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-foreground">Trabalho</span>
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {formatFocusMinutesLabel(workMin)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Proporção de horas de trabalho na semana"
                  aria-valuenow={Math.round(workShare * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="guara-progress-track h-2 w-full"
                >
                  <div
                    className="guara-progress-fill guara-gamification-bar-fill guara-hours-bar-work"
                    style={{ transform: `scaleX(${workShare})` }}
                  />
                </div>
              </div>
            </div>
          </section>

          <section
            data-testid="perf-consistency-28d"
            aria-label="Constância dos últimos 28 dias"
            className="flex min-w-0 flex-col gap-3 border-b border-border pb-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Últimos 28 dias
              </h2>
              <p className="text-xs text-muted-foreground tabular-nums">
                {snapshot.streak.currentStreakDays === 0
                  ? 'Comece hoje com qualquer sessão ou revisão para iniciar sua sequência.'
                  : `${snapshot.streak.currentStreakDays} ${
                      snapshot.streak.currentStreakDays === 1 ? 'dia seguido' : 'dias seguidos'
                    } · ${snapshot.streak.shieldsUsedThisWeek} ${
                      snapshot.streak.shieldsUsedThisWeek === 1
                        ? 'escudo usado nesta semana'
                        : 'escudos usados nesta semana'
                    }.`}
              </p>
            </div>

            <div
              data-testid="gamification-grid-28d"
              className="grid max-w-md grid-cols-7 gap-2"
            >
              {snapshot.streak.last28Days.map((day) => (
                <div
                  key={day.date}
                  data-streak-status={day.status}
                  title={getDayStatusLabel(day.date, day.status)}
                  aria-label={getDayStatusLabel(day.date, day.status)}
                  className={cn(
                    'guara-streak-cell flex aspect-square min-w-0 items-center justify-center rounded-sm font-mono text-xs font-medium tabular-nums',
                    day.status === 'active'
                      ? 'guara-streak-active'
                      : day.status === 'shielded'
                        ? 'guara-streak-shielded'
                        : 'guara-streak-missed',
                  )}
                >
                  {day.date.slice(8, 10)}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="guara-streak-dot guara-streak-active" aria-hidden="true" />
                Ativo
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="guara-streak-dot guara-streak-shielded" aria-hidden="true" />
                Protegido por escudo
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="guara-streak-dot guara-streak-missed" aria-hidden="true" />
                Sem registro
              </span>
            </div>
          </section>

          <section
            data-testid="perf-mock-history"
            aria-label="Histórico de simulados vs corte"
            className="flex min-w-0 flex-col gap-3 border-b border-border pb-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Histórico de simulados
              </h2>
              <Link
                to="/estudar/simulado"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              >
                Novo simulado
              </Link>
            </div>

            {snapshot.mockHistoryError ? (
              <div
                role="alert"
                className="flex flex-col items-start gap-3 border-l-2 border-destructive pl-3 py-1 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-sm font-medium text-destructive">
                  {snapshot.mockHistoryError}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void refetch()}
                >
                  Tentar novamente
                </Button>
              </div>
            ) : snapshot.mockHistory.length === 0 ? (
              <div
                data-testid="perf-mock-history-empty"
                className="flex flex-col items-start gap-3 py-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-sm text-muted-foreground">
                  Nenhum simulado concluído ainda. Conclua uma prova para comparar sua nota com o corte.
                </p>
                <Link
                  to="/estudar/simulado"
                  className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                >
                  Configurar simulado
                </Link>
              </div>
            ) : (
              <ul className="flex min-w-0 flex-col divide-y divide-border border-y border-border">
                {snapshot.mockHistory.map((run) => {
                  const dateLabel = formatDayMonth((run.finishedAt ?? run.startedAt).slice(0, 10));
                  const formatLabel = run.format === 'cebraspe' ? 'Cebraspe' : 'Padrão';
                  const netScore = run.score?.netScore ?? 0;
                  const netPercent = run.score?.netPercent ?? 0;
                  const cutoff = formatCutoffLabel(run);
                  return (
                    <li
                      key={run.id}
                      data-testid={`mock-history-row-${run.id}`}
                      className="flex min-w-0 flex-col gap-2 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground tabular-nums">
                            {formatLabel} · {dateLabel}
                          </span>
                          <Badge variant={cutoff.variant}>{cutoff.label}</Badge>
                        </div>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          Nota líquida: {netScore} ({netPercent}%)
                        </span>
                      </div>
                      <Link
                        to="/estudar/simulado/boletim"
                        search={{ id: run.id }}
                        className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                      >
                        Ver boletim
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <GamificationOverviewSection
        embedded
        hideStreakGrid
        storage={storage}
        clock={clock}
        idGenerator={idGenerator}
        accountId={accountId}
      />
    </div>
  );
}

export default PerformancePage;

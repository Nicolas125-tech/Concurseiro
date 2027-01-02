import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  STUDY_BLOCK_WEIGHT_LABELS,
  classifyExamCountdown,
  formatFocusMinutesLabel,
  getTodayCivilDate,
  getWeekStartDate,
  resolveFinalSprintStatus,
  type DailyTrailStep,
  type DayClosingSummary,
  type DueReviewsSummaryPort,
  type DailyLessonSummaryPort,
  type StudyBlock,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  CRYPTO_DAILY_TRAIL_ID_GEN,
  SYSTEM_DAILY_TRAIL_CLOCK,
  closeDailyTrail,
  completeTodayStudyBlock,
  completeTrailStep,
  dailyTrailQueryKeys,
  fetchDailyTrailData,
  fetchDayClosingSummary,
} from '../../lib/daily-trail-client';
import {
  createDefaultDueReviewsSummaryPort,
} from '../../lib/error-notebook-client';
import {
  createDefaultDueFlashcardsQueuePort,
} from '../../lib/flashcards-client';
import {
  fetchFinalSprintManualEnabled,
  finalSprintQueryKeys,
} from '../../lib/final-sprint-client';
import {
  fetchWeeklyFocusSummary,
  focusTimerQueryKeys,
} from '../../lib/focus-timer-client';
import { gamificationQueryKeys } from '../../lib/gamification-xp-emitter';
import { storageAdapter } from '../../lib/storage-client';
import { studyPlanQueryKeys } from '../../lib/study-plan-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { FinalSprintBadge } from '../questions-session/FinalSprintBadge';
import { GamificationSummaryStrip } from '../gamification/GamificationSummaryStrip';
import { DailyTrailSection } from './DailyTrailSection';
import { DayClosingView } from './DayClosingView';

export interface TodayPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly dueReviewsPort?: DueReviewsSummaryPort;
  readonly dailyLessonPort?: DailyLessonSummaryPort;
}

const WEIGHT_BADGE_VARIANT: Readonly<
  Record<StudyBlock['weight'], 'warning' | 'secondary' | 'outline'>
> = {
  high: 'warning',
  medium: 'secondary',
  low: 'outline',
};

export function TodayPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_DAILY_TRAIL_CLOCK,
  idGenerator = CRYPTO_DAILY_TRAIL_ID_GEN,
  dueReviewsPort,
  dailyLessonPort,
}: TodayPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const civilDate = useMemo(() => getTodayCivilDate(clock), [clock]);
  const weekStartCivilDate = useMemo(() => getWeekStartDate(civilDate), [civilDate]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [closingOpen, setClosingOpen] = useState(false);
  const [closingLoading, setClosingLoading] = useState(false);
  const [closingSummary, setClosingSummary] = useState<DayClosingSummary | null>(null);

  const { data: profiles = [], isLoading: profilesLoading } = useQuery({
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
  const activeExam = profiles.find((profile) => profile.id === activeExamId) ?? null;

  const resolvedDueReviewsPort = useMemo(
    () =>
      dueReviewsPort ??
      createDefaultDueReviewsSummaryPort(
        storage,
        createDefaultDueFlashcardsQueuePort(storage, clock),
      ),
    [dueReviewsPort, storage, clock],
  );

  const { data: trailData, isLoading: trailLoading } = useQuery({
    queryKey: dailyTrailQueryKeys.state(accountId, activeExamId, civilDate),
    queryFn: () =>
      fetchDailyTrailData({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId!,
        dueReviewsPort: resolvedDueReviewsPort,
        ...(dailyLessonPort ? { dailyLessonPort } : {}),
      }),
    enabled: Boolean(activeExamId),
  });

  const { data: weeklyFocus } = useQuery({
    queryKey: focusTimerQueryKeys.weeklySummary(accountId, weekStartCivilDate),
    queryFn: () => fetchWeeklyFocusSummary({ storage, clock, accountId }),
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

  const subtitle = useMemo(() => {
    if (!activeExam) {
      return 'Seu ponto de partida diário com foco limpo.';
    }
    if (activeExam.examDate) {
      const countdown = classifyExamCountdown(activeExam.examDate, clock.nowIso(), activeExam.status);
      if (countdown.kind === 'upcoming' || countdown.kind === 'final_sprint') {
        return `${activeExam.name} · ${countdown.label} até a prova`;
      }
      if (countdown.kind === 'today') {
        return `${activeExam.name} · Prova hoje`;
      }
      return `${activeExam.name} · ${countdown.label}`;
    }
    return activeExam.name;
  }, [activeExam, clock]);

  async function refreshTrail() {
    await queryClient.invalidateQueries({ queryKey: dailyTrailQueryKeys.all(accountId) });
  }

  async function handleCompleteCurrentStep(step: DailyTrailStep) {
    if (!activeExamId || !trailData) {
      return;
    }
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const reviewsPending =
        trailData.state.steps.find((item) => item.key === 'reviews')?.pendingCount ?? 0;
      const lessonPending =
        trailData.state.steps.find((item) => item.key === 'micro_lesson')?.pendingCount ?? 0;
      const updated = await completeTrailStep({
        storage,
        clock,
        idGenerator,
        accountId,
        examProfileId: activeExamId,
        stepKey: step.key,
        dueReviewsCount: reviewsPending,
        lessonPendingCount: lessonPending,
        questionsPendingCount: trailData.todayBlocks.length,
        reviewsReadFailed: trailData.reviewsReadFailed,
      });
      await refreshTrail();
      const nextStep = updated.steps.find((item) => item.key === updated.currentStepKey);
      setStatusMessage(
        nextStep
          ? `Etapa "${step.label}" concluída. Próxima etapa: ${nextStep.label}.`
          : `Etapa "${step.label}" concluída.`,
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível atualizar a etapa agora.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenClosing() {
    if (!activeExamId) {
      return;
    }
    setClosingOpen(true);
    setClosingLoading(true);
    setActionError(null);
    try {
      const isFinalStep =
        trailData?.state.currentStepKey === 'close_day' || Boolean(trailData?.state.completedAt);
      if (isFinalStep) {
        const result = await closeDailyTrail({
          storage,
          clock,
          idGenerator,
          accountId,
          examProfileId: activeExamId,
        });
        setClosingSummary(result.summary);
        await refreshTrail();
      } else {
        const summary = await fetchDayClosingSummary({
          storage,
          clock,
          accountId,
        });
        setClosingSummary(summary);
      }
    } catch (error) {
      setClosingSummary(null);
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível abrir o fechamento do dia.',
      );
    } finally {
      setClosingLoading(false);
    }
  }

  async function handleCompleteTodayBlock(block: StudyBlock) {
    if (!activeExamId) {
      return;
    }
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      await completeTodayStudyBlock({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
        blockId: block.id,
      });
      await Promise.all([
        refreshTrail(),
        queryClient.invalidateQueries({ queryKey: studyPlanQueryKeys.all(accountId) }),
        queryClient.invalidateQueries({ queryKey: gamificationQueryKeys.all(accountId) }),
      ]);
      setStatusMessage(`Bloco "${block.title}" concluído.`);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível concluir este bloco agora.',
      );
    } finally {
      setBusy(false);
    }
  }

  function handleNavigateStep(step: DailyTrailStep) {
    if (step.key === 'close_day') {
      void handleOpenClosing();
      return;
    }
    void navigate({ to: step.targetRoute });
  }

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
              Hoje
            </h1>
            {finalSprintStatus ? <FinalSprintBadge status={finalSprintStatus} /> : null}
          </div>
          <p className="text-sm text-muted-foreground tabular-nums">{subtitle}</p>
          {weeklyFocus ? (
            <p
              data-testid="today-weekly-focus"
              className="text-xs text-muted-foreground tabular-nums"
            >
              Foco na semana: {formatFocusMinutesLabel(weeklyFocus.totalMinutes)}
              {weeklyFocus.totalMinutes > 0
                ? ` · Estudo: ${formatFocusMinutesLabel(weeklyFocus.studyMinutes)} · Trabalho: ${formatFocusMinutesLabel(weeklyFocus.workMinutes)}`
                : ''}
            </p>
          ) : null}
        </div>
        <Link
          to="/hoje/desempenho"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
        >
          Ver desempenho
        </Link>
      </header>

      {statusMessage ? (
        <p
          role="status"
          aria-live="polite"
          data-testid="today-trail-status"
          className="text-sm text-muted-foreground"
        >
          {statusMessage}
        </p>
      ) : null}

      {actionError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {actionError}
        </p>
      ) : null}

      <GamificationSummaryStrip
        storage={storage}
        clock={clock}
        accountId={accountId}
        variant="inline"
      />

      {profilesLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando seu dia…
        </p>
      ) : !activeExam ? (
        <section
          data-testid="today-empty-state"
          className="flex flex-col items-center gap-5 py-10 text-center"
        >
          <GuaraMascot
            state="empty"
            alt="Lobo-guará aguardando a configuração inicial de um concurso."
            size="md"
          />
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
              Configure seu primeiro concurso
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Escolha seu concurso e rotina para organizar sua trilha diária e os blocos de estudo.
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
              to="/edital/plano"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Abrir plano semanal
            </Link>
          </div>
        </section>
      ) : trailLoading || !trailData ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Preparando sua trilha de hoje…
        </p>
      ) : (
        <>
          <DailyTrailSection
            state={trailData.state}
            busy={busy}
            reviewsReadFailed={trailData.reviewsReadFailed}
            {...(trailData.reviewsError ? { reviewsError: trailData.reviewsError } : {})}
            onContinueCurrent={handleNavigateStep}
            onCompleteCurrentStep={(step) => void handleCompleteCurrentStep(step)}
            onSelectStep={handleNavigateStep}
            onOpenClosing={() => void handleOpenClosing()}
          />

          <section aria-label="Blocos de hoje" className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Blocos de hoje
              </h2>
              <Link
                to="/edital/plano"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              >
                Editar plano
              </Link>
            </div>

            {trailData.todayBlocks.length === 0 ? (
              <div
                data-testid="today-blocks-empty"
                className="flex flex-col items-start gap-4 border-t border-border py-6 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-4">
                  <GuaraMascot
                    state="empty"
                    alt="Lobo-guará em pausa indicando que não há blocos planejados para hoje."
                    size="sm"
                  />
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-semibold text-foreground">
                      Nenhum bloco planejado para hoje
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Gere ou ajuste sua semana para trazer blocos diários para cá.
                    </p>
                  </div>
                </div>
                <Link
                  to="/edital/plano"
                  className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                >
                  Planejar semana
                </Link>
              </div>
            ) : (
              <ul
                aria-label="Blocos pendentes de hoje"
                className="flex min-w-0 flex-col border-t border-border"
              >
                {trailData.todayBlocks.map((block) => (
                  <li
                    key={block.id}
                    data-testid={`today-block-row-${block.id}`}
                    className="flex min-w-0 flex-col gap-3 border-b border-border py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                  >
                    <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-auto sm:flex-1">
                      <span className="min-w-0 break-words text-sm font-semibold text-foreground">
                        {block.title}
                      </span>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant={WEIGHT_BADGE_VARIANT[block.weight]}>
                          Peso {STUDY_BLOCK_WEIGHT_LABELS[block.weight]}
                        </Badge>
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {block.plannedMinutes} min
                        </span>
                      </div>
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        aria-label={`Concluir ${block.title}`}
                        onClick={() => void handleCompleteTodayBlock(block)}
                      >
                        <Check data-icon="inline-start" aria-hidden="true" />
                        Concluir
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <DayClosingView
            open={closingOpen}
            loading={closingLoading}
            summary={closingSummary}
            onOpenChange={setClosingOpen}
            storage={storage}
            clock={clock}
            accountId={accountId}
          />
        </>
      )}
    </div>
  );
}

export default TodayPage;

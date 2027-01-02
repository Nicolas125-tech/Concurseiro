import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { CalendarClock, Check, Flame, RotateCcw, Shield, SlidersHorizontal } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  DEFAULT_HOME_LAYOUT_PREFS,
  HOME_BLOCK_LABELS,
  STUDY_BLOCK_WEIGHT_LABELS,
  classifyAccuracyTone,
  classifyExamCountdown,
  formatExamDatePtBr,
  formatFocusMinutesLabel,
  getOrderedHomeBlocks,
  getTodayCivilDate,
  getWeekStartDate,
  moveHomeBlock,
  resetHomeLayoutPrefs,
  resolveFinalSprintStatus,
  toggleHomeBlock,
  type AccuracyTone,
  type DailyLessonSummaryPort,
  type DailyTrailStep,
  type DayClosingSummary,
  type DueReviewsSummaryPort,
  type HomeBlockKey,
  type HomeLayoutPrefs,
  type StreakDayStatus,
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
  dashboardQueryKeys,
  fetchHomeLayoutPrefs,
  fetchPerformanceSnapshot,
  resetHomeLayoutPrefsRemote,
  saveHomeLayoutPrefs,
} from '../../lib/dashboard-client';
import { createDefaultDueReviewsSummaryPort } from '../../lib/error-notebook-client';
import { createDefaultDueFlashcardsQueuePort } from '../../lib/flashcards-client';
import {
  fetchFinalSprintManualEnabled,
  finalSprintQueryKeys,
} from '../../lib/final-sprint-client';
import { createDefaultDailyLessonSummaryPort } from '../../lib/learning-mode-port';
import {
  fetchWeeklyFocusSummary,
  focusTimerQueryKeys,
} from '../../lib/focus-timer-client';
import {
  fetchGamificationSnapshot,
  gamificationQueryKeys,
} from '../../lib/gamification-client';
import { storageAdapter } from '../../lib/storage-client';
import { studyPlanQueryKeys } from '../../lib/study-plan-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { GamificationSummaryStrip } from '../gamification/GamificationSummaryStrip';
import { FinalSprintBadge } from '../questions-session/FinalSprintBadge';
import { DailyTrailSection } from '../today-trail/DailyTrailSection';
import { DayClosingView } from '../today-trail/DayClosingView';
import { HomeBlocksCustomizer } from './HomeBlocksCustomizer';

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

const ACCURACY_BAR_CLASS: Readonly<Record<AccuracyTone, string>> = {
  success: 'guara-accuracy-bar-success',
  warning: 'guara-accuracy-bar-warning',
  danger: 'guara-accuracy-bar-danger',
};

function getStreakDayLabel(date: string, status: StreakDayStatus): string {
  const parts = date.split('-');
  const dayMonth = parts.length === 3 ? `${parts[2]}/${parts[1]}` : date;
  if (status === 'active') return `${dayMonth}: dia com estudo registrado`;
  if (status === 'shielded') return `${dayMonth}: dia protegido por escudo`;
  return `${dayMonth}: sem registro`;
}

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
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');
  const layoutWriteSeqRef = useRef(0);
  const layoutWriteChainRef = useRef<Promise<void>>(Promise.resolve());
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

  const { data: layoutPrefs = DEFAULT_HOME_LAYOUT_PREFS } = useQuery({
    queryKey: dashboardQueryKeys.homeLayout(accountId),
    queryFn: () => fetchHomeLayoutPrefs(storage, accountId),
  });

  const resolvedDueReviewsPort = useMemo(
    () =>
      dueReviewsPort ??
      createDefaultDueReviewsSummaryPort(
        storage,
        createDefaultDueFlashcardsQueuePort(storage, clock),
      ),
    [dueReviewsPort, storage, clock],
  );

  const resolvedDailyLessonPort = useMemo(
    () => dailyLessonPort ?? createDefaultDailyLessonSummaryPort(storage),
    [dailyLessonPort, storage],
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
        dailyLessonPort: resolvedDailyLessonPort,
      }),
    enabled: Boolean(activeExamId),
  });

  const { data: weeklyFocus } = useQuery({
    queryKey: focusTimerQueryKeys.weeklySummary(accountId, weekStartCivilDate),
    queryFn: () => fetchWeeklyFocusSummary({ storage, clock, accountId }),
  });

  const { data: gamificationSnapshot } = useQuery({
    queryKey: gamificationQueryKeys.snapshot(accountId, civilDate),
    queryFn: () => fetchGamificationSnapshot({ storage, clock, accountId }),
    enabled: Boolean(activeExamId),
  });

  const { data: perfSnapshot } = useQuery({
    queryKey: dashboardQueryKeys.performance(accountId, activeExamId, civilDate),
    queryFn: () =>
      fetchPerformanceSnapshot({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
      }),
    enabled: Boolean(activeExamId),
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

  const examCountdown = useMemo(
    () =>
      activeExam
        ? classifyExamCountdown(activeExam.examDate, clock.nowIso(), activeExam.status)
        : null,
    [activeExam, clock],
  );

  const subtitle = useMemo(() => {
    if (!activeExam) {
      return 'Seu ponto de partida diário com foco limpo.';
    }
    if (examCountdown && (examCountdown.kind === 'upcoming' || examCountdown.kind === 'final_sprint')) {
      return `${activeExam.name} · ${examCountdown.label} até a prova`;
    }
    if (examCountdown?.kind === 'today') {
      return `${activeExam.name} · Prova hoje`;
    }
    if (examCountdown && activeExam.examDate) {
      return `${activeExam.name} · ${examCountdown.label}`;
    }
    return activeExam.name;
  }, [activeExam, examCountdown]);

  const orderedBlocks = useMemo(() => getOrderedHomeBlocks(layoutPrefs), [layoutPrefs]);
  const visibleBlocks = useMemo(
    () => orderedBlocks.filter((block) => block.visible),
    [orderedBlocks],
  );

  async function refreshTrailAndStats() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: dailyTrailQueryKeys.all(accountId) }),
      queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.all(accountId) }),
      queryClient.invalidateQueries({ queryKey: gamificationQueryKeys.all(accountId) }),
    ]);
  }

  function getLatestLayoutPrefs(): HomeLayoutPrefs {
    return (
      queryClient.getQueryData<HomeLayoutPrefs>(dashboardQueryKeys.homeLayout(accountId)) ??
      layoutPrefs
    );
  }

  function persistLayout(nextPrefs: HomeLayoutPrefs, announcement: string) {
    layoutWriteSeqRef.current += 1;
    const currentSeq = layoutWriteSeqRef.current;
    setActionError(null);
    queryClient.setQueryData(dashboardQueryKeys.homeLayout(accountId), nextPrefs);
    setLiveMessage(announcement);

    layoutWriteChainRef.current = layoutWriteChainRef.current
      .then(async () => {
        const saved = await saveHomeLayoutPrefs({
          storage,
          clock,
          idGenerator,
          accountId,
          prefs: nextPrefs,
        });
        if (currentSeq === layoutWriteSeqRef.current) {
          queryClient.setQueryData(dashboardQueryKeys.homeLayout(accountId), saved);
        }
      })
      .catch(async (error: unknown) => {
        if (currentSeq === layoutWriteSeqRef.current) {
          await queryClient.invalidateQueries({
            queryKey: dashboardQueryKeys.homeLayout(accountId),
          });
          setActionError(
            error instanceof Error
              ? error.message
              : 'Não foi possível salvar a ordem dos blocos.',
          );
        }
      });
  }

  function handleToggleBlock(key: HomeBlockKey) {
    const nextPrefs = toggleHomeBlock(getLatestLayoutPrefs(), key);
    const updated = nextPrefs.blocks.find((block) => block.key === key);
    const label = HOME_BLOCK_LABELS[key];
    persistLayout(
      nextPrefs,
      `${label} ${updated?.visible ? 'exibido' : 'ocultado'}.`,
    );
  }

  function handleMoveBlock(key: HomeBlockKey, direction: 'up' | 'down') {
    const nextPrefs = moveHomeBlock(getLatestLayoutPrefs(), key, direction);
    const position = nextPrefs.blocks.findIndex((block) => block.key === key) + 1;
    const label = HOME_BLOCK_LABELS[key];
    persistLayout(
      nextPrefs,
      `${label} movido para a posição ${position} de ${nextPrefs.blocks.length}.`,
    );
  }

  function handleResetLayout() {
    layoutWriteSeqRef.current += 1;
    const currentSeq = layoutWriteSeqRef.current;
    setActionError(null);
    const defaults = resetHomeLayoutPrefs();
    queryClient.setQueryData(dashboardQueryKeys.homeLayout(accountId), defaults);
    setLiveMessage('Blocos restaurados ao padrão.');

    layoutWriteChainRef.current = layoutWriteChainRef.current
      .then(async () => {
        const saved = await resetHomeLayoutPrefsRemote({
          storage,
          clock,
          idGenerator,
          accountId,
        });
        if (currentSeq === layoutWriteSeqRef.current) {
          queryClient.setQueryData(dashboardQueryKeys.homeLayout(accountId), saved);
        }
      })
      .catch(async (error: unknown) => {
        if (currentSeq === layoutWriteSeqRef.current) {
          await queryClient.invalidateQueries({
            queryKey: dashboardQueryKeys.homeLayout(accountId),
          });
          setActionError(
            error instanceof Error ? error.message : 'Não foi possível restaurar o padrão agora.',
          );
        }
      });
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
      await refreshTrailAndStats();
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
        await refreshTrailAndStats();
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
        refreshTrailAndStats(),
        queryClient.invalidateQueries({ queryKey: studyPlanQueryKeys.all(accountId) }),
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

  function renderSecondaryBlock(key: HomeBlockKey, orderIndex: number) {
    if (key === 'consistency_28d') {
      const streak = perfSnapshot?.streak ?? gamificationSnapshot?.streak;
      const days = streak?.last28Days ?? [];
      return (
        <section
          key={key}
          data-testid="home-block-consistency_28d"
          data-home-block-key={key}
          data-home-block-order={orderIndex}
          aria-label="Constância 28 dias"
          className="guara-home-block-section flex min-h-24 min-w-0 flex-col gap-3 border-t border-border pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold tracking-tight text-foreground">
              Constância 28 dias
            </h3>
            <Link
              to="/hoje/desempenho"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            >
              Ver constância
            </Link>
          </div>
          {!streak ? (
            <p className="text-xs text-muted-foreground">Carregando constância…</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground tabular-nums">
                  <Flame className="size-3.5 text-warning" aria-hidden="true" />
                  {streak.currentStreakDays}{' '}
                  {streak.currentStreakDays === 1 ? 'dia seguido' : 'dias seguidos'}
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Shield className="size-3.5 text-warning" aria-hidden="true" />
                  {streak.shieldsRemainingThisWeek}/{streak.weeklyShieldLimit} escudos
                </span>
              </div>
              <div className="grid max-w-xs grid-cols-7 gap-1.5">
                {days.map((day) => (
                  <div
                    key={day.date}
                    data-streak-status={day.status}
                    title={getStreakDayLabel(day.date, day.status)}
                    aria-label={getStreakDayLabel(day.date, day.status)}
                    className={cn(
                      'guara-streak-cell flex aspect-square min-w-0 items-center justify-center rounded-sm font-mono text-xs tabular-nums',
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
            </>
          )}
        </section>
      );
    }

    if (key === 'weekly_goals') {
      const studyMin = weeklyFocus?.studyMinutes ?? 0;
      const workMin = weeklyFocus?.workMinutes ?? 0;
      const totalMin = weeklyFocus?.totalMinutes ?? 0;
      const weeklyHoursGoal = gamificationSnapshot?.prefs.weeklyHoursGoal ?? 10;
      const goalMinutes = Math.max(60, weeklyHoursGoal * 60);
      const ratio = Math.min(1, Math.max(0, studyMin / goalMinutes));
      const dailyQuestionsMission = gamificationSnapshot?.missions.find(
        (mission) => mission.id === 'daily_questions',
      );
      return (
        <section
          key={key}
          data-testid="home-block-weekly_goals"
          data-home-block-key={key}
          data-home-block-order={orderIndex}
          aria-label="Metas da semana"
          className="guara-home-block-section flex min-h-24 min-w-0 flex-col gap-3 border-t border-border pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold tracking-tight text-foreground">
              Metas da semana
            </h3>
            <Link
              to="/hoje/desempenho"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            >
              Ver metas
            </Link>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-foreground tabular-nums">
                Estudo: {formatFocusMinutesLabel(studyMin)} / {weeklyHoursGoal}h
              </span>
              <span className="text-muted-foreground tabular-nums">
                Trabalho: {formatFocusMinutesLabel(workMin)} · Total:{' '}
                {formatFocusMinutesLabel(totalMin)}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Progresso semanal de horas líquidas de estudo"
              aria-valuenow={Math.round(ratio * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="guara-progress-track w-full"
            >
              <div
                className="guara-progress-fill guara-gamification-bar-fill guara-hours-bar-study"
                style={{ transform: `scaleX(${ratio})` }}
              />
            </div>
          </div>

          {dailyQuestionsMission ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              Questões hoje: {dailyQuestionsMission.current}/{dailyQuestionsMission.target} (
              {dailyQuestionsMission.progressPercent}%)
            </p>
          ) : null}
        </section>
      );
    }

    if (key === 'exam_countdown') {
      const formattedDate = formatExamDatePtBr(activeExam?.examDate);
      return (
        <section
          key={key}
          data-testid="home-block-exam_countdown"
          data-home-block-key={key}
          data-home-block-order={orderIndex}
          aria-label="Contagem regressiva"
          className="guara-home-block-section flex min-h-24 min-w-0 flex-col gap-3 border-t border-border pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold tracking-tight text-foreground">
              Contagem regressiva
            </h3>
            <Link
              to="/mundo/minhas-provas"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            >
              Minhas provas
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <CalendarClock className="size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-mono text-xl font-bold text-foreground tabular-nums">
                {examCountdown?.label ?? 'Sem data'}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {activeExam?.name ?? 'Concurso ativo'} · {formattedDate}
              </span>
            </div>
          </div>
        </section>
      );
    }

    const stats = perfSnapshot?.subjectAccuracy ?? [];
    const topStats = stats.slice(0, 4);
    return (
      <section
        key={key}
        data-testid="home-block-subject_accuracy"
        data-home-block-key={key}
        data-home-block-order={orderIndex}
        aria-label="Acerto por matéria"
        className="guara-home-block-section flex min-h-24 min-w-0 flex-col gap-3 border-t border-border pt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-lg font-bold tracking-tight text-foreground">
            Acerto por matéria
          </h3>
          <Link
            to="/hoje/desempenho"
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
          >
            Ver desempenho
          </Link>
        </div>

        {topStats.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Resolva questões reais para acompanhar seu acerto por matéria (0% registrado).
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2.5">
            {topStats.map((stat) => {
              const tone = classifyAccuracyTone(stat.accuracyPercent);
              const ratio = Math.min(1, Math.max(0, stat.accuracyPercent / 100));
              return (
                <li key={stat.subjectId} className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">
                      {stat.subjectName}
                    </span>
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                      {stat.correctCount}/{stat.totalAnswered} ({stat.accuracyPercent}%)
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`Acerto em ${stat.subjectName}`}
                    aria-valuenow={stat.accuracyPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="guara-progress-track w-full"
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
    );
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

          <section aria-label="Resumo configurável" className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Resumo do progresso
              </h2>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-expanded={customizerOpen}
                aria-controls="home-blocks-customizer"
                onClick={() => setCustomizerOpen((prev) => !prev)}
              >
                <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
                Personalizar blocos
              </Button>
            </div>

            {customizerOpen ? (
              <HomeBlocksCustomizer
                id="home-blocks-customizer"
                prefs={layoutPrefs}
                liveMessage={liveMessage}
                onToggleBlock={handleToggleBlock}
                onMoveBlock={handleMoveBlock}
                onReset={handleResetLayout}
              />
            ) : null}

            {visibleBlocks.length === 0 ? (
              <div
                data-testid="home-blocks-all-hidden"
                className="flex flex-col items-start gap-3 border-t border-border py-6 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-sm text-muted-foreground">
                  Todos os blocos de resumo estão ocultos. Sua trilha diária continua disponível acima.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleResetLayout}
                >
                  <RotateCcw data-icon="inline-start" aria-hidden="true" />
                  Restaurar padrão
                </Button>
              </div>
            ) : (
              <div
                data-testid="home-blocks-list"
                className="grid min-w-0 grid-cols-1 gap-6 sm:grid-cols-2"
              >
                {visibleBlocks.map((block, index) => renderSecondaryBlock(block.key, index))}
              </div>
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

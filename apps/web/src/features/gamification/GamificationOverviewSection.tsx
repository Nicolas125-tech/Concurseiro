import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Award, CheckCircle2, Flame, Shield } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DAILY_QUESTIONS_GOAL_RANGE,
  WEEKLY_HOURS_GOAL_RANGE,
  WEEKLY_SHIELD_LIMIT_RANGE,
  XP_SOURCE_LABELS,
  getTodayCivilDate,
  type MasteryBadgeTier,
  type MissionProgress,
  type StreakDayStatus,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  GuaraMascot,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { GamificationPrefsSchema } from '@guara/shared-schemas';
import {
  CRYPTO_GAMIFICATION_ID_GEN,
  SYSTEM_GAMIFICATION_CLOCK,
  claimMissionBonus,
  fetchGamificationSnapshot,
  gamificationQueryKeys,
  saveGamificationPrefs,
} from '../../lib/gamification-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';

export interface GamificationOverviewSectionProps {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
  readonly embedded?: boolean;
  readonly hideStreakGrid?: boolean;
}

function formatDayMonth(civilDate: string): string {
  const parts = civilDate.split('-');
  if (parts.length !== 3) return civilDate;
  return `${parts[2]}/${parts[1]}`;
}

function formatMissionCounter(mission: MissionProgress): string {
  if (mission.id === 'weekly_hours') {
    const doneHours = Math.floor(mission.current / 60);
    const doneRemMin = mission.current % 60;
    const targetHours = Math.round(mission.target / 60);
    const doneLabel =
      doneRemMin > 0 ? `${doneHours}h ${doneRemMin}min` : `${doneHours}h`;
    return `${doneLabel} / ${targetHours}h`;
  }
  return `${mission.current} / ${mission.target}`;
}

function getDayStatusLabel(date: string, status: StreakDayStatus): string {
  const label = formatDayMonth(date);
  if (status === 'active') return `${label}: dia com estudo registrado`;
  if (status === 'shielded') return `${label}: dia protegido por escudo semanal`;
  return `${label}: sem estudo registrado`;
}

function parseIntField(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return Number.NaN;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

const BADGE_VARIANT_BY_TIER: Readonly<
  Record<MasteryBadgeTier, 'warning' | 'secondary' | 'outline'>
> = {
  gold: 'warning',
  silver: 'secondary',
  bronze: 'outline',
};

export function GamificationOverviewSection({
  storage = storageAdapter,
  clock = SYSTEM_GAMIFICATION_CLOCK,
  idGenerator = CRYPTO_GAMIFICATION_ID_GEN,
  accountId: accountIdProp,
  embedded = false,
  hideStreakGrid = false,
}: GamificationOverviewSectionProps) {
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const civilDate = useMemo(() => getTodayCivilDate(clock), [clock]);

  const { data: snapshot, isLoading } = useQuery({
    queryKey: gamificationQueryKeys.snapshot(accountId, civilDate),
    queryFn: () => fetchGamificationSnapshot({ storage, clock, accountId }),
  });

  const [draftPrefs, setDraftPrefs] = useState<{
    readonly weeklyShieldLimit: string;
    readonly dailyQuestionsGoal: string;
    readonly weeklyHoursGoal: string;
  } | null>(null);

  const [savingPrefs, setSavingPrefs] = useState(false);
  const [claimingMissionId, setClaimingMissionId] = useState<string | null>(null);
  const claimingLockRef = useRef<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const weeklyShieldLimit =
    draftPrefs?.weeklyShieldLimit ?? String(snapshot?.prefs.weeklyShieldLimit ?? 2);
  const dailyQuestionsGoal =
    draftPrefs?.dailyQuestionsGoal ?? String(snapshot?.prefs.dailyQuestionsGoal ?? 20);
  const weeklyHoursGoal =
    draftPrefs?.weeklyHoursGoal ?? String(snapshot?.prefs.weeklyHoursGoal ?? 10);

  function updateDraftField(
    field: 'weeklyShieldLimit' | 'dailyQuestionsGoal' | 'weeklyHoursGoal',
    value: string,
  ) {
    setDraftPrefs({
      weeklyShieldLimit,
      dailyQuestionsGoal,
      weeklyHoursGoal,
      [field]: value,
    });
    if (formError) setFormError(null);
  }

  async function handleClaimMission(mission: MissionProgress) {
    if (claimingLockRef.current.has(mission.id) || mission.claimed || !mission.completed) {
      return;
    }
    claimingLockRef.current.add(mission.id);
    setClaimingMissionId(mission.id);
    setFormError(null);
    setStatusMessage(null);
    try {
      const result = await claimMissionBonus({
        storage,
        clock,
        idGenerator,
        accountId,
        missionId: mission.id,
      });
      if (!result.ok) {
        setFormError(result.error);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: gamificationQueryKeys.all(accountId) });
      setStatusMessage(
        result.alreadyClaimed
          ? 'O bônus desta meta já havia sido creditado.'
          : `Bônus de +${mission.rewardXp} XP creditado.`,
      );
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'Não foi possível resgatar o bônus agora.',
      );
    } finally {
      claimingLockRef.current.delete(mission.id);
      setClaimingMissionId(null);
    }
  }

  async function handleSavePrefs(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setStatusMessage(null);

    const candidate = {
      weeklyShieldLimit: parseIntField(weeklyShieldLimit),
      dailyQuestionsGoal: parseIntField(dailyQuestionsGoal),
      weeklyHoursGoal: parseIntField(weeklyHoursGoal),
    };

    const parsed = GamificationPrefsSchema.safeParse(candidate);
    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ?? 'Revise os valores informados antes de salvar.',
      );
      return;
    }

    setSavingPrefs(true);
    try {
      const saved = await saveGamificationPrefs({
        storage,
        clock,
        idGenerator,
        accountId,
        prefs: parsed.data,
      });
      if (!saved.ok) {
        setFormError(saved.error);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: gamificationQueryKeys.all(accountId) });
      setDraftPrefs(null);
      setStatusMessage('Metas e escudos salvos neste dispositivo.');
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'Não foi possível salvar suas preferências agora.',
      );
    } finally {
      setSavingPrefs(false);
    }
  }

  if (isLoading || !snapshot) {
    return (
      <div className={embedded ? 'py-6' : 'guara-page py-12'} role="status">
        <p className="text-sm text-muted-foreground">Carregando desempenho…</p>
      </div>
    );
  }

  const { level, streak, missions, badges, recentXpEvents, todayXp, corruptedEventsCount } =
    snapshot;
  const levelScaleRatio = Math.min(1, Math.max(0, level.progressPercent / 100));

  return (
    <div className={embedded ? 'flex min-w-0 flex-col gap-8' : 'guara-page flex min-w-0 flex-col gap-8'}>
      {embedded ? null : (
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
              Desempenho
            </h1>
            <p className="prose-measure text-sm text-muted-foreground">
              Progresso 100% individual ligado à constância diária, metas e domínio real por matéria.
            </p>
          </div>
          <Link
            to="/hoje"
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
          >
            Voltar para Hoje
          </Link>
        </header>
      )}

      {corruptedEventsCount > 0 ? (
        <p
          role="status"
          data-testid="gamification-corrupted-notice"
          className="border-l-2 border-warning pl-3 text-sm text-muted-foreground"
        >
          {corruptedEventsCount}{' '}
          {corruptedEventsCount === 1
            ? 'registro inválido de XP foi ignorado com segurança.'
            : 'registros inválidos de XP foram ignorados com segurança.'}
        </p>
      ) : null}

      {statusMessage ? (
        <p role="status" aria-live="polite" className="text-sm font-medium text-success">
          {statusMessage}
        </p>
      ) : null}

      <section
        aria-label="Resumo de nível e constância"
        className="flex min-w-0 flex-col gap-5 border-b border-border pb-6"
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="font-display text-2xl font-bold text-primary tabular-nums">
                Nível {level.level}
              </span>
              <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                {level.totalXp} XP
              </span>
              {todayXp > 0 ? (
                <span className="text-xs font-medium text-success tabular-nums">
                  +{todayXp} XP hoje
                </span>
              ) : null}
            </div>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {level.currentLevelXp}/{level.nextLevelXp} XP ({level.progressPercent}%)
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Progresso para o próximo nível"
            aria-valuenow={level.progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="guara-progress-track h-2 w-full"
          >
            <div
              className="guara-progress-fill guara-gamification-bar-fill"
              style={{ transform: `scaleX(${levelScaleRatio})` }}
            />
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-4 pt-1 sm:grid-cols-4">
          <div className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Flame className="size-3.5 text-warning" aria-hidden="true" />
              <span>Sequência atual</span>
            </dt>
            <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
              {streak.currentStreakDays}{' '}
              {streak.currentStreakDays === 1 ? 'dia' : 'dias'}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">Melhor sequência</dt>
            <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
              {streak.bestStreakDays} {streak.bestStreakDays === 1 ? 'dia' : 'dias'}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Shield className="size-3.5 text-warning" aria-hidden="true" />
              <span>Escudos da semana</span>
            </dt>
            <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
              {streak.shieldsRemainingThisWeek}/{streak.weeklyShieldLimit}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">XP hoje</dt>
            <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
              {todayXp} XP
            </dd>
          </div>
        </dl>
      </section>

      {hideStreakGrid ? null : (
      <section
        aria-label="Constância dos últimos 28 dias"
        className="flex min-w-0 flex-col gap-3 border-b border-border pb-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
            Últimos 28 dias
          </h2>
          <p className="text-xs text-muted-foreground">
            {streak.currentStreakDays === 0
              ? 'Comece hoje com qualquer sessão ou revisão para iniciar sua sequência.'
              : `${streak.shieldsUsedThisWeek} ${
                  streak.shieldsUsedThisWeek === 1
                    ? 'escudo usado nesta semana'
                    : 'escudos usados nesta semana'
                }.`}
          </p>
        </div>

        <div
          data-testid="gamification-grid-28d"
          className="grid max-w-md grid-cols-7 gap-2"
        >
          {streak.last28Days.map((day) => (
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
      )}

      <section
        aria-label="Metas diárias e semanais"
        className="flex min-w-0 flex-col gap-3 border-b border-border pb-6"
      >
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Metas e missões
        </h2>
        <ul className="flex min-w-0 flex-col divide-y divide-border border-y border-border">
          {missions.map((mission) => {
            const ratio = Math.min(1, Math.max(0, mission.progressPercent / 100));
            const isClaiming = claimingMissionId === mission.id;
            return (
              <li
                key={mission.id}
                data-testid={`mission-row-${mission.id}`}
                className="flex min-w-0 flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {mission.title}
                    </span>
                    <Badge variant="outline">
                      {mission.period === 'daily' ? 'Diária' : 'Semanal'}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      +{mission.rewardXp} XP
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{mission.description}</p>
                  <div className="flex items-center gap-3 pt-0.5">
                    <div
                      role="progressbar"
                      aria-label={mission.title}
                      aria-valuenow={mission.progressPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="guara-progress-track flex-1 max-w-sm"
                    >
                      <div
                        className={cn(
                          'guara-progress-fill guara-gamification-bar-fill',
                          mission.completed && 'guara-progress-fill-complete',
                        )}
                        style={{ transform: `scaleX(${ratio})` }}
                      />
                    </div>
                    <span className="shrink-0 font-mono text-xs font-semibold text-foreground tabular-nums">
                      {formatMissionCounter(mission)}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center">
                  {mission.claimed ? (
                    <Badge variant="success" className="gap-1">
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      Bônus creditado
                    </Badge>
                  ) : mission.completed ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isClaiming}
                      onClick={() => void handleClaimMission(mission)}
                    >
                      {isClaiming ? 'Resgatando…' : 'Resgatar bônus'}
                    </Button>
                  ) : (
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {mission.progressPercent}%
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section
        aria-label="Selos de domínio por matéria"
        className="flex min-w-0 flex-col gap-3 border-b border-border pb-6"
      >
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Selos de domínio por matéria
        </h2>
        {badges.length === 0 ? (
          <div
            data-testid="mastery-badges-empty"
            className="flex flex-col items-start gap-4 py-4 sm:flex-row sm:items-center"
          >
            <GuaraMascot
              state="empty"
              size="sm"
              alt="Lobo-guará aguardando questões reais para calcular selos de domínio."
            />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-foreground">
                Ainda sem selos conquistados
              </p>
              <p className="prose-measure text-xs text-muted-foreground">
                Responda ao menos 10 questões reais em uma matéria com 60% de acerto para liberar Bronze (Prata: 30 e 75%; Ouro: 60 e 85%).
              </p>
            </div>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {badges.map((badge) => (
              <li
                key={badge.subjectId}
                data-testid={`mastery-badge-${badge.subjectId}`}
                className="flex min-w-0 items-center justify-between gap-3 border-b border-border py-3"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm font-semibold text-foreground">
                    {badge.subjectName}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {badge.correctQuestions}/{badge.totalQuestions} ({badge.accuracyPercent}%)
                  </span>
                </div>
                <Badge variant={BADGE_VARIANT_BY_TIER[badge.tier]} className="shrink-0 gap-1">
                  <Award className="size-3.5" aria-hidden="true" />
                  {badge.tierLabel}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-label="Configurar metas e escudos semanais"
        className="flex min-w-0 flex-col gap-4 border-b border-border pb-6"
      >
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
            Metas e escudos
          </h2>
          <p className="prose-measure text-sm text-muted-foreground">
            Escudos protegem sua sequência automaticamente quando você perde um dia dentro da semana.
          </p>
        </div>

        <form
          onSubmit={(event) => void handleSavePrefs(event)}
          noValidate
          className="flex max-w-2xl min-w-0 flex-col gap-4"
        >
          <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field invalid={Boolean(formError)}>
              <FieldLabel htmlFor="gm-weekly-shields">
                Escudos semanais ({WEEKLY_SHIELD_LIMIT_RANGE.min}–{WEEKLY_SHIELD_LIMIT_RANGE.max})
              </FieldLabel>
              <Input
                id="gm-weekly-shields"
                type="number"
                inputMode="numeric"
                value={weeklyShieldLimit}
                disabled={savingPrefs}
                aria-invalid={formError ? true : undefined}
                aria-describedby={formError ? 'gm-prefs-error' : undefined}
                onChange={(event) => updateDraftField('weeklyShieldLimit', event.target.value)}
              />
            </Field>
            <Field invalid={Boolean(formError)}>
              <FieldLabel htmlFor="gm-daily-questions">
                Meta diária de questões
              </FieldLabel>
              <Input
                id="gm-daily-questions"
                type="number"
                inputMode="numeric"
                value={dailyQuestionsGoal}
                disabled={savingPrefs}
                aria-invalid={formError ? true : undefined}
                aria-describedby={formError ? 'gm-prefs-error' : undefined}
                onChange={(event) => updateDraftField('dailyQuestionsGoal', event.target.value)}
              />
              <FieldDescription>
                {DAILY_QUESTIONS_GOAL_RANGE.min} a {DAILY_QUESTIONS_GOAL_RANGE.max} por dia.
              </FieldDescription>
            </Field>
            <Field invalid={Boolean(formError)}>
              <FieldLabel htmlFor="gm-weekly-hours">
                Meta semanal de horas
              </FieldLabel>
              <Input
                id="gm-weekly-hours"
                type="number"
                inputMode="numeric"
                value={weeklyHoursGoal}
                disabled={savingPrefs}
                aria-invalid={formError ? true : undefined}
                aria-describedby={formError ? 'gm-prefs-error' : undefined}
                onChange={(event) => updateDraftField('weeklyHoursGoal', event.target.value)}
              />
              <FieldDescription>
                {WEEKLY_HOURS_GOAL_RANGE.min} a {WEEKLY_HOURS_GOAL_RANGE.max} h/semana.
              </FieldDescription>
            </Field>
          </FieldGroup>

          {formError ? (
            <p
              id="gm-prefs-error"
              role="alert"
              className="text-sm font-medium text-destructive"
            >
              {formError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="default" size="md" disabled={savingPrefs}>
              {savingPrefs ? 'Salvando…' : 'Salvar metas'}
            </Button>
          </div>
        </form>
      </section>

      <section aria-label="Registros recentes de XP" className="flex min-w-0 flex-col gap-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Atividade recente de XP
        </h2>
        {recentXpEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum ponto registrado ainda. Conclua uma sessão rápida, questão ou revisão para começar.
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border border-y border-border">
            {recentXpEvents.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="font-medium text-foreground">
                    {XP_SOURCE_LABELS[event.source]}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDayMonth(event.civilDate)}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-sm font-semibold text-primary tabular-nums">
                  +{event.amount} XP
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default GamificationOverviewSection;

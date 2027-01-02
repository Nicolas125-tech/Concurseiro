import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Flame, Shield } from 'lucide-react';
import { useMemo } from 'react';
import { getTodayCivilDate } from '@guara/core';
import type { ClockPort, StoragePort } from '@guara/core/ports';
import { Badge, buttonVariants, cn } from '@guara/design-system';
import {
  SYSTEM_GAMIFICATION_CLOCK,
  fetchGamificationSnapshot,
  gamificationQueryKeys,
} from '../../lib/gamification-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';

export interface GamificationSummaryStripProps {
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
  readonly variant?: 'inline' | 'compact';
}

export function GamificationSummaryStrip({
  storage = storageAdapter,
  clock = SYSTEM_GAMIFICATION_CLOCK,
  accountId: accountIdProp,
  variant = 'inline',
}: GamificationSummaryStripProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const civilDate = useMemo(() => getTodayCivilDate(clock), [clock]);

  const { data: snapshot } = useQuery({
    queryKey: gamificationQueryKeys.snapshot(accountId, civilDate),
    queryFn: () => fetchGamificationSnapshot({ storage, clock, accountId }),
  });

  if (!snapshot) {
    return null;
  }

  const level = snapshot.level;
  const streak = snapshot.streak;
  const scaleRatio = Math.min(1, Math.max(0, level.progressPercent / 100));

  if (variant === 'compact') {
    return (
      <section
        aria-label="Resumo de progresso individual"
        data-testid="gamification-summary-compact"
        className="flex min-w-0 flex-col gap-2.5 border-t border-border pt-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="default" className="font-mono tabular-nums">
              Nível {level.level}
            </Badge>
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {level.totalXp} XP
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Flame className="size-3.5 text-warning" aria-hidden="true" />
              <span>
                {streak.currentStreakDays}{' '}
                {streak.currentStreakDays === 1 ? 'dia' : 'dias'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Shield className="size-3.5 text-warning" aria-hidden="true" />
              <span>
                {streak.shieldsRemainingThisWeek}/{streak.weeklyShieldLimit}
              </span>
            </span>
          </div>
        </div>
        <div
          role="progressbar"
          aria-label="Progresso para o próximo nível"
          aria-valuenow={level.progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="guara-progress-track w-full"
        >
          <div
            className="guara-progress-fill guara-gamification-bar-fill"
            style={{ transform: `scaleX(${scaleRatio})` }}
          />
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Seu progresso individual"
      data-testid="gamification-summary-strip"
      className="flex min-w-0 flex-col gap-3 border-y border-border py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <Badge variant="default" className="font-mono tabular-nums">
            Nível {level.level}
          </Badge>
          <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
            {level.totalXp} XP
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {level.currentLevelXp}/{level.nextLevelXp} XP neste nível
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Progresso para o próximo nível"
          aria-valuenow={level.progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="guara-progress-track w-full max-w-md"
        >
          <div
            className="guara-progress-fill guara-gamification-bar-fill"
            style={{ transform: `scaleX(${scaleRatio})` }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span
          className="inline-flex items-center gap-1.5 font-medium text-foreground tabular-nums"
          title="Sequência diária"
        >
          <Flame className="size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            {streak.currentStreakDays}{' '}
            {streak.currentStreakDays === 1 ? 'dia seguido' : 'dias seguidos'}
          </span>
        </span>
        <span
          className="inline-flex items-center gap-1.5 font-medium text-foreground tabular-nums"
          title="Escudos semanais disponíveis"
        >
          <Shield className="size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>
            {streak.shieldsRemainingThisWeek}/{streak.weeklyShieldLimit} escudos
          </span>
        </span>
        <Link
          to="/hoje/desempenho"
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
        >
          Ver metas
        </Link>
      </div>
    </section>
  );
}

export default GamificationSummaryStrip;

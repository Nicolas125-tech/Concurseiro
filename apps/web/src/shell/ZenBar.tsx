import { Link } from '@tanstack/react-router';
import { ArrowLeft, BookOpen, LayoutGrid, Pause, Play, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  EXPRESS_REVIEW_ONE_MINUTE_MS,
  formatCountdownClock,
  getCountdownMilestoneAnnouncement,
  getRemainingMs,
  type CountdownTimerState,
} from '@guara/core';
import { cn } from '@guara/design-system';
import { getZenExitPath, getZenTitle } from '../lib/routes-catalog';
import { formatElapsedClock } from '../lib/theme-utils';
import { useUiStore } from '../stores/ui.store';
import { useZenSessionStore } from '../stores/zen-session.store';

interface ZenClockProps {
  readonly running: boolean;
}

function ZenClock({ running }: ZenClockProps) {
  const accumulatedMsRef = useRef(0);
  const startedAtMsRef = useRef<number | null>(null);
  const [displayMs, setDisplayMs] = useState(0);

  useEffect(() => {
    if (!running) {
      if (startedAtMsRef.current !== null) {
        accumulatedMsRef.current += Date.now() - startedAtMsRef.current;
        startedAtMsRef.current = null;
      }
      return undefined;
    }

    if (startedAtMsRef.current === null) {
      startedAtMsRef.current = Date.now();
    }

    const tick = () => {
      const start = startedAtMsRef.current;
      const live = start !== null ? Date.now() - start : 0;
      setDisplayMs(accumulatedMsRef.current + live);
    };

    const id = globalThis.setInterval(tick, 1000);
    return () => globalThis.clearInterval(id);
  }, [running]);

  return (
    <span
      data-testid="zen-timer"
      data-timer-mode="elapsed"
      aria-live="off"
      aria-label="Cronômetro da sessão"
      className="font-mono text-sm font-bold tabular text-foreground"
    >
      {formatElapsedClock(displayMs)}
    </span>
  );
}

interface ZenCountdownClockProps {
  readonly countdown: CountdownTimerState;
  readonly onExpire: (() => void) | null;
}

function ZenCountdownClock({ countdown, onExpire }: ZenCountdownClockProps) {
  const [displayMs, setDisplayMs] = useState(() => Math.max(0, countdown.remainingMs));
  const [announcement, setAnnouncement] = useState('');
  const prevRemainingRef = useRef<number | null>(null);
  const expiredTargetRef = useRef<number | null>(null);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    const syncNow = () => {
      const next = getRemainingMs(countdown, Date.now());
      const prev = prevRemainingRef.current ?? next;
      const milestone = getCountdownMilestoneAnnouncement(prev, next);
      if (milestone) {
        setAnnouncement(milestone);
      }
      prevRemainingRef.current = next;
      setDisplayMs(next);

      if (
        countdown.status === 'running' &&
        next === 0 &&
        countdown.targetEndAtMs !== null &&
        expiredTargetRef.current !== countdown.targetEndAtMs
      ) {
        expiredTargetRef.current = countdown.targetEndAtMs;
        onExpireRef.current?.();
      }
    };

    const initialSyncId = globalThis.setTimeout(syncNow, 0);
    if (countdown.status !== 'running') {
      return () => globalThis.clearTimeout(initialSyncId);
    }

    const id = globalThis.setInterval(syncNow, 250);
    return () => {
      globalThis.clearTimeout(initialSyncId);
      globalThis.clearInterval(id);
    };
  }, [countdown]);

  const isLowTime = displayMs <= EXPRESS_REVIEW_ONE_MINUTE_MS && countdown.status !== 'finished';

  return (
    <>
      <span
        data-testid="zen-timer"
        data-timer-mode="countdown"
        aria-live="off"
        aria-label="Tempo restante da revisão"
        className={cn(
          'font-mono text-sm font-bold tabular',
          isLowTime ? 'text-warning' : 'text-foreground',
        )}
      >
        {formatCountdownClock(displayMs)}
      </span>
      <span
        data-testid="zen-timer-announcement"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </span>
    </>
  );
}

export interface ZenBarProps {
  readonly pathname: string;
}

export function ZenBar({ pathname }: ZenBarProps) {
  const [running, setRunning] = useState(true);
  const setActiveTimerRunning = useUiStore((state) => state.setActiveTimerRunning);
  const progressRatio = useZenSessionStore((state) => state.progressRatio);
  const comboCount = useZenSessionStore((state) => state.comboCount);
  const hasMaterialControl = useZenSessionStore((state) => state.hasMaterialControl);
  const materialOpen = useZenSessionStore((state) => state.materialOpen);
  const toggleMaterial = useZenSessionStore((state) => state.toggleMaterial);
  const countdown = useZenSessionStore((state) => state.countdown);
  const countdownLabel = useZenSessionStore((state) => state.countdownLabel);
  const onToggleCountdown = useZenSessionStore((state) => state.onToggleCountdown);
  const onCountdownExpire = useZenSessionStore((state) => state.onCountdownExpire);
  const hidePauseButton = useZenSessionStore((state) => state.hidePauseButton);
  const pacingAlertLabel = useZenSessionStore((state) => state.pacingAlertLabel);
  const hasMapControl = useZenSessionStore((state) => state.hasMapControl);
  const mapLabel = useZenSessionStore((state) => state.mapLabel);
  const onOpenMap = useZenSessionStore((state) => state.onOpenMap);
  const exitGuardActive = useZenSessionStore((state) => state.exitGuardActive);
  const onRequestExit = useZenSessionStore((state) => state.onRequestExit);

  const exitPath = getZenExitPath(pathname);
  const title = countdown ? (countdownLabel ?? 'Revisão Expressa') : getZenTitle(pathname);
  const effectiveRatio = progressRatio ?? 1 / 3;
  const progressPercent = Math.min(100, Math.max(0, Math.round(effectiveRatio * 100)));
  const effectiveRunning = countdown ? countdown.status === 'running' : running;

  useEffect(() => {
    setActiveTimerRunning(effectiveRunning);
    return () => {
      setActiveTimerRunning(false);
    };
  }, [effectiveRunning, setActiveTimerRunning]);

  const isCountdownFinished = countdown !== null && countdown.status === 'finished';
  const showPauseButton = !isCountdownFinished && !hidePauseButton;

  return (
    <header className="guara-zen-bar flex items-center gap-3 border-b border-border bg-card px-3 sm:gap-4 sm:px-4">
      {exitGuardActive && onRequestExit ? (
        <button
          type="button"
          onClick={onRequestExit}
          className="guara-pressable inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm font-semibold text-foreground hover:bg-secondary sm:px-2.5"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Sair</span>
        </button>
      ) : (
        <Link
          to={exitPath}
          className="guara-pressable inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-semibold text-foreground hover:bg-secondary sm:px-2.5"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Sair</span>
        </Link>
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-xs font-semibold text-muted-foreground">{title}</span>
        <div
          role="progressbar"
          aria-label="Progresso da sessão"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          className="guara-progress-track"
        >
          <div
            className="guara-progress-fill guara-zen-progress-fill"
            style={{ transform: `scaleX(${effectiveRatio})` }}
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {comboCount !== null ? (
          <span
            data-testid="zen-combo-counter"
            aria-label={`Combo atual: ${comboCount}`}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-xs font-semibold tabular',
              comboCount > 0
                ? 'border-warning-border bg-warning-soft text-warning'
                : 'border-border bg-secondary text-muted-foreground',
            )}
          >
            <Zap className="size-3 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Combo</span>
            <span>{comboCount}</span>
          </span>
        ) : null}

        {pacingAlertLabel ? (
          <span
            data-testid="mock-pacing-alert"
            className="hidden items-center rounded-full border border-warning-border bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning sm:inline-flex"
          >
            {pacingAlertLabel}
          </span>
        ) : null}

        {hasMapControl && onOpenMap ? (
          <button
            type="button"
            data-testid="zen-map-toggle"
            aria-label={mapLabel ? `Abrir mapa de questões (${mapLabel})` : 'Abrir mapa de questões'}
            onClick={onOpenMap}
            className="guara-pressable inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-secondary px-2.5 text-xs font-semibold text-foreground cursor-pointer hover:bg-muted"
          >
            <LayoutGrid className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">{mapLabel ?? 'Mapa'}</span>
          </button>
        ) : null}

        {hasMaterialControl ? (
          <button
            type="button"
            data-testid="zen-material-toggle"
            aria-pressed={materialOpen}
            aria-label="Alternar painel de material (M)"
            onClick={toggleMaterial}
            className="guara-pressable inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-secondary px-2.5 text-xs font-semibold text-foreground cursor-pointer hover:bg-muted"
          >
            <BookOpen className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">Material</span>
          </button>
        ) : null}

        {countdown ? (
          <ZenCountdownClock countdown={countdown} onExpire={onCountdownExpire} />
        ) : (
          <ZenClock running={running} />
        )}

        {showPauseButton ? (
          <button
            type="button"
            aria-label={effectiveRunning ? 'Pausar cronômetro' : 'Retomar cronômetro'}
            onClick={() => {
              if (countdown) {
                onToggleCountdown?.();
              } else {
                setRunning((current) => !current);
              }
            }}
            className="guara-pressable inline-flex size-9 items-center justify-center rounded-md border border-border bg-secondary text-foreground cursor-pointer hover:bg-muted"
          >
            {effectiveRunning ? (
              <Pause className="size-4" aria-hidden="true" />
            ) : (
              <Play className="size-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>
    </header>
  );
}

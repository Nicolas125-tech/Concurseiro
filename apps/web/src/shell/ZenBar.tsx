import { Link } from '@tanstack/react-router';
import { ArrowLeft, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getZenExitPath, getZenTitle } from '../lib/routes-catalog';
import { formatElapsedClock } from '../lib/theme-utils';
import { useUiStore } from '../stores/ui.store';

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
      aria-label="Cronômetro da sessão"
      className="font-mono text-sm font-bold tabular text-foreground"
    >
      {formatElapsedClock(displayMs)}
    </span>
  );
}

export interface ZenBarProps {
  readonly pathname: string;
}

export function ZenBar({ pathname }: ZenBarProps) {
  const [running, setRunning] = useState(true);
  const setActiveTimerRunning = useUiStore((state) => state.setActiveTimerRunning);
  const exitPath = getZenExitPath(pathname);
  const title = getZenTitle(pathname);

  useEffect(() => {
    setActiveTimerRunning(running);
    return () => {
      setActiveTimerRunning(false);
    };
  }, [running, setActiveTimerRunning]);

  return (
    <header className="guara-zen-bar flex items-center gap-4 border-b border-border bg-card px-4">
      <Link
        to={exitPath}
        className="guara-pressable inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-semibold text-foreground hover:bg-secondary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        <span>Sair</span>
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-xs font-semibold text-muted-foreground">{title}</span>
        <div className="guara-progress-track" aria-hidden="true">
          <div className="guara-progress-fill w-1/3" />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <ZenClock running={running} />
        <button
          type="button"
          aria-label={running ? 'Pausar cronômetro' : 'Retomar cronômetro'}
          onClick={() => setRunning((current) => !current)}
          className="guara-pressable inline-flex size-9 items-center justify-center rounded-md border border-border bg-secondary text-foreground cursor-pointer hover:bg-muted"
        >
          {running ? (
            <Pause className="size-4" aria-hidden="true" />
          ) : (
            <Play className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}

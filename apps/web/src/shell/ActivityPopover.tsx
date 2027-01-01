import { useQuery } from '@tanstack/react-query';
import { Activity, AlertCircle, CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cn } from '@guara/design-system';
import { listActivities, storageAdapter } from '../lib/storage-client';
import { useUiStore } from '../stores/ui.store';

export interface ActivityPopoverProps {
  readonly collapsed?: boolean;
}

export function ActivityPopover({ collapsed = false }: ActivityPopoverProps) {
  const open = useUiStore((state) => state.activityPopoverOpen);
  const setOpen = useUiStore((state) => state.setActivityPopoverOpen);
  const accountId = useUiStore((state) => state.activeAccountId);
  const containerRef = useRef<HTMLDivElement>(null);

  const { data: activities = [] } = useQuery({
    queryKey: ['activities', accountId],
    queryFn: () => listActivities(storageAdapter, accountId),
  });

  const hasActive = activities.some(
    (item) => item.status === 'active' || item.status === 'running',
  );
  const recentCount = activities.length;

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    function onPointerDown(event: MouseEvent) {
      const target = event.target;
      if (target instanceof Node && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, setOpen]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={collapsed ? 'Atividades' : undefined}
        onClick={() => setOpen(!open)}
        className={cn(
          'guara-pressable flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm cursor-pointer hover:bg-secondary',
          hasActive ? 'bg-accent text-accent-foreground font-semibold' : 'text-muted-foreground hover:text-foreground',
          collapsed && 'justify-center px-0',
        )}
      >
        <Activity className="size-4 shrink-0" aria-hidden="true" />
        {!collapsed ? (
          <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className="truncate">Atividades</span>
            {recentCount > 0 ? (
              <span className="font-mono text-xs tabular">{recentCount}</span>
            ) : null}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Atividades recentes"
          className="guara-popover absolute bottom-full left-0 mb-2 w-72 max-w-[85vw] rounded-lg border border-border bg-popover p-4 text-popover-foreground"
        >
          <div className="flex items-center justify-between gap-2 pb-3">
            <h2 className="font-display text-sm font-bold text-foreground">Atividades</h2>
            <button
              type="button"
              aria-label="Fechar atividades"
              onClick={() => setOpen(false)}
              className="guara-pressable inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          {activities.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nenhuma tarefa recente por aqui. Leituras de PDF e registros rápidos aparecerão neste painel.
            </p>
          ) : (
            <ul className="flex max-h-60 flex-col divide-y divide-border overflow-y-auto guara-overlay-scroll">
              {activities.slice(0, 6).map((item) => {
                const isRunning = item.status === 'active' || item.status === 'running';
                const isError = item.status === 'error' || item.status === 'failed';
                const isCancelled = item.status === 'cancelled';
                const displayTitle = item.label ?? item.title;
                const progressValue =
                  typeof item.progress === 'number'
                    ? Math.min(100, Math.max(0, Math.round(item.progress)))
                    : null;

                return (
                  <li key={item.id} className="flex items-start gap-2.5 py-2.5">
                    {isRunning ? (
                      <Loader2 className="mt-0.5 size-4 shrink-0 text-accent-foreground" aria-hidden="true" />
                    ) : isError ? (
                      <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
                    ) : isCancelled ? (
                      <XCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                    )}
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {displayTitle}
                        </span>
                        {progressValue !== null ? (
                          <span className="shrink-0 font-mono text-xs text-muted-foreground tabular">
                            {progressValue}%
                          </span>
                        ) : null}
                      </div>
                      <span className="break-words text-xs text-muted-foreground">
                        {item.detail}
                      </span>
                      {isRunning && progressValue !== null ? (
                        <div
                          role="progressbar"
                          aria-label={displayTitle}
                          aria-valuenow={progressValue}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="guara-progress-track w-full"
                        >
                          <div
                            className="guara-progress-fill guara-onboarding-progress-fill"
                            style={{ transform: `scaleX(${progressValue / 100})` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

import { Flame } from 'lucide-react';
import type { FinalSprintStatus } from '@guara/core';
import { Badge, cn } from '@guara/design-system';

export interface FinalSprintBadgeProps {
  readonly status: FinalSprintStatus;
  readonly showManualToggle?: boolean;
  readonly manualEnabled?: boolean;
  readonly busy?: boolean;
  readonly onToggleManual?: (nextEnabled: boolean) => void;
  readonly toggleLabel?: string;
  readonly className?: string;
}

export function FinalSprintBadge({
  status,
  showManualToggle = false,
  manualEnabled = false,
  busy = false,
  onToggleManual,
  toggleLabel = 'Reta Final',
  className,
}: FinalSprintBadgeProps) {
  const isPast = status.daysRemaining !== null && status.daysRemaining < 0;
  const canToggleManually = showManualToggle && status.mode !== 'auto' && !isPast && Boolean(onToggleManual);

  if (!status.active && !canToggleManually) {
    return null;
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2.5', className)}>
      {status.active ? (
        <Badge
          variant="warning"
          data-testid="final-sprint-badge"
          data-final-sprint-mode={status.mode}
          className="tabular-nums"
        >
          <Flame className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{status.label}</span>
        </Badge>
      ) : null}

      {status.mode === 'manual' ? (
        <span className="text-xs font-medium text-warning">
          Reta Final ativada manualmente
        </span>
      ) : null}

      {canToggleManually ? (
        <button
          type="button"
          role="switch"
          aria-checked={manualEnabled}
          aria-label={`Ativar ${toggleLabel} manualmente`}
          disabled={busy}
          onClick={() => onToggleManual?.(!manualEnabled)}
          className={cn(
            'guara-pressable inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
            manualEnabled
              ? 'border-warning-border bg-warning-soft text-warning'
              : 'border-border bg-card text-foreground hover:bg-secondary',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'inline-flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 transition-colors',
              manualEnabled
                ? 'justify-end border-warning-border bg-warning'
                : 'justify-start border-border bg-secondary',
            )}
          >
            <span className="size-2.5 rounded-full bg-card" />
          </span>
          <span>{manualEnabled ? 'Desligar Reta Final' : 'Ativar Reta Final'}</span>
        </button>
      ) : null}
    </div>
  );
}

import {
  MILESTONE_KEYS,
  MILESTONE_LABELS,
  type MilestoneKey,
  type TopicMilestones,
} from '@guara/core';
import { cn } from '@guara/design-system';

export interface MilestoneCheckRowProps {
  readonly linkId: string;
  readonly topicName: string;
  readonly milestones: TopicMilestones;
  readonly disabled?: boolean;
  readonly layout?: 'inline' | 'grid';
  readonly onToggle: (milestone: MilestoneKey, nextValue: boolean) => void;
}

export function MilestoneCheckRow({
  linkId,
  topicName,
  milestones,
  disabled = false,
  layout = 'inline',
  onToggle,
}: MilestoneCheckRowProps) {
  return (
    <div
      role="group"
      aria-label={`Marcos de ${topicName}`}
      className={cn(
        layout === 'grid'
          ? 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5'
          : 'flex flex-wrap items-center gap-x-3 gap-y-1.5',
      )}
    >
      {MILESTONE_KEYS.map((key) => {
        const checked = milestones[key];
        const label = MILESTONE_LABELS[key];
        const inputId = `milestone-${linkId}-${key}`;
        return (
          <label
            key={key}
            htmlFor={inputId}
            className={cn(
              'guara-pressable inline-flex cursor-pointer items-center gap-2 rounded-sm text-xs font-medium select-none',
              layout === 'grid'
                ? 'min-h-11 border border-border bg-card px-3 py-2 text-sm hover:bg-secondary'
                : 'min-h-8 py-1 text-muted-foreground hover:text-foreground',
              checked && layout === 'grid' && 'border-success-border bg-success-soft text-success',
              checked && layout === 'inline' && 'font-semibold text-foreground',
              disabled && 'cursor-not-allowed opacity-60',
            )}
          >
            <input
              id={inputId}
              type="checkbox"
              checked={checked}
              disabled={disabled}
              aria-label={`${label} — ${topicName}`}
              onChange={(event) => onToggle(key, event.target.checked)}
              className="guara-checkbox size-4 shrink-0 cursor-pointer accent-primary"
            />
            <span>{label}</span>
          </label>
        );
      })}
    </div>
  );
}

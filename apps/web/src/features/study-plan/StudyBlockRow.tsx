import { CalendarArrowUp, Check, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import {
  STUDY_BLOCK_WEIGHT_LABELS,
  formatShortCivilDatePtBr,
  type StudyBlock,
  type StudyBlockSource,
} from '@guara/core';
import { Badge, Button, cn } from '@guara/design-system';

export interface StudyBlockRowProps {
  readonly block: StudyBlock;
  readonly subjectName: string;
  readonly busy?: boolean;
  readonly onToggleComplete: (block: StudyBlock) => void;
  readonly onPostpone: (block: StudyBlock) => void;
  readonly onEdit: (block: StudyBlock) => void;
  readonly onRequestDelete: (block: StudyBlock) => void;
}

const WEIGHT_BADGE_VARIANT: Readonly<Record<StudyBlock['weight'], 'warning' | 'secondary' | 'outline'>> = {
  high: 'warning',
  medium: 'secondary',
  low: 'outline',
};

const SOURCE_LABELS: Readonly<Record<StudyBlockSource, string>> = {
  generated_auto: 'Automático',
  generated_ai: 'Reordenado com IA',
  imported: 'Importado',
  manual: 'Manual',
};

export function StudyBlockRow({
  block,
  subjectName,
  busy = false,
  onToggleComplete,
  onPostpone,
  onEdit,
  onRequestDelete,
}: StudyBlockRowProps) {
  const isCompleted = block.status === 'completed';
  const isArchivedPostponed = block.status === 'postponed';

  return (
    <li
      data-testid={`study-block-row-${block.id}`}
      data-block-status={block.status}
      className={cn(
        'flex min-w-0 flex-col gap-3 border-b border-border py-3.5 transition-opacity sm:flex-row sm:flex-wrap sm:items-start sm:justify-between',
        isCompleted && 'opacity-75',
      )}
    >
      <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-auto sm:flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid={`study-block-title-${block.id}`}
            className={cn(
              'min-w-0 break-words text-sm font-semibold text-foreground',
              isCompleted && 'line-through text-muted-foreground',
            )}
          >
            {block.title}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={WEIGHT_BADGE_VARIANT[block.weight]}>
            Peso {STUDY_BLOCK_WEIGHT_LABELS[block.weight]}
          </Badge>
          <span
            data-testid={`study-block-minutes-${block.id}`}
            className="font-mono font-semibold text-foreground tabular"
          >
            {block.plannedMinutes} min
          </span>
          {subjectName && !block.title.toLowerCase().startsWith(subjectName.toLowerCase()) ? (
            <span className="truncate">{subjectName}</span>
          ) : null}
          <span>{SOURCE_LABELS[block.source]}</span>
          {block.postponedFromDate ? (
            <Badge
              variant="outline"
              data-testid={`study-block-postponed-badge-${block.id}`}
            >
              Adiado de {formatShortCivilDatePtBr(block.postponedFromDate)}
            </Badge>
          ) : null}
          {isCompleted ? <Badge variant="success">Concluído</Badge> : null}
          {isArchivedPostponed ? <Badge variant="outline">Adiado</Badge> : null}
        </div>

        {block.notes ? (
          <p className="prose-measure text-xs text-muted-foreground break-words">
            {block.notes}
          </p>
        ) : null}
      </div>

      <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:shrink-0">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-pressed={isCompleted}
          aria-label={
            isCompleted ? `Reabrir ${block.title}` : `Concluir ${block.title}`
          }
          onClick={() => onToggleComplete(block)}
        >
          {isCompleted ? (
            <RotateCcw data-icon="inline-start" aria-hidden="true" />
          ) : (
            <Check data-icon="inline-start" aria-hidden="true" />
          )}
          {isCompleted ? 'Reabrir' : 'Concluir'}
        </Button>

        {!isCompleted ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            title="Mover para próximo dia de estudo"
            aria-label={`Adiar ${block.title} para o próximo dia de estudo`}
            onClick={() => onPostpone(block)}
          >
            <CalendarArrowUp data-icon="inline-start" aria-hidden="true" />
            Adiar
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={`Editar ${block.title}`}
          onClick={() => onEdit(block)}
        >
          <Pencil aria-hidden="true" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-label={`Excluir ${block.title}`}
          onClick={() => onRequestDelete(block)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </li>
  );
}

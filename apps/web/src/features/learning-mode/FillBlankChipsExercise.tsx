import { normalizeExerciseAnswer } from '@guara/core';
import { X } from 'lucide-react';
import { Button, cn } from '@guara/design-system';

export interface FillBlankChipsExerciseProps {
  readonly prompt: string;
  readonly chips: readonly string[];
  readonly selectedChips: readonly string[];
  readonly allowMultiple?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (nextSelected: readonly string[]) => void;
}

function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function FillBlankChipsExercise({
  prompt,
  chips,
  selectedChips,
  allowMultiple = false,
  disabled = false,
  onChange,
}: FillBlankChipsExerciseProps) {
  const segments = prompt.split(/_{3,}/);
  const hasBlankPlaceholder = segments.length > 1;
  const normalizedSelected = selectedChips.map((item) => normalizeExerciseAnswer(item));

  function handlePoolChipClick(chip: string) {
    if (disabled) {
      return;
    }
    const targetNorm = normalizeExerciseAnswer(chip);
    const existingIndex = normalizedSelected.indexOf(targetNorm);

    if (existingIndex >= 0) {
      const next = selectedChips.filter((_, idx) => idx !== existingIndex);
      onChange(next);
      return;
    }

    if (allowMultiple) {
      onChange([...selectedChips, chip]);
      return;
    }

    onChange([chip]);
  }

  function handleRemoveSelectedAt(index: number) {
    if (disabled) {
      return;
    }
    onChange(selectedChips.filter((_, idx) => idx !== index));
  }

  function renderSelectedSlot() {
    if (selectedChips.length === 0) {
      return (
        <span
          data-testid="fill-blank-slot"
          data-filled="false"
          className="guara-blank-slot mx-1 inline-flex min-h-8 items-center justify-center px-2.5 text-sm font-medium text-muted-foreground"
        >
          lacuna
        </span>
      );
    }

    return (
      <span
        data-testid="fill-blank-slot"
        data-filled="true"
        className="guara-blank-slot mx-1 inline-flex flex-wrap items-center gap-1.5 px-1 pb-0.5 align-middle"
      >
        {selectedChips.map((chip, idx) => {
          const displayLabel = collapseSpaces(chip);
          return (
            <button
              key={`${displayLabel}-${idx}`}
              type="button"
              disabled={disabled}
              data-testid={`selected-chip-${idx}`}
              aria-label={`Remover chip ${displayLabel}`}
              onClick={() => handleRemoveSelectedAt(idx)}
              className="guara-pressable guara-chip-btn inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1 px-3 py-1 text-sm font-semibold break-words disabled:cursor-not-allowed disabled:opacity-50"
              aria-pressed="true"
            >
              <span className="min-w-0 break-words">{displayLabel}</span>
              <X className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
          );
        })}
      </span>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex min-w-0 flex-col gap-2">
        <p className="prose-measure break-words font-display text-xl font-semibold leading-relaxed text-foreground">
          {hasBlankPlaceholder ? (
            segments.map((segment, index) => (
              <span key={index}>
                {segment}
                {index === 0 ? renderSelectedSlot() : index < segments.length - 1 ? ' ___ ' : null}
              </span>
            ))
          ) : (
            <>
              <span>{prompt}</span>
              <span className="mt-3 block">{renderSelectedSlot()}</span>
            </>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {allowMultiple
            ? 'Clique ou use Enter e Espaço nos chips para combinar ou remover.'
            : 'Clique ou use Enter e Espaço para inserir, trocar ou remover o chip da lacuna.'}
        </p>
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Chips disponíveis
        </span>
        <div
          role="group"
          aria-label="Opções de chips para completar a lacuna"
          className="flex min-w-0 flex-wrap gap-2"
        >
          {chips.map((chip, idx) => {
            const displayLabel = collapseSpaces(chip);
            const norm = normalizeExerciseAnswer(chip);
            const isSelected = normalizedSelected.includes(norm);
            return (
              <button
                key={`${norm}-${idx}`}
                type="button"
                disabled={disabled}
                aria-pressed={isSelected}
                data-testid={`available-chip-${idx}`}
                onClick={() => handlePoolChipClick(chip)}
                className={cn(
                  'guara-pressable guara-chip-btn inline-flex min-h-10 max-w-full cursor-pointer items-center justify-center px-4 py-2 text-sm font-semibold break-words disabled:cursor-not-allowed disabled:opacity-50',
                )}
              >
                <span className="min-w-0 break-words">{displayLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {selectedChips.length > 0 && !disabled ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange([])}
          >
            Limpar seleção
          </Button>
        </div>
      ) : null}
    </div>
  );
}

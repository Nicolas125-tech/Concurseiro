import { RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import { SM2_RATING_LABELS, type Sm2Rating } from '@guara/core';
import { Button, cn } from '@guara/design-system';

export interface FlashcardFlipCardProps {
  readonly front: string;
  readonly back: string;
  readonly deckTitle?: string | undefined;
  readonly metaLabel?: string | undefined;
  readonly flipped: boolean;
  readonly onToggleFlip: () => void;
  readonly onRate?: ((rating: Sm2Rating) => void) | undefined;
  readonly busy?: boolean | undefined;
  readonly enableKeyboardShortcuts?: boolean | undefined;
  readonly showShortcutsHint?: boolean | undefined;
}

const RATING_ORDER: readonly {
  readonly rating: Sm2Rating;
  readonly keyHint: string;
  readonly variant: 'outline' | 'default';
}[] = [
  { rating: 'again', keyHint: '1', variant: 'outline' },
  { rating: 'hard', keyHint: '2', variant: 'outline' },
  { rating: 'good', keyHint: '3', variant: 'default' },
  { rating: 'easy', keyHint: '4', variant: 'outline' },
];

const KEY_TO_RATING: Readonly<Record<string, Sm2Rating>> = {
  '1': 'again',
  '2': 'hard',
  '3': 'good',
  '4': 'easy',
};

function isTypingContext(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  return tag === 'button' || tag === 'a';
}

export function FlashcardFlipCard({
  front,
  back,
  deckTitle,
  metaLabel,
  flipped,
  onToggleFlip,
  onRate,
  busy = false,
  enableKeyboardShortcuts = true,
  showShortcutsHint = true,
}: FlashcardFlipCardProps) {
  useEffect(() => {
    if (!enableKeyboardShortcuts) {
      return undefined;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (document.querySelector('[role="dialog"]') !== null) {
        return;
      }
      if (isTypingContext(event.target) || isTypingContext(document.activeElement)) {
        return;
      }

      if (event.code === 'Space' || event.key === ' ') {
        if (isInteractiveControl(event.target) || isInteractiveControl(document.activeElement)) {
          return;
        }
        event.preventDefault();
        onToggleFlip();
        return;
      }

      const rating = KEY_TO_RATING[event.key];
      if (rating && flipped && onRate && !busy) {
        event.preventDefault();
        onRate(rating);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enableKeyboardShortcuts, flipped, onToggleFlip, onRate, busy]);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {deckTitle || metaLabel ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          {deckTitle ? <span className="font-semibold">{deckTitle}</span> : <span />}
          {metaLabel ? <span className="font-mono tabular">{metaLabel}</span> : null}
        </div>
      ) : null}

      <div className="guara-flip-scene w-full min-w-0">
        <div
          data-testid="flashcard-flip-card"
          data-flipped={flipped ? 'true' : 'false'}
          className="guara-flip-card w-full min-w-0"
        >
          <section
            data-testid="flashcard-front-face"
            aria-hidden={flipped}
            className={cn(
              'guara-flip-face guara-flip-face-front flex min-h-48 w-full min-w-0 flex-col justify-center gap-3 rounded-xl border border-border bg-card p-6',
            )}
          >
            <span className="text-xs font-semibold text-muted-foreground">Frente</span>
            <p className="prose-measure whitespace-pre-wrap break-words font-display text-2xl font-bold leading-snug text-foreground">
              {front}
            </p>
          </section>

          <section
            data-testid="flashcard-back-face"
            aria-hidden={!flipped}
            className={cn(
              'guara-flip-face guara-flip-face-back flex min-h-48 w-full min-w-0 flex-col justify-center gap-3 rounded-xl border border-border bg-secondary p-6',
            )}
          >
            <span className="text-xs font-semibold text-muted-foreground">Verso</span>
            <p className="prose-measure whitespace-pre-wrap break-words text-base leading-relaxed text-foreground">
              {back}
            </p>
          </section>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant={flipped ? 'secondary' : 'default'}
          size="md"
          aria-pressed={flipped}
          onClick={onToggleFlip}
          className="gap-1.5"
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          {flipped ? 'Mostrar frente' : 'Mostrar verso'}
        </Button>

        {flipped && onRate ? (
          <div
            role="group"
            aria-label="Avaliar lembrança do cartão"
            className="flex flex-wrap items-center gap-2"
          >
            {RATING_ORDER.map((item) => (
              <Button
                key={item.rating}
                type="button"
                variant={item.variant}
                size="md"
                disabled={busy}
                onClick={() => onRate(item.rating)}
                className="gap-1.5"
              >
                <span className="font-mono text-xs opacity-80">{item.keyHint}</span>
                <span>{SM2_RATING_LABELS[item.rating]}</span>
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {showShortcutsHint ? (
        <p className="text-xs text-muted-foreground">
          Atalhos: Espaço para virar · 1–4 para avaliar após virar (ignorados em campos de texto).
        </p>
      ) : null}
    </div>
  );
}

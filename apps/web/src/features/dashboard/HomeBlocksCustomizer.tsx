import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  HOME_BLOCK_LABELS,
  type HomeBlockKey,
  type HomeLayoutPrefs,
} from '@guara/core';
import { Button, cn } from '@guara/design-system';

export interface HomeBlocksCustomizerProps {
  readonly id?: string;
  readonly prefs: HomeLayoutPrefs;
  readonly busy?: boolean;
  readonly liveMessage: string;
  readonly onToggleBlock: (key: HomeBlockKey) => void;
  readonly onMoveBlock: (key: HomeBlockKey, direction: 'up' | 'down') => void;
  readonly onReset: () => void;
}

export function HomeBlocksCustomizer({
  id = 'home-blocks-customizer',
  prefs,
  busy = false,
  liveMessage,
  onToggleBlock,
  onMoveBlock,
  onReset,
}: HomeBlocksCustomizerProps) {
  const pendingFocusRef = useRef<{
    readonly key: HomeBlockKey;
    readonly direction: 'up' | 'down';
  } | null>(null);
  const upButtonRefs = useRef<Partial<Record<HomeBlockKey, HTMLElement | null>>>({});
  const downButtonRefs = useRef<Partial<Record<HomeBlockKey, HTMLElement | null>>>({});

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) {
      return;
    }
    pendingFocusRef.current = null;
    const index = prefs.blocks.findIndex((block) => block.key === target.key);
    if (index === -1) {
      return;
    }
    const desired =
      target.direction === 'up'
        ? upButtonRefs.current[target.key]
        : downButtonRefs.current[target.key];
    const fallback =
      target.direction === 'up'
        ? downButtonRefs.current[target.key]
        : upButtonRefs.current[target.key];
    const isEnabled = (el: HTMLElement | null | undefined): el is HTMLElement =>
      Boolean(
        el &&
          !(el instanceof HTMLButtonElement && el.disabled) &&
          el.getAttribute('aria-disabled') !== 'true',
      );
    if (isEnabled(desired)) {
      desired.focus();
      return;
    }
    if (isEnabled(fallback)) {
      fallback.focus();
    }
  }, [prefs]);

  function handleMove(key: HomeBlockKey, direction: 'up' | 'down') {
    pendingFocusRef.current = { key, direction };
    onMoveBlock(key, direction);
  }

  return (
    <div
      id={id}
      data-testid="home-blocks-customizer"
      className="flex min-w-0 flex-col gap-3 border-y border-border py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-semibold text-foreground">
            Blocos exibidos em Hoje
          </h3>
          <p className="text-xs text-muted-foreground">
            Ative, oculte ou ajuste a ordem dos blocos abaixo da trilha do dia.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={onReset}
        >
          <RotateCcw data-icon="inline-start" aria-hidden="true" />
          Restaurar padrão
        </Button>
      </div>

      <p
        data-testid="home-blocks-live-status"
        role="status"
        aria-live="polite"
        className={cn(
          'text-xs text-muted-foreground',
          liveMessage.length === 0 && 'sr-only',
        )}
      >
        {liveMessage}
      </p>

      <ul
        aria-label="Configuração dos blocos de resumo"
        className="flex min-w-0 flex-col divide-y divide-border"
      >
        {prefs.blocks.map((block, index) => {
          const label = HOME_BLOCK_LABELS[block.key];
          const isFirst = index === 0;
          const isLast = index === prefs.blocks.length - 1;
          return (
            <li
              key={block.key}
              data-testid={`customizer-row-${block.key}`}
              className="flex min-w-0 flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={block.visible}
                  aria-label={`Exibir ${label}`}
                  disabled={busy}
                  onClick={() => onToggleBlock(block.key)}
                  className={cn(
                    'guara-pressable inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    block.visible
                      ? 'justify-end border-primary bg-primary'
                      : 'justify-start border-border bg-secondary',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-4 rounded-full',
                      block.visible ? 'bg-primary-foreground' : 'bg-muted-foreground',
                    )}
                  />
                </button>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium text-foreground">
                    {label}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Posição {index + 1} de {prefs.blocks.length} ·{' '}
                    {block.visible ? 'Visível' : 'Oculto'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  ref={(el) => {
                    upButtonRefs.current[block.key] = el;
                  }}
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || isFirst}
                  aria-label={`Subir ${label}`}
                  onClick={() => handleMove(block.key, 'up')}
                >
                  <ArrowUp data-icon="inline-start" aria-hidden="true" />
                  Subir
                </Button>
                <Button
                  ref={(el) => {
                    downButtonRefs.current[block.key] = el;
                  }}
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || isLast}
                  aria-label={`Descer ${label}`}
                  onClick={() => handleMove(block.key, 'down')}
                >
                  <ArrowDown data-icon="inline-start" aria-hidden="true" />
                  Descer
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

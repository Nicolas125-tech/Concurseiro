import { Timer } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { formatFocusClock, getElapsedMs } from '@guara/core';
import { cn } from '@guara/design-system';
import { useFocusTimerStore } from './focus-timer.store';

const LazyFocusPopover = lazy(() => import('./FocusPopover'));

export interface FocusFooterChipProps {
  readonly collapsed?: boolean;
  readonly placement?: 'sidebar' | 'mobile';
}

function useIsDesktopViewport(): boolean {
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof globalThis.matchMedia !== 'function') {
      return true;
    }
    return globalThis.matchMedia('(min-width: 48em)').matches;
  });

  useEffect(() => {
    if (typeof globalThis.matchMedia !== 'function') {
      return undefined;
    }
    const mq = globalThis.matchMedia('(min-width: 48em)');
    const handleChange = () => setIsDesktop(mq.matches);
    handleChange();
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  return isDesktop;
}

export function FocusFooterChip({
  collapsed = false,
  placement = 'sidebar',
}: FocusFooterChipProps) {
  const timer = useFocusTimerStore((state) => state.timer);
  const open = useFocusTimerStore((state) => state.popoverOpen);
  const setOpen = useFocusTimerStore((state) => state.setPopoverOpen);
  const containerRef = useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isDesktop = useIsDesktopViewport();

  const isActive = timer.status === 'running' || timer.status === 'paused';
  const ownsPopover = placement === 'sidebar' ? isDesktop : !isDesktop;

  useEffect(() => {
    if (timer.status !== 'running') {
      return undefined;
    }
    const tick = () => setNowMs(Date.now());
    const initial = globalThis.setTimeout(tick, 0);
    const interval = globalThis.setInterval(tick, 500);
    return () => {
      globalThis.clearTimeout(initial);
      globalThis.clearInterval(interval);
    };
  }, [timer.status]);

  useEffect(() => {
    if (!open || !ownsPopover) {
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
  }, [open, ownsPopover, setOpen]);

  const elapsedLabel = isActive ? formatFocusClock(getElapsedMs(timer, nowMs)) : null;

  return (
    <div ref={containerRef} className={cn('relative', placement === 'sidebar' && 'w-full')}>
      <button
        type="button"
        data-testid={placement === 'mobile' ? 'focus-mobile-chip' : 'focus-footer-chip'}
        data-focus-status={timer.status}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          collapsed || placement === 'mobile'
            ? isActive && elapsedLabel
              ? `Foco ativo (${elapsedLabel})`
              : 'Abrir foco'
            : undefined
        }
        onClick={() => setOpen(!open)}
        className={cn(
          'guara-pressable flex cursor-pointer items-center gap-2.5 rounded-md text-sm',
          placement === 'mobile' ? 'size-9 justify-center' : 'min-h-9 w-full px-2.5',
          isActive
            ? 'guara-focus-chip-active font-semibold'
            : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
          collapsed && placement === 'sidebar' && 'justify-center px-0',
        )}
      >
        <Timer className="size-4 shrink-0" aria-hidden="true" />
        {!collapsed && placement === 'sidebar' ? (
          <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className="truncate">
              {isActive
                ? timer.status === 'paused'
                  ? 'Foco pausado'
                  : 'Foco ativo'
                : 'Foco'}
            </span>
            {elapsedLabel ? (
              <span
                data-testid="focus-footer-elapsed"
                aria-live="off"
                className="shrink-0 font-mono text-xs tabular"
              >
                {elapsedLabel}
              </span>
            ) : null}
          </span>
        ) : null}
      </button>

      {ownsPopover && open ? (
        <Suspense fallback={null}>
          <LazyFocusPopover
            open={open}
            placement={placement}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

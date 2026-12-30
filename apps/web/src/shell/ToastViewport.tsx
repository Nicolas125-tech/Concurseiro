import { X } from 'lucide-react';
import { cn } from '@guara/design-system';
import { useUiStore } from '../stores/ui.store';

export function ToastViewport() {
  const toasts = useUiStore((state) => state.activeToastQueue);
  const dismissToast = useUiStore((state) => state.dismissToast);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      aria-relevant="additions"
      className="fixed bottom-4 right-4 flex max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={cn(
            'guara-popover flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm',
            toast.tone === 'success' && 'border-success-border bg-success-soft text-success',
            toast.tone === 'danger' &&
              'border-destructive-border bg-destructive-soft text-destructive',
            toast.tone === 'default' && 'border-border bg-card text-foreground',
          )}
        >
          <span className="min-w-0 break-words font-medium">{toast.text}</span>
          <button
            type="button"
            aria-label="Fechar aviso"
            onClick={() => dismissToast(toast.id)}
            className="guara-pressable inline-flex size-7 shrink-0 items-center justify-center rounded-sm cursor-pointer hover:bg-secondary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

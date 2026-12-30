import { Link } from '@tanstack/react-router';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '@guara/design-system';
import { useUiStore } from '../stores/ui.store';

export interface SyncErrorBannerProps {
  readonly onRetry?: () => void;
}

export function SyncErrorBanner({ onRetry }: SyncErrorBannerProps) {
  const syncError = useUiStore((state) => state.syncError);
  const setSyncError = useUiStore((state) => state.setSyncError);

  if (!syncError) {
    return null;
  }

  function handleRetry() {
    if (onRetry) {
      onRetry();
      return;
    }
    setSyncError(null);
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-warning-border bg-warning-soft px-4 py-2.5 text-sm text-warning"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words font-medium">{syncError}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={handleRetry}>
          <RefreshCw data-icon="inline-start" className="size-3.5" aria-hidden="true" />
          Tentar agora
        </Button>
        <Link
          to="/config/dados"
          className="inline-flex min-h-9 items-center rounded-md px-3 text-xs font-semibold text-foreground underline underline-offset-4 hover:bg-secondary"
        >
          Abrir Configurações
        </Link>
      </div>
    </div>
  );
}

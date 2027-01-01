import { Link } from '@tanstack/react-router';
import { RefreshCw, Sparkles } from 'lucide-react';
import type { ExplainMoreUseCaseResult } from '@guara/core';
import { Button, buttonVariants, cn } from '@guara/design-system';

export interface ExplainMorePanelProps {
  readonly loading: boolean;
  readonly result: ExplainMoreUseCaseResult | null;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

export function ExplainMorePanel({
  loading,
  result,
  onRetry,
  onClose,
}: ExplainMorePanelProps) {
  if (!loading && !result) {
    return null;
  }

  return (
    <section
      data-testid="explain-more-panel"
      aria-label="Explicação complementar"
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          <span>Explicação complementar</span>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Ocultar
        </Button>
      </div>

      {loading ? (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          Preparando explicação…
        </p>
      ) : result?.ok ? (
        <div className="flex flex-col gap-2">
          <p className="prose-measure whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
            {result.explanation}
          </p>
          <p className="text-xs text-muted-foreground">
            Modelo: {result.model}
            {result.usedFallback ? ' · provedor alternativo utilizado' : ''}
          </p>
        </div>
      ) : result ? (
        <div className="flex flex-col gap-3">
          <p role="status" className="prose-measure text-sm text-muted-foreground">
            {result.message}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={result.configRoute}
              className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
            >
              Configurar IA
            </Link>
            <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Tentar novamente
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

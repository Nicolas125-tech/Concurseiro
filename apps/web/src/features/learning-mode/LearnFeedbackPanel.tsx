import { BookMarked, CheckCircle2, RotateCcw, Zap } from 'lucide-react';
import { Button, GuaraMascot, cn } from '@guara/design-system';

export interface LearnFeedbackPanelProps {
  readonly isCorrect: boolean;
  readonly explanation: string;
  readonly comboCount: number;
  readonly sentToErrorNotebook: boolean;
  readonly sendingToErrorNotebook: boolean;
  readonly errorNotebookMessage: string | null;
  readonly errorNotebookError?: string | null;
  readonly isFinalExercise: boolean;
  readonly onSendToErrorNotebook: () => void;
  readonly onAdvance: () => void;
}

export function LearnFeedbackPanel({
  isCorrect,
  explanation,
  comboCount,
  sentToErrorNotebook,
  sendingToErrorNotebook,
  errorNotebookMessage,
  errorNotebookError = null,
  isFinalExercise,
  onSendToErrorNotebook,
  onAdvance,
}: LearnFeedbackPanelProps) {
  return (
    <section
      data-testid="learn-feedback-panel"
      aria-live="polite"
      className={cn(
        'guara-learn-feedback flex min-w-0 flex-col gap-4 border-t-2 pt-5',
        isCorrect ? 'border-success' : 'border-destructive',
      )}
    >
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden="true"
            className={cn(
              'mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full',
              isCorrect
                ? 'bg-success-soft text-success'
                : 'bg-destructive-soft text-destructive',
            )}
          >
            {isCorrect ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <RotateCcw className="size-4" />
            )}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2
                className={cn(
                  'font-display text-lg font-bold tracking-tight',
                  isCorrect ? 'text-success' : 'text-destructive',
                )}
              >
                {isCorrect ? 'Resposta correta' : 'Vamos revisar este item'}
              </h2>
              <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold tabular text-muted-foreground">
                <Zap className="size-3.5 text-warning" aria-hidden="true" />
                Combo: {comboCount}
              </span>
            </div>
            <p className="prose-measure break-words text-sm leading-relaxed text-foreground">
              {explanation}
            </p>
            {!isCorrect ? (
              <p className="text-xs text-muted-foreground">
                Sem penalidade: este exercício voltará ao final da lição para re-prática.
              </p>
            ) : null}
          </div>
        </div>

        <GuaraMascot
          state={isCorrect ? 'celebration' : 'focus'}
          size="sm"
          alt={
            isCorrect
              ? 'Lobo-guará celebrando seu acerto neste exercício.'
              : 'Lobo-guará atento para revisar este exercício na re-prática.'
          }
          className="hidden sm:block"
        />
      </div>

      {errorNotebookError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorNotebookError}
        </p>
      ) : null}

      {errorNotebookMessage ? (
        <p role="status" className="text-xs font-medium text-muted-foreground">
          {errorNotebookMessage}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <Button
          type="button"
          variant="secondary"
          size="md"
          disabled={sentToErrorNotebook || sendingToErrorNotebook}
          onClick={onSendToErrorNotebook}
        >
          <BookMarked data-icon="inline-start" className="size-4" aria-hidden="true" />
          {sentToErrorNotebook
            ? 'Salvo no Caderno de Erros'
            : sendingToErrorNotebook
              ? 'Salvando…'
              : 'Enviar ao Caderno de Erros'}
        </Button>

        <Button
          type="button"
          variant="default"
          size="md"
          onClick={onAdvance}
        >
          {isFinalExercise ? 'Concluir lição' : 'Próximo exercício'}
        </Button>
      </div>
    </section>
  );
}

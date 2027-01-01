import { Check } from 'lucide-react';
import type { DailyTrailState, DailyTrailStep } from '@guara/core';
import { Button, GuaraMascot, cn } from '@guara/design-system';

export interface DailyTrailSectionProps {
  readonly state: DailyTrailState;
  readonly busy?: boolean;
  readonly reviewsReadFailed?: boolean;
  readonly reviewsError?: string;
  readonly onContinueCurrent: (step: DailyTrailStep) => void;
  readonly onCompleteCurrentStep: (step: DailyTrailStep) => void;
  readonly onSelectStep: (step: DailyTrailStep) => void;
  readonly onOpenClosing: () => void;
}

function getHeroHeadline(state: DailyTrailState): string {
  if (state.completedAt) {
    return 'Dia completo. Hora de descansar';
  }
  const current = state.steps.find((step) => step.key === state.currentStepKey);
  if (!current) {
    return 'Siga sua trilha de hoje';
  }
  switch (current.key) {
    case 'reviews':
      return current.pendingCount > 0
        ? `${current.pendingCount} ${current.pendingCount === 1 ? 'item vencido' : 'itens vencidos'} para começar`
        : 'Revisões prontas para começar';
    case 'micro_lesson':
      return 'Próxima etapa: Micro-lição';
    case 'real_questions':
      return 'Próxima etapa: Questões reais';
    case 'close_day':
      return 'Tudo pronto para fechar o dia';
  }
}

export function DailyTrailSection({
  state,
  busy = false,
  reviewsReadFailed = false,
  reviewsError,
  onContinueCurrent,
  onCompleteCurrentStep,
  onSelectStep,
  onOpenClosing,
}: DailyTrailSectionProps) {
  const currentStep =
    state.steps.find((step) => step.key === state.currentStepKey) ?? state.steps[0]!;
  const isClosingReady = Boolean(state.completedAt) || state.currentStepKey === 'close_day';

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <section
        aria-label="Trilha guiada do dia"
        data-testid="daily-trail-section"
        className="guara-hero-surface bg-ink text-ink-foreground"
      >
        <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-2xl font-bold tracking-tight text-ink-foreground">
                {getHeroHeadline(state)}
              </h2>
              <p className="prose-measure text-sm text-ink-muted">
                Siga as 4 etapas no seu ritmo, sem distrações.
              </p>
            </div>

            <ol
              aria-label="Etapas da trilha do dia"
              className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
            >
              {state.steps.map((step) => {
                const isDone = step.status === 'completed';
                const isCurrent = step.status === 'current';
                const stepCaption =
                  step.autoCompletedReason === 'no_due_reviews'
                    ? 'Sem pendências'
                    : step.key === 'reviews' && step.pendingCount > 0
                      ? `${step.pendingCount} ${step.pendingCount === 1 ? 'vencido' : 'vencidos'}`
                      : step.key === 'real_questions' && step.pendingCount > 0
                        ? `${step.pendingCount} ${step.pendingCount === 1 ? 'bloco hoje' : 'blocos hoje'}`
                        : isDone
                          ? 'Concluída'
                          : isCurrent
                            ? 'Etapa atual'
                            : 'Pendente';

                return (
                  <li
                    key={step.key}
                    data-testid={`trail-step-${step.key}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    className="min-w-0"
                  >
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        step.key === 'close_day' ? onOpenClosing() : onSelectStep(step)
                      }
                      className={cn(
                        'guara-pressable flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-opacity',
                        isCurrent
                          ? 'border-primary bg-ink text-ink-foreground'
                          : isDone
                            ? 'border-success-border bg-ink text-ink-foreground'
                            : 'border-ink-muted bg-ink text-ink-muted hover:text-ink-foreground',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'inline-flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold tabular-nums',
                          isCurrent
                            ? 'bg-primary text-primary-foreground'
                            : isDone
                              ? 'border border-success-border bg-success-soft text-success'
                              : 'border border-ink-muted bg-ink text-ink-muted',
                        )}
                      >
                        {isDone ? <Check className="size-3.5" /> : step.order}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-semibold text-ink-foreground">
                          {step.order}. {step.label}
                        </span>
                        <span className="truncate text-xs text-ink-muted tabular-nums">
                          {stepCaption}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                type="button"
                variant="default"
                size="md"
                disabled={busy}
                onClick={() =>
                  isClosingReady ? onOpenClosing() : onContinueCurrent(currentStep)
                }
              >
                Continuar agora
              </Button>

              {!isClosingReady ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onCompleteCurrentStep(currentStep)}
                  className="guara-pressable inline-flex min-h-10 cursor-pointer items-center justify-center rounded-md border border-ink-muted bg-ink px-4 text-sm font-semibold text-ink-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Concluir etapa
                </button>
              ) : null}
            </div>
          </div>

          <GuaraMascot
            state="welcome"
            alt="Lobo-guará pronto para conduzir a trilha de estudos de hoje."
            size="lg"
            className="hidden sm:block"
          />
        </div>
      </section>

      {reviewsReadFailed && reviewsError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {reviewsError}
        </p>
      ) : null}
    </div>
  );
}

import { Link } from '@tanstack/react-router';
import {
  computeAttemptAccuracy,
  type QuestionSessionFinishReason,
} from '@guara/core';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import { formatElapsedClock } from '../../lib/theme-utils';

export interface ExpressReviewBannerProps {
  readonly answers: readonly { readonly isCorrect: boolean | null }[];
  readonly elapsedMs: number;
  readonly finishReason?: QuestionSessionFinishReason;
}

export function ExpressReviewBanner({
  answers,
  elapsedMs,
  finishReason = 'time_up',
}: ExpressReviewBannerProps) {
  const summary = computeAttemptAccuracy(answers);
  const heading =
    finishReason === 'time_up'
      ? 'Tempo encerrado'
      : 'Revisão Expressa concluída';
  const safeElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;

  return (
    <section
      data-testid="express-review-banner"
      aria-label="Resumo da Revisão Expressa"
      className="guara-page-narrow flex min-w-0 flex-col items-center gap-6 py-12 text-center"
    >
      <GuaraMascot
        state="celebration"
        alt="Lobo-guará celebrando a conclusão da revisão expressa."
        size="md"
      />
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
          {heading}
        </h1>
        <p className="prose-measure text-sm text-muted-foreground">
          Suas tentativas já respondidas foram salvas neste dispositivo.
        </p>
      </div>

      <dl className="grid w-full grid-cols-2 gap-4 border-y border-border py-6 sm:grid-cols-4">
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">Respondidas</dt>
          <dd className="font-mono text-2xl font-bold tabular text-foreground">
            {summary.total}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">Acertos</dt>
          <dd className="font-mono text-2xl font-bold tabular text-success">
            {summary.correct}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">Aproveitamento</dt>
          <dd className="font-mono text-2xl font-bold tabular text-foreground">
            {summary.accuracyPercent}%
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">Tempo real</dt>
          <dd className="font-mono text-2xl font-bold tabular text-foreground">
            {formatElapsedClock(safeElapsedMs)}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/estudar"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Voltar para Estudar
        </Link>
        <Link
          to="/hoje"
          className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
        >
          Voltar para Hoje
        </Link>
      </div>
    </section>
  );
}

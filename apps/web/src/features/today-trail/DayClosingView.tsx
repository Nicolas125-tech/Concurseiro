import type { DayClosingSummary } from '@guara/core';
import type { ClockPort, StoragePort } from '@guara/core/ports';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GuaraMascot,
} from '@guara/design-system';
import { GamificationSummaryStrip } from '../gamification/GamificationSummaryStrip';

export interface DayClosingViewProps {
  readonly open: boolean;
  readonly loading?: boolean;
  readonly summary: DayClosingSummary | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly accountId?: string;
}

function safeInt(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : 0;
}

export function DayClosingView({
  open,
  loading = false,
  summary,
  onOpenChange,
  storage,
  clock,
  accountId,
}: DayClosingViewProps) {
  const totalMinutes = safeInt(summary?.totalMinutes);
  const totalQuestions = safeInt(summary?.totalQuestions);
  const correctQuestions = Math.min(totalQuestions, safeInt(summary?.correctQuestions));
  const accuracyPercent =
    totalQuestions === 0 ? 0 : Math.min(100, safeInt(summary?.accuracyPercent));
  const earnedXp = safeInt(summary?.earnedXp);
  const streakDays = safeInt(summary?.streakDays);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,30rem)]">
        <DialogHeader className="items-center text-center">
          <GuaraMascot
            state="celebration"
            alt="Lobo-guará comemorando o fechamento do dia de estudo."
            size="md"
          />
          <DialogTitle className="font-display text-2xl font-bold tracking-tight">
            Fechamento do dia
          </DialogTitle>
          <DialogDescription>
            Resumo calmo do seu estudo registrado hoje.
          </DialogDescription>
        </DialogHeader>

        {loading || !summary ? (
          <p role="status" className="py-4 text-center text-sm text-muted-foreground">
            Calculando resumo do dia…
          </p>
        ) : (
          <dl
            data-testid="day-closing-metrics"
            className="grid grid-cols-2 border-y border-border"
          >
            <div className="flex flex-col gap-1 border-r border-b border-border p-4">
              <dt className="text-xs font-medium text-muted-foreground">Tempo total</dt>
              <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
                {totalMinutes} min
              </dd>
            </div>
            <div className="flex flex-col gap-1 border-b border-border p-4">
              <dt className="text-xs font-medium text-muted-foreground">Acertos</dt>
              <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
                {correctQuestions}/{totalQuestions} ({accuracyPercent}%)
              </dd>
            </div>
            <div className="flex flex-col gap-1 border-r border-border p-4">
              <dt className="text-xs font-medium text-muted-foreground">XP do dia</dt>
              <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
                {earnedXp} XP
              </dd>
            </div>
            <div className="flex flex-col gap-1 p-4">
              <dt className="text-xs font-medium text-muted-foreground">Sequência atual</dt>
              <dd className="font-mono text-xl font-bold text-foreground tabular-nums">
                {streakDays} {streakDays === 1 ? 'dia' : 'dias'}
              </dd>
            </div>
          </dl>
        )}

        {open ? (
          <GamificationSummaryStrip
            variant="compact"
            {...(storage ? { storage } : {})}
            {...(clock ? { clock } : {})}
            {...(accountId ? { accountId } : {})}
          />
        ) : null}

        <DialogFooter className="sm:justify-center">
          <Button
            type="button"
            variant="default"
            size="md"
            onClick={() => onOpenChange(false)}
          >
            Voltar para Hoje
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

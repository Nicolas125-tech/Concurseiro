import type { AiQuotaSnapshot, QuotaExhaustedBehavior } from '@guara/core';
import {
  Badge,
  Field,
  FieldDescription,
  FieldLabel,
} from '@guara/design-system';

export interface ManagedQuotaCardProps {
  readonly quota: AiQuotaSnapshot;
  readonly busy: boolean;
  readonly onChangeBehavior: (behavior: QuotaExhaustedBehavior) => void;
}

export function ManagedQuotaCard({
  quota,
  busy,
  onChangeBehavior,
}: ManagedQuotaCardProps) {
  const percent =
    quota.limitUnits > 0
      ? Math.min(100, Math.round((quota.usedUnits / quota.limitUnits) * 100))
      : 0;
  const planLabel = quota.plan === 'pro' ? 'Plano conectado' : 'Gratuito local';

  return (
    <section
      aria-labelledby="titulo-ia-inclusa"
      className="flex flex-col gap-4 border-b border-border pb-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3
            id="titulo-ia-inclusa"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            IA inclusa
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            No modo local gratuito, o estudo funciona normalmente com Ollama local ou um provedor
            próprio sem precisar de conta na nuvem.
          </p>
        </div>
        <Badge variant={quota.plan === 'pro' ? 'success' : 'secondary'}>
          {planLabel}
        </Badge>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium text-foreground">Cota mensal usada</span>
          <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
            {quota.usedUnits} / {quota.limitUnits} ({percent}%)
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Cota mensal da IA inclusa"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="guara-progress-track"
        >
          <div className="guara-progress-fill" style={{ width: `${percent}%` }} />
        </div>
      </div>

      <Field className="max-w-lg">
        <FieldLabel htmlFor="guara-ai-quota-behavior">
          Quando a cota atingir 100%
        </FieldLabel>
        <select
          id="guara-ai-quota-behavior"
          value={quota.exhaustedBehavior}
          disabled={busy}
          onChange={(event) =>
            onChangeBehavior(event.target.value as QuotaExhaustedBehavior)
          }
          className="guara-native-select min-h-11 w-full min-w-0 px-3 text-sm font-medium"
        >
          <option value="fallback_local_or_byok">
            Trocar para provedor próprio ou Ollama local
          </option>
          <option value="offline_no_ai">
            Continuar sem IA (estudo offline)
          </option>
        </select>
        <FieldDescription>
          Questões, edital, flashcards e lições salvas permanecem disponíveis mesmo sem IA.
        </FieldDescription>
      </Field>
    </section>
  );
}

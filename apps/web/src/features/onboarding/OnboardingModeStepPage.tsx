import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, Sparkles, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { findStarterTemplateById } from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import { Button, buttonVariants, cn } from '@guara/design-system';
import { completeOnboarding, skipOnboarding } from '../../lib/onboarding-client';
import { queryClient, storageAdapter } from '../../lib/storage-client';
import { invalidateSyllabusQueries } from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { OnboardingShell } from './OnboardingShell';
import { useOnboardingDraft } from './useOnboardingDraft';

export interface OnboardingModeStepPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

const DAY_LABELS: readonly string[] = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatDailySummary(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return 'Não definida';
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0 && rest === 0) {
    return `${hours}h por dia (${minutes} min)`;
  }
  return `${minutes} min por dia`;
}

export function OnboardingModeStepPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: OnboardingModeStepPageProps) {
  const navigate = useNavigate();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const draft = useOnboardingDraft((state) => state.draft);
  const resetDraft = useOnboardingDraft((state) => state.resetDraft);

  const [busyMode, setBusyMode] = useState<'local' | 'ai' | 'skip' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const template =
    draft.mode === 'template' && draft.templateId
      ? findStarterTemplateById(draft.templateId)
      : undefined;
  const examLabel = template
    ? template.label
    : draft.customName?.trim() || 'Concurso não definido';
  const daysSummary =
    draft.studyDays.length > 0
      ? draft.studyDays.map((day) => DAY_LABELS[day] ?? String(day)).join(', ')
      : 'Nenhum dia selecionado';

  async function handleComplete(preferredMode: 'local' | 'ai') {
    setErrorMessage(null);
    setBusyMode(preferredMode);
    try {
      const result = await completeOnboarding(draft, {
        storage,
        accountId,
        preferredMode,
      });
      useUiStore.getState().setActiveExamProfileId(result.examProfileId);
      await invalidateSyllabusQueries(accountId, queryClient);
      resetDraft();
      await navigate({
        to: preferredMode === 'ai' ? '/config/ia' : '/hoje',
        replace: true,
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível concluir a configuração inicial.',
      );
      setBusyMode(null);
    }
  }

  async function handleSkip() {
    setErrorMessage(null);
    setBusyMode('skip');
    try {
      await skipOnboarding({ storage, accountId });
      resetDraft();
      await navigate({ to: '/hoje', replace: true });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível pular a configuração agora.',
      );
      setBusyMode(null);
    }
  }

  const isBusy = busyMode !== null;

  return (
    <OnboardingShell
      step={3}
      title="Como prefere começar?"
      description="O modo local funciona por completo sem internet e sem inteligência artificial. Você pode conectar provedores quando quiser."
    >
      <div className="flex flex-col gap-6">
        <dl className="flex flex-col divide-y divide-border border-y border-border">
          <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Concurso
            </dt>
            <dd className="text-sm font-semibold text-foreground">{examLabel}</dd>
          </div>
          <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Meta e dias
            </dt>
            <dd className="text-sm font-medium text-foreground">
              {formatDailySummary(draft.dailyMinutes)} · {daysSummary}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Nota de corte
            </dt>
            <dd className="font-mono text-sm tabular text-foreground">
              {draft.cutoffScore !== undefined && Number.isFinite(draft.cutoffScore)
                ? `${draft.cutoffScore}`
                : 'Opcional (não definida)'}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Pacote público
            </dt>
            <dd className="text-sm text-foreground">
              {draft.includePublicSample ? 'Ativado (removível)' : 'Desligado'}
            </dd>
          </div>
        </dl>

        <p className="flex items-start gap-2.5 text-sm text-muted-foreground">
          <WifiOff className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
          <span>
            Tudo o que você configurar fica salvo apenas neste navegador. Sem conta obrigatória e
            sem depender de rede para estudar, revisar ou acompanhar seu edital.
          </span>
        </p>

        {errorMessage ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {errorMessage}
          </p>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            type="button"
            variant="default"
            size="lg"
            disabled={isBusy}
            onClick={() => void handleComplete('local')}
          >
            {busyMode === 'local' ? 'Salvando…' : 'Começar 100% local agora'}
            <ArrowRight data-icon="inline-end" className="size-4" aria-hidden="true" />
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={isBusy}
            onClick={() => void handleComplete('ai')}
          >
            <Sparkles className="size-4" aria-hidden="true" />
            {busyMode === 'ai' ? 'Abrindo…' : 'Configurar IA agora'}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Link
            to="/inicio-guiado/rotina"
            className={cn(buttonVariants({ variant: 'ghost', size: 'md' }))}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Voltar
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="md"
            disabled={isBusy}
            onClick={() => void handleSkip()}
          >
            Pular por agora
          </Button>
        </div>
      </div>
    </OnboardingShell>
  );
}

export default OnboardingModeStepPage;

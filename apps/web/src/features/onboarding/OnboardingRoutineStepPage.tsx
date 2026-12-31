import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  ALL_STUDY_DAYS,
  DAILY_MINUTE_PRESETS,
  validateRoutineStep,
  type OnboardingFieldKey,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { skipOnboarding } from '../../lib/onboarding-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { OnboardingShell } from './OnboardingShell';
import { useOnboardingDraft } from './useOnboardingDraft';

export interface OnboardingRoutineStepPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

const DAY_LABELS: readonly string[] = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatPresetLabel(minutes: number): string {
  return `${minutes / 60}h`;
}

export function OnboardingRoutineStepPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: OnboardingRoutineStepPageProps) {
  const navigate = useNavigate();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const draft = useOnboardingDraft((state) => state.draft);
  const dailyMinutesRaw = useOnboardingDraft((state) => state.dailyMinutesRaw);
  const cutoffScoreRaw = useOnboardingDraft((state) => state.cutoffScoreRaw);
  const setDailyMinutes = useOnboardingDraft((state) => state.setDailyMinutes);
  const setDailyMinutesRaw = useOnboardingDraft((state) => state.setDailyMinutesRaw);
  const toggleStudyDay = useOnboardingDraft((state) => state.toggleStudyDay);
  const setCutoffScore = useOnboardingDraft((state) => state.setCutoffScore);
  const resetDraft = useOnboardingDraft((state) => state.resetDraft);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<OnboardingFieldKey | null>(null);
  const [skipping, setSkipping] = useState(false);

  function clearError() {
    if (errorMessage) {
      setErrorMessage(null);
      setErrorField(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateRoutineStep(draft);
    if (!validation.ok) {
      const firstError = validation.errors[0];
      setErrorMessage(firstError?.message ?? 'Revise sua meta e rotina para continuar.');
      setErrorField(firstError?.field ?? null);
      return;
    }
    clearError();
    void navigate({ to: '/inicio-guiado/modo' });
  }

  async function handleSkip() {
    clearError();
    setSkipping(true);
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
      setErrorField(null);
      setSkipping(false);
    }
  }

  return (
    <OnboardingShell
      step={2}
      title="Qual é sua meta e rotina?"
      description="Defina um ritmo realista para cada dia. Você pode ajustar esses números quando quiser em Configurações."
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
        <FieldGroup>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-foreground">Atalhos rápidos</span>
            <div className="flex flex-wrap gap-2">
              {DAILY_MINUTE_PRESETS.map((preset) => {
                const active = draft.dailyMinutes === preset;
                return (
                  <Button
                    key={preset}
                    type="button"
                    variant={active ? 'secondary' : 'outline'}
                    size="md"
                    aria-pressed={active}
                    disabled={skipping}
                    onClick={() => {
                      setDailyMinutes(preset);
                      clearError();
                    }}
                    className={cn(
                      'font-mono tabular',
                      active && 'border-primary bg-accent text-accent-foreground',
                    )}
                  >
                    {formatPresetLabel(preset)}
                  </Button>
                );
              })}
            </div>
          </div>

          <Field invalid={errorField === 'dailyMinutes'}>
            <FieldLabel htmlFor="guara-onboarding-minutes">Meta diária em minutos</FieldLabel>
            <Input
              id="guara-onboarding-minutes"
              type="number"
              inputMode="numeric"
              value={dailyMinutesRaw}
              disabled={skipping}
              aria-invalid={errorField === 'dailyMinutes' ? true : undefined}
              aria-describedby={
                errorField === 'dailyMinutes' ? 'guara-onboarding-routine-error' : undefined
              }
              onChange={(event) => {
                setDailyMinutesRaw(event.target.value);
                clearError();
              }}
              className="max-w-48 font-mono tabular"
            />
            <FieldDescription>Entre 30 e 720 minutos por dia.</FieldDescription>
          </Field>

          <Field invalid={errorField === 'studyDays'}>
            <span className="text-sm font-semibold text-foreground">Dias da semana</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Dias de estudo">
              {ALL_STUDY_DAYS.map((day) => {
                const label = DAY_LABELS[day] ?? String(day);
                const active = draft.studyDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    disabled={skipping}
                    onClick={() => {
                      toggleStudyDay(day);
                      clearError();
                    }}
                    className={cn(
                      'guara-pressable inline-flex min-h-10 min-w-12 items-center justify-center rounded-md border px-3 text-sm font-semibold cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                      active
                        ? 'border-primary bg-accent text-accent-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <FieldDescription>Escolha pelo menos 1 dia por semana.</FieldDescription>
          </Field>

          <Field invalid={errorField === 'cutoffScore'}>
            <FieldLabel htmlFor="guara-onboarding-cutoff">
              Nota de corte opcional (0 a 100)
            </FieldLabel>
            <Input
              id="guara-onboarding-cutoff"
              type="number"
              inputMode="decimal"
              step="any"
              placeholder="Ex.: 75"
              value={cutoffScoreRaw}
              disabled={skipping}
              aria-invalid={errorField === 'cutoffScore' ? true : undefined}
              aria-describedby={
                errorField === 'cutoffScore' ? 'guara-onboarding-routine-error' : undefined
              }
              onChange={(event) => {
                setCutoffScore(event.target.value);
                clearError();
              }}
              className="max-w-48 font-mono tabular"
            />
            <FieldDescription>Usada apenas como referência no desempenho.</FieldDescription>
          </Field>
        </FieldGroup>

        {errorMessage ? (
          <p
            id="guara-onboarding-routine-error"
            role="alert"
            className="text-sm font-medium text-destructive"
          >
            {errorMessage}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/inicio-guiado/concurso"
              className={cn(buttonVariants({ variant: 'ghost', size: 'md' }))}
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Voltar
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="md"
              disabled={skipping}
              onClick={() => void handleSkip()}
            >
              Pular por agora
            </Button>
          </div>

          <Button type="submit" variant="default" size="md" disabled={skipping}>
            Continuar para modo de uso
            <ArrowRight data-icon="inline-end" className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </form>
    </OnboardingShell>
  );
}

export default OnboardingRoutineStepPage;

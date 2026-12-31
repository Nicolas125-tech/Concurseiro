import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, Check } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  STARTER_EXAM_TEMPLATES,
  STARTER_PUBLIC_SAMPLE_PACK,
  validateExamStep,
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
  cn,
} from '@guara/design-system';
import { skipOnboarding } from '../../lib/onboarding-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { OnboardingShell } from './OnboardingShell';
import { useOnboardingDraft } from './useOnboardingDraft';

export interface OnboardingExamStepPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

export function OnboardingExamStepPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: OnboardingExamStepPageProps) {
  const navigate = useNavigate();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const draft = useOnboardingDraft((state) => state.draft);
  const setMode = useOnboardingDraft((state) => state.setMode);
  const setTemplate = useOnboardingDraft((state) => state.setTemplate);
  const setCustomName = useOnboardingDraft((state) => state.setCustomName);
  const setBoard = useOnboardingDraft((state) => state.setBoard);
  const setExamDate = useOnboardingDraft((state) => state.setExamDate);
  const setIncludePublicSample = useOnboardingDraft((state) => state.setIncludePublicSample);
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
    const validation = validateExamStep(draft);
    if (!validation.ok) {
      const firstError = validation.errors[0];
      setErrorMessage(firstError?.message ?? 'Revise os dados do concurso para continuar.');
      setErrorField(firstError?.field ?? null);
      return;
    }
    clearError();
    void navigate({ to: '/inicio-guiado/rotina' });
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
      step={1}
      title="Qual concurso você vai encarar?"
      description="Escolha um edital-modelo por área em um clique ou cadastre seu próprio objetivo. Tudo funciona neste dispositivo."
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-4">
          <Button
            type="button"
            variant={draft.mode === 'template' ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={draft.mode === 'template'}
            onClick={() => {
              setMode('template');
              clearError();
            }}
          >
            Usar edital-modelo
          </Button>
          <Button
            type="button"
            variant={draft.mode === 'custom' ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={draft.mode === 'custom'}
            onClick={() => {
              setMode('custom');
              clearError();
            }}
          >
            Criar concurso próprio
          </Button>
        </div>

        {draft.mode === 'template' ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {STARTER_EXAM_TEMPLATES.map((template) => {
              const selected = draft.templateId === template.id;
              return (
                <button
                  key={template.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setTemplate(template.id);
                    clearError();
                  }}
                  className={cn(
                    'guara-pressable flex min-w-0 flex-col items-start gap-1 rounded-lg border px-4 py-3 text-left cursor-pointer',
                    selected
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-foreground hover:bg-secondary',
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="font-display text-base font-bold leading-snug">
                      {template.label}
                    </span>
                    {selected ? (
                      <Check className="size-4 shrink-0" aria-hidden="true" />
                    ) : null}
                  </span>
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    {template.subjects.length} matérias · Banca sugerida: {template.defaultBoard}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <FieldGroup>
            <Field invalid={errorField === 'customName'}>
              <FieldLabel htmlFor="guara-onboarding-custom-name">Nome do concurso</FieldLabel>
              <Input
                id="guara-onboarding-custom-name"
                value={draft.customName ?? ''}
                disabled={skipping}
                placeholder="Ex.: Tribunal Regional do Trabalho"
                aria-invalid={errorField === 'customName' ? true : undefined}
                aria-describedby={errorField === 'customName' ? 'guara-onboarding-exam-error' : undefined}
                onChange={(event) => {
                  setCustomName(event.target.value);
                  clearError();
                }}
              />
              <FieldDescription>Até 100 caracteres.</FieldDescription>
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field invalid={errorField === 'board'}>
                <FieldLabel htmlFor="guara-onboarding-board">Banca padrão (opcional)</FieldLabel>
                <Input
                  id="guara-onboarding-board"
                  value={draft.board ?? ''}
                  disabled={skipping}
                  placeholder="Ex.: Cebraspe, FGV, FCC"
                  aria-invalid={errorField === 'board' ? true : undefined}
                  onChange={(event) => {
                    setBoard(event.target.value);
                    clearError();
                  }}
                />
              </Field>

              <Field invalid={errorField === 'examDate'}>
                <FieldLabel htmlFor="guara-onboarding-exam-date">
                  Data prevista da prova (opcional)
                </FieldLabel>
                <Input
                  id="guara-onboarding-exam-date"
                  type="text"
                  inputMode="numeric"
                  placeholder="AAAA-MM-DD"
                  value={draft.examDate ?? ''}
                  disabled={skipping}
                  aria-invalid={errorField === 'examDate' ? true : undefined}
                  aria-describedby={errorField === 'examDate' ? 'guara-onboarding-exam-error' : undefined}
                  onChange={(event) => {
                    setExamDate(event.target.value);
                    clearError();
                  }}
                />
              </Field>
            </div>
          </FieldGroup>
        )}

        <label className="flex cursor-pointer items-start gap-3 border-t border-border pt-4">
          <input
            type="checkbox"
            checked={draft.includePublicSample}
            disabled={skipping}
            onChange={(event) => setIncludePublicSample(event.target.checked)}
            className="mt-1 size-4 shrink-0 accent-primary"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold text-foreground">
              {STARTER_PUBLIC_SAMPLE_PACK.label}
            </span>
            <span className="text-xs leading-relaxed text-muted-foreground">
              Mantém o pacote público oficial removível habilitado. Você pode desligar esta opção
              ou importar seus próprios PDFs de prova depois.
            </span>
          </span>
        </label>

        {errorMessage ? (
          <p
            id="guara-onboarding-exam-error"
            role="alert"
            className="text-sm font-medium text-destructive"
          >
            {errorMessage}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="md"
            disabled={skipping}
            onClick={() => void handleSkip()}
          >
            Pular por agora
          </Button>
          <Button type="submit" variant="default" size="md" disabled={skipping}>
            Continuar para rotina
            <ArrowRight data-icon="inline-end" className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </form>
    </OnboardingShell>
  );
}

export default OnboardingExamStepPage;

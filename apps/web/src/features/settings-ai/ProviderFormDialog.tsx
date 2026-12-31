import { Eye, EyeOff, ShieldAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_PROVIDER_BASE_URLS,
  type AiProviderConfig,
  type AiProviderKind,
} from '@guara/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
} from '@guara/design-system';
import { AiProviderFormInputSchema } from '@guara/shared-schemas';
import {
  CONFIGURABLE_PROVIDER_KINDS,
  DEFAULT_MODEL_SUGGESTIONS,
  PROVIDER_KIND_LABELS,
} from './ai-ui-labels';
import type { SaveAiProviderInput } from '../../lib/ai-client';

export interface ProviderFormDialogProps {
  readonly open: boolean;
  readonly editingProvider: AiProviderConfig | null;
  readonly busy: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (input: SaveAiProviderInput) => Promise<void>;
}

function parseModelsCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

interface ProviderFormFieldsProps {
  readonly editingProvider: AiProviderConfig | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: SaveAiProviderInput) => Promise<void>;
}

function ProviderFormFields({
  editingProvider,
  busy,
  onClose,
  onSave,
}: ProviderFormFieldsProps) {
  const [kind, setKind] = useState<AiProviderKind>(editingProvider?.kind ?? 'ollama');
  const [name, setName] = useState(editingProvider?.name ?? 'Ollama local');
  const [baseUrl, setBaseUrl] = useState(
    editingProvider?.baseUrl ?? DEFAULT_PROVIDER_BASE_URLS.ollama,
  );
  const [modelsText, setModelsText] = useState(
    editingProvider
      ? editingProvider.models.join(', ')
      : DEFAULT_MODEL_SUGGESTIONS.ollama,
  );
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearSecret, setClearSecret] = useState(false);
  const [persistSecretOptIn, setPersistSecretOptIn] = useState(
    editingProvider?.persistSecretOptIn ?? false,
  );
  const [enabled, setEnabled] = useState(editingProvider?.enabled ?? true);
  const [timeoutSeconds, setTimeoutSeconds] = useState(
    String(Math.round((editingProvider?.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS) / 1000)),
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function handleKindChange(nextKind: AiProviderKind) {
    const previousDefaultUrl = DEFAULT_PROVIDER_BASE_URLS[kind];
    const previousLabel = PROVIDER_KIND_LABELS[kind];
    const previousModel = DEFAULT_MODEL_SUGGESTIONS[kind];

    setKind(nextKind);
    setErrorMessage(null);

    if (!editingProvider) {
      if (baseUrl === previousDefaultUrl || baseUrl.trim().length === 0) {
        setBaseUrl(DEFAULT_PROVIDER_BASE_URLS[nextKind]);
      }
      if (name === previousLabel || name.trim().length === 0) {
        setName(PROVIDER_KIND_LABELS[nextKind]);
      }
      if (modelsText === previousModel || modelsText.trim().length === 0) {
        setModelsText(DEFAULT_MODEL_SUGGESTIONS[nextKind]);
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const parsedSeconds = Number(timeoutSeconds);
    const timeoutMs = Number.isFinite(parsedSeconds)
      ? Math.round(parsedSeconds * 1000)
      : DEFAULT_AI_TIMEOUT_MS;
    const models = parseModelsCsv(modelsText);

    const validation = AiProviderFormInputSchema.safeParse({
      name,
      kind,
      baseUrl,
      models,
      enabled,
      persistSecretOptIn,
      timeoutMs,
    });

    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Revise os dados do provedor antes de salvar.',
      );
      return;
    }

    try {
      await onSave({
        ...(editingProvider ? { id: editingProvider.id } : {}),
        name: validation.data.name,
        kind: validation.data.kind,
        baseUrl: validation.data.baseUrl,
        models: validation.data.models,
        enabled: validation.data.enabled,
        persistSecretOptIn: validation.data.persistSecretOptIn,
        timeoutMs: validation.data.timeoutMs,
        ...(apiKeyInput.trim().length > 0 ? { apiKeyInput } : {}),
        ...(clearSecret ? { clearSecret: true } : {}),
      });
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível salvar este provedor.',
      );
    }
  }

  const isLocalOptionalKey = kind === 'ollama';

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="guara-ai-kind">Tipo de provedor</FieldLabel>
          <select
            id="guara-ai-kind"
            value={kind}
            disabled={busy}
            onChange={(event) => handleKindChange(event.target.value as AiProviderKind)}
            className="guara-native-select min-h-11 w-full px-3 text-sm font-medium"
          >
            {CONFIGURABLE_PROVIDER_KINDS.map((option) => (
              <option key={option} value={option}>
                {PROVIDER_KIND_LABELS[option]}
              </option>
            ))}
          </select>
        </Field>

        <Field>
          <FieldLabel htmlFor="guara-ai-name">Nome</FieldLabel>
          <Input
            id="guara-ai-name"
            value={name}
            disabled={busy}
            autoComplete="off"
            placeholder="Ex.: Ollama do notebook…"
            onChange={(event) => {
              setName(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
              }
            }}
          />
        </Field>

        <Field invalid={Boolean(errorMessage)}>
          <FieldLabel htmlFor="guara-ai-url">Endereço base (URL)</FieldLabel>
          <Input
            id="guara-ai-url"
            type="url"
            value={baseUrl}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              kind === 'ollama'
                ? 'http://127.0.0.1:11434…'
                : 'https://api.openai.com/v1…'
            }
            aria-invalid={errorMessage ? true : undefined}
            aria-describedby="guara-ai-url-help"
            onChange={(event) => {
              setBaseUrl(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
              }
            }}
          />
          <FieldDescription id="guara-ai-url-help">
            {kind === 'ollama' || kind === 'openai_compatible'
              ? 'Use https:// para serviços externos ou http://127.0.0.1 / http://localhost no computador local.'
              : 'Somente https:// sem usuário e senha no endereço.'}
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="guara-ai-models">Modelos (separados por vírgula)</FieldLabel>
          <Input
            id="guara-ai-models"
            value={modelsText}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            placeholder="Ex.: llama3.2, qwen2.5:7b…"
            onChange={(event) => {
              setModelsText(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
              }
            }}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="guara-ai-timeout">Tempo limite (segundos)</FieldLabel>
          <Input
            id="guara-ai-timeout"
            type="number"
            inputMode="numeric"
            min={5}
            max={120}
            value={timeoutSeconds}
            disabled={busy}
            onChange={(event) => setTimeoutSeconds(event.target.value)}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="guara-ai-key">Chave API</FieldLabel>
          <div className="flex min-w-0 items-center gap-2">
            <Input
              id="guara-ai-key"
              type={showKey ? 'text' : 'password'}
              value={apiKeyInput}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              placeholder={
                editingProvider?.hasSecret && editingProvider.secretHint
                  ? `Salva (${editingProvider.secretHint}) — digite para substituir…`
                  : isLocalOptionalKey
                    ? 'Opcional para Ollama local…'
                    : 'Cole sua chave API…'
              }
              onChange={(event) => {
                setApiKeyInput(event.target.value);
                if (clearSecret) {
                  setClearSecret(false);
                }
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={showKey ? 'Ocultar chave API' : 'Mostrar chave API'}
              onClick={() => setShowKey((prev) => !prev)}
            >
              {showKey ? (
                <EyeOff className="size-4" aria-hidden="true" />
              ) : (
                <Eye className="size-4" aria-hidden="true" />
              )}
            </Button>
          </div>
          {editingProvider?.hasSecret && !clearSecret ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="font-mono text-xs text-muted-foreground">
                Chave atual: {editingProvider.secretHint ?? '••••'}
              </span>
              <button
                type="button"
                className="text-xs font-semibold text-destructive underline underline-offset-2 cursor-pointer"
                onClick={() => setClearSecret(true)}
              >
                Remover chave salva
              </button>
            </div>
          ) : null}
          {clearSecret ? (
            <FieldDescription>A chave salva será removida ao salvar.</FieldDescription>
          ) : null}
        </Field>

        <label className="flex min-h-10 cursor-pointer items-start gap-2.5 text-sm text-foreground">
          <input
            type="checkbox"
            checked={persistSecretOptIn}
            disabled={busy}
            onChange={(event) => setPersistSecretOptIn(event.target.checked)}
            className="mt-1 size-4 shrink-0"
          />
          <span className="min-w-0 leading-snug">
            Lembrar chave nesta sessão do navegador (sobrevive ao recarregar esta aba).
          </span>
        </label>

        {persistSecretOptIn ? (
          <div className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-soft p-3 text-xs text-warning">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 leading-relaxed">
              Aviso de segurança: extensões do navegador ou scripts maliciosos podem ler dados
              salvos na sessão. Sem esta opção, a chave fica apenas na memória da aba atual.
            </p>
          </div>
        ) : null}

        <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-foreground">
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(event) => setEnabled(event.target.checked)}
            className="size-4 shrink-0"
          />
          <span>Provedor ativo para roteamento</span>
        </label>
      </FieldGroup>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar provedor'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ProviderFormDialog({
  open,
  editingProvider,
  busy,
  onOpenChange,
  onSave,
}: ProviderFormDialogProps) {
  const formKey = open ? (editingProvider?.id ?? 'new-provider') : 'closed';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,38rem)]">
        <DialogHeader>
          <DialogTitle>
            {editingProvider ? 'Editar provedor de IA' : 'Adicionar provedor de IA'}
          </DialogTitle>
          <DialogDescription>
            Configure o endereço seguro, os modelos e a chave API opcional. Chaves nunca entram no
            backup nem em registros locais de texto aberto.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <ProviderFormFields
            key={formKey}
            editingProvider={editingProvider}
            busy={busy}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

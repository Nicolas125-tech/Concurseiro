import { PlugZap, Plus, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { AiConnectionTestResult, AiProviderConfig } from '@guara/core';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@guara/design-system';
import { PROVIDER_KIND_LABELS } from './ai-ui-labels';

export interface ProviderTestState {
  readonly status: 'testing' | 'ok' | 'error';
  readonly message: string;
}

export interface ProviderListSectionProps {
  readonly providers: readonly AiProviderConfig[];
  readonly busy: boolean;
  readonly onAdd: () => void;
  readonly onEdit: (provider: AiProviderConfig) => void;
  readonly onToggleEnabled: (provider: AiProviderConfig, enabled: boolean) => Promise<void>;
  readonly onRemove: (providerId: string) => Promise<void>;
  readonly onTestConnection: (provider: AiProviderConfig) => Promise<AiConnectionTestResult>;
}

export function ProviderListSection({
  providers,
  busy,
  onAdd,
  onEdit,
  onToggleEnabled,
  onRemove,
  onTestConnection,
}: ProviderListSectionProps) {
  const [testStates, setTestStates] = useState<Readonly<Record<string, ProviderTestState>>>({});
  const [pendingDelete, setPendingDelete] = useState<AiProviderConfig | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function handleTest(provider: AiProviderConfig) {
    setTestStates((prev) => ({
      ...prev,
      [provider.id]: { status: 'testing', message: 'Testando conexão…' },
    }));
    const result = await onTestConnection(provider);
    if (result.ok) {
      const modelSummary =
        result.models.length > 0
          ? `${result.models.length} modelo(s) encontrados`
          : 'nenhum modelo listado';
      setTestStates((prev) => ({
        ...prev,
        [provider.id]: {
          status: 'ok',
          message: `Conexão OK (${modelSummary} · ${result.latencyMs} ms).`,
        },
      }));
    } else {
      setTestStates((prev) => ({
        ...prev,
        [provider.id]: {
          status: 'error',
          message: result.message,
        },
      }));
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) {
      return;
    }
    setDeleting(true);
    try {
      await onRemove(pendingDelete.id);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section
      aria-labelledby="titulo-provedores-ia"
      className="flex flex-col gap-4 border-b border-border pb-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3
            id="titulo-provedores-ia"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Provedores configurados
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Use Ollama local neste computador ou conecte provedores próprios com chave mascarada.
          </p>
        </div>
        <Button type="button" variant="default" size="md" disabled={busy} onClick={onAdd}>
          <Plus className="size-4" aria-hidden="true" />
          Adicionar provedor
        </Button>
      </div>

      {providers.length === 0 ? (
        <div className="flex flex-col gap-2 py-4 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Nenhum provedor próprio adicionado ainda.</p>
          <p>
            Adicione o Ollama local (<span className="font-mono">http://127.0.0.1:11434</span>) ou
            um serviço compatível com OpenAI, Anthropic, Google Gemini ou OpenRouter.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {providers.map((provider) => {
            const testState = testStates[provider.id];
            return (
              <li
                key={provider.id}
                className="flex min-w-0 flex-col gap-3 py-4 first:pt-1 last:pb-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-base font-bold text-foreground">
                        {provider.name}
                      </span>
                      {provider.name.trim().toLowerCase() !==
                      PROVIDER_KIND_LABELS[provider.kind].trim().toLowerCase() ? (
                        <Badge variant="outline">{PROVIDER_KIND_LABELS[provider.kind]}</Badge>
                      ) : null}
                      <Badge variant={provider.enabled ? 'success' : 'secondary'}>
                        {provider.enabled ? 'Ativo' : 'Pausado'}
                      </Badge>
                    </div>
                    <p className="min-w-0 break-all font-mono text-xs text-muted-foreground">
                      {provider.baseUrl}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>Modelos: {provider.models.join(', ')}</span>
                      {provider.hasSecret && provider.secretHint ? (
                        <span className="font-mono text-foreground">{provider.secretHint}</span>
                      ) : (
                        <span>Sem chave salva nesta sessão</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy || testState?.status === 'testing'}
                      aria-label={`Testar conexão de ${provider.name}`}
                      onClick={() => void handleTest(provider)}
                    >
                      <PlugZap className="size-3.5" aria-hidden="true" />
                      Testar conexão
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`${provider.enabled ? 'Pausar' : 'Ativar'} ${provider.name}`}
                      onClick={() => void onToggleEnabled(provider, !provider.enabled)}
                    >
                      {provider.enabled ? 'Pausar' : 'Ativar'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`Editar ${provider.name}`}
                      onClick={() => onEdit(provider)}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                      Editar
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={`Remover ${provider.name}`}
                      className="text-destructive"
                      onClick={() => setPendingDelete(provider)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      Remover
                    </Button>
                  </div>
                </div>

                <div className="min-w-0 text-xs font-medium">
                  {testState?.status === 'testing' ? (
                    <span aria-live="polite" className="text-muted-foreground">
                      {testState.message}
                    </span>
                  ) : testState?.status === 'ok' ? (
                    <span aria-live="polite" className="text-success">
                      {testState.message}
                    </span>
                  ) : testState?.status === 'error' ? (
                    <p role="alert" className="text-destructive">
                      {testState.message}
                    </p>
                  ) : (
                    <span aria-live="polite" className="sr-only" />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleting) {
            setPendingDelete(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remover provedor</DialogTitle>
            <DialogDescription>
              Confirme a remoção de{' '}
              <strong className="text-foreground">{pendingDelete?.name ?? ''}</strong>. A chave
              armazenada nesta sessão e as rotas vinculadas também serão removidas.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={deleting}
              onClick={() => setPendingDelete(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              size="md"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? 'Removendo…' : 'Confirmar remoção'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

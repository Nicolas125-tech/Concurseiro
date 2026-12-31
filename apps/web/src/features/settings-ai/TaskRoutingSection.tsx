import { useState } from 'react';
import type { AiProviderConfig, AiTaskKey, AiTaskRoute } from '@guara/core';
import { Button, Field, FieldLabel } from '@guara/design-system';
import type { SaveAiTaskRouteInput } from '../../lib/ai-client';
import { TASK_KEY_META } from './ai-ui-labels';

export interface TaskRoutingSectionProps {
  readonly providers: readonly AiProviderConfig[];
  readonly routes: readonly AiTaskRoute[];
  readonly busy: boolean;
  readonly onSaveRoute: (input: SaveAiTaskRouteInput) => Promise<void>;
  readonly onClearRoute: (taskKey: AiTaskKey) => Promise<void>;
}

function formatOptionValue(providerId: string, model: string): string {
  return `${providerId}::${model}`;
}

function parseOptionValue(value: string): { readonly providerId: string; readonly model: string } | null {
  const sep = value.indexOf('::');
  if (sep === -1) {
    return null;
  }
  const providerId = value.slice(0, sep);
  const model = value.slice(sep + 2);
  if (!providerId || !model) {
    return null;
  }
  return { providerId, model };
}

export function TaskRoutingSection({
  providers,
  routes,
  busy,
  onSaveRoute,
  onClearRoute,
}: TaskRoutingSectionProps) {
  const enabledProviders = providers.filter((item) => item.enabled);
  const availableOptions = enabledProviders.flatMap((provider) =>
    provider.models.map((model) => ({
      value: formatOptionValue(provider.id, model),
      label: `${provider.name} — ${model}`,
      providerId: provider.id,
      model,
    })),
  );

  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  function findRoute(taskKey: AiTaskKey): AiTaskRoute | undefined {
    return routes.find((item) => item.taskKey === taskKey);
  }

  async function handleSelectChange(
    taskKey: AiTaskKey,
    primaryValue: string,
    fallbackValue: string,
  ) {
    setStatusMessage(null);
    const primary = parseOptionValue(primaryValue);
    if (!primary) {
      await onClearRoute(taskKey);
      setStatusMessage('Rota restaurada para seleção automática.');
      return;
    }
    const fallback = parseOptionValue(fallbackValue);
    const fallbackChain =
      fallback && formatOptionValue(fallback.providerId, fallback.model) !== primaryValue
        ? [fallback]
        : [];
    await onSaveRoute({
      taskKey,
      primaryProviderId: primary.providerId,
      primaryModel: primary.model,
      fallbackChain,
    });
    setStatusMessage('Rota de IA salva.');
  }

  return (
    <section aria-labelledby="titulo-roteamento-ia" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3
          id="titulo-roteamento-ia"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          Roteamento por tarefa
        </h3>
        <p className="prose-measure text-sm text-muted-foreground">
          Escolha o provedor e o modelo principal de cada tarefa, além de uma opção reserva caso o
          primeiro falhe ou fique sem rede.
        </p>
      </div>

      {statusMessage ? (
        <p role="status" aria-live="polite" className="text-sm font-medium text-success">
          {statusMessage}
        </p>
      ) : null}

      {availableOptions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Ative ao menos um provedor acima para personalizar a ordem por tarefa.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {TASK_KEY_META.map((task) => {
            const route = findRoute(task.key);
            const primaryValue = route
              ? formatOptionValue(route.primaryProviderId, route.primaryModel)
              : '';
            const firstFallback = route?.fallbackChain[0];
            const fallbackValue = firstFallback
              ? formatOptionValue(firstFallback.providerId, firstFallback.model)
              : '';

            return (
              <li
                key={task.key}
                className="flex min-w-0 flex-col gap-3 py-4 first:pt-1 last:pb-0 lg:flex-row lg:items-end lg:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-semibold text-foreground">{task.label}</span>
                  <span className="text-xs text-muted-foreground">{task.description}</span>
                </div>

                <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row lg:w-auto lg:min-w-96">
                  <Field className="min-w-0 flex-1">
                    <FieldLabel htmlFor={`route-primary-${task.key}`} className="text-xs">
                      Principal
                    </FieldLabel>
                    <select
                      id={`route-primary-${task.key}`}
                      value={primaryValue}
                      disabled={busy}
                      onChange={(event) =>
                        void handleSelectChange(task.key, event.target.value, fallbackValue)
                      }
                      className="guara-native-select min-h-10 w-full min-w-0 px-2.5 text-xs font-medium"
                    >
                      <option value="">Automático</option>
                      {availableOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field className="min-w-0 flex-1">
                    <FieldLabel htmlFor={`route-fallback-${task.key}`} className="text-xs">
                      Alternativa
                    </FieldLabel>
                    <select
                      id={`route-fallback-${task.key}`}
                      value={fallbackValue}
                      disabled={busy || !primaryValue}
                      onChange={(event) =>
                        void handleSelectChange(task.key, primaryValue, event.target.value)
                      }
                      className="guara-native-select min-h-10 w-full min-w-0 px-2.5 text-xs font-medium"
                    >
                      <option value="">Nenhuma</option>
                      {availableOptions
                        .filter((opt) => opt.value !== primaryValue)
                        .map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                    </select>
                  </Field>

                  {route ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="self-end"
                      onClick={() => void handleSelectChange(task.key, '', '')}
                    >
                      Limpar
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

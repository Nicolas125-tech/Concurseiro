import { describe, expect, it } from 'vitest';
import {
  AiProviderFormInputSchema,
  AiQuotaSnapshotSchema,
  AiTaskRouteInputSchema,
} from './ai-config.schema';

describe('ai-config.schema', () => {
  it('valida formulario de provedor OpenAI-compatible valido e rejeita URL SSRF', () => {
    const ok = AiProviderFormInputSchema.safeParse({
      name: 'Meu OpenAI',
      kind: 'openai_compatible',
      baseUrl: 'https://api.openai.com/v1',
      models: ['gpt-4o-mini'],
      enabled: true,
      persistSecretOptIn: false,
      timeoutMs: 30_000,
    });
    expect(ok.success).toBe(true);

    const ssrf = AiProviderFormInputSchema.safeParse({
      name: 'Metadata',
      kind: 'ollama',
      baseUrl: 'http://169.254.169.254',
      models: ['llama3'],
      enabled: true,
      persistSecretOptIn: false,
      timeoutMs: 30_000,
    });
    expect(ssrf.success).toBe(false);
  });

  it('rejeita campos extras (.strict()) e impede persistencia de apiKey no registro de metadados', () => {
    const extra = AiProviderFormInputSchema.safeParse({
      name: 'Ollama',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      models: ['llama3.2'],
      enabled: true,
      persistSecretOptIn: false,
      timeoutMs: 30_000,
      apiKey: 'sk-should-be-rejected',
    });
    expect(extra.success).toBe(false);
  });

  it('valida rota por tarefa e snapshot de cotas com .strict()', () => {
    expect(
      AiTaskRouteInputSchema.safeParse({
        taskKey: 'learn_micro_lesson',
        primaryProviderId: 'p-1',
        primaryModel: 'llama3.2',
        fallbackChain: [{ providerId: 'p-2', model: 'gpt-4o-mini' }],
      }).success,
    ).toBe(true);

    expect(
      AiTaskRouteInputSchema.safeParse({
        taskKey: 'tarefa_invalida',
        primaryProviderId: 'p-1',
        primaryModel: 'llama3.2',
        fallbackChain: [],
      }).success,
    ).toBe(false);

    expect(
      AiQuotaSnapshotSchema.safeParse({
        plan: 'free',
        usedUnits: 0,
        limitUnits: 0,
        resetsAt: null,
        exhaustedBehavior: 'fallback_local_or_byok',
      }).success,
    ).toBe(true);
  });
});

import type { AiProviderConfig, AiProviderPort } from '@guara/core';
import { AnthropicAdapter } from './anthropic.adapter';
import { GeminiAdapter } from './gemini.adapter';
import type { AiAdapterOptions } from './http-utils';
import { ManagedQuotaStubAdapter } from './managed-quota-stub.adapter';
import { OllamaAdapter } from './ollama.adapter';
import { OpenAiCompatibleAdapter } from './openai-compatible.adapter';

export interface CreateAiProviderOptions extends AiAdapterOptions {
  readonly managedAdapter?: ManagedQuotaStubAdapter;
}

export function createAiProvider(
  config: Pick<AiProviderConfig, 'kind'>,
  options: CreateAiProviderOptions = {},
): AiProviderPort {
  const adapterOptions: AiAdapterOptions = {
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
    ...(options.nowMs ? { nowMs: options.nowMs } : {}),
  };

  switch (config.kind) {
    case 'managed':
      return options.managedAdapter ?? new ManagedQuotaStubAdapter();
    case 'ollama':
      return new OllamaAdapter(adapterOptions);
    case 'anthropic':
      return new AnthropicAdapter(adapterOptions);
    case 'gemini':
      return new GeminiAdapter(adapterOptions);
    case 'openai':
    case 'openrouter':
    case 'openai_compatible':
      return new OpenAiCompatibleAdapter(config.kind, adapterOptions);
  }
}

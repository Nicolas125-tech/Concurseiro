import { z } from 'zod';
import type {
  AiCompletionOptions,
  AiCompletionResult,
  AiConnectionTestInput,
  AiConnectionTestResult,
  AiProviderPort,
  AiRequest,
} from '@guara/core';
import { safeAiFetchJson, type AiAdapterOptions } from './http-utils';

const OllamaTagsSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1),
      }),
    )
    .optional(),
});

const OllamaChatSchema = z.object({
  message: z
    .object({
      content: z.string(),
    })
    .optional(),
});

export class OllamaAdapter implements AiProviderPort {
  readonly kind = 'ollama' as const;
  private readonly options: AiAdapterOptions;

  constructor(options: AiAdapterOptions = {}) {
    this.options = options;
  }

  async testConnection(input: AiConnectionTestInput): Promise<AiConnectionTestResult> {
    const res = await safeAiFetchJson({
      baseUrl: input.baseUrl,
      kind: this.kind,
      path: '/api/tags',
      method: 'GET',
      timeoutMs: input.timeoutMs,
      apiKey: input.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = OllamaTagsSchema.safeParse(res.json);
    const models = parsed.success
      ? (parsed.data.models ?? []).map((item) => item.name)
      : [];
    return {
      ok: true,
      latencyMs: res.latencyMs,
      models,
    };
  }

  async complete(
    request: AiRequest,
    options: AiCompletionOptions,
  ): Promise<AiCompletionResult> {
    const res = await safeAiFetchJson({
      baseUrl: options.baseUrl,
      kind: this.kind,
      path: '/api/chat',
      method: 'POST',
      body: {
        model: options.model,
        messages: request.messages,
        stream: false,
        ...(request.temperature !== undefined
          ? { options: { temperature: request.temperature } }
          : {}),
      },
      timeoutMs: options.timeoutMs,
      apiKey: options.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = OllamaChatSchema.safeParse(res.json);
    const text = parsed.success ? (parsed.data.message?.content ?? '') : '';
    if (text.trim().length === 0) {
      return {
        ok: false,
        code: 'PROVIDER_ERROR',
        message: 'Resposta vazia recebida do Ollama local.',
      };
    }
    return {
      ok: true,
      text,
      model: options.model,
      latencyMs: res.latencyMs,
    };
  }
}

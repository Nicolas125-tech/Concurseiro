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

const AnthropicModelsSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string().min(1),
      }),
    )
    .optional(),
});

const AnthropicMessageSchema = z.object({
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      }),
    )
    .optional(),
});

const ANTHROPIC_VERSION = '2023-06-01';

function buildAnthropicHeaders(apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'anthropic-version': ANTHROPIC_VERSION,
  };
  if (apiKey && apiKey.trim().length > 0) {
    headers['x-api-key'] = apiKey.trim();
  }
  return headers;
}

export class AnthropicAdapter implements AiProviderPort {
  readonly kind = 'anthropic' as const;
  private readonly options: AiAdapterOptions;

  constructor(options: AiAdapterOptions = {}) {
    this.options = options;
  }

  async testConnection(input: AiConnectionTestInput): Promise<AiConnectionTestResult> {
    const res = await safeAiFetchJson({
      baseUrl: input.baseUrl,
      kind: this.kind,
      path: '/models',
      method: 'GET',
      headers: buildAnthropicHeaders(input.apiKey),
      timeoutMs: input.timeoutMs,
      apiKey: input.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = AnthropicModelsSchema.safeParse(res.json);
    const models = parsed.success
      ? (parsed.data.data ?? []).map((item) => item.id).slice(0, 50)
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
    const systemPrompt = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const conversation = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'assistant' : 'user',
        content: message.content,
      }));

    const res = await safeAiFetchJson({
      baseUrl: options.baseUrl,
      kind: this.kind,
      path: '/messages',
      method: 'POST',
      headers: buildAnthropicHeaders(options.apiKey),
      body: {
        model: options.model,
        max_tokens: request.maxTokens ?? 1024,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: conversation,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      },
      timeoutMs: options.timeoutMs,
      apiKey: options.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = AnthropicMessageSchema.safeParse(res.json);
    const text = parsed.success
      ? (parsed.data.content ?? [])
          .filter((block) => block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text ?? '')
          .join('')
      : '';
    if (text.trim().length === 0) {
      return {
        ok: false,
        code: 'PROVIDER_ERROR',
        message: 'Resposta vazia recebida da Anthropic.',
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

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

export type OpenAiCompatibleKind = 'openai' | 'openrouter' | 'openai_compatible';

const OpenAiModelsSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string().min(1),
      }),
    )
    .optional(),
});

const OpenAiChatSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.string().nullable().optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

function buildAuthHeaders(apiKey: string | null): Record<string, string> {
  if (!apiKey || apiKey.trim().length === 0) {
    return {};
  }
  return { authorization: `Bearer ${apiKey.trim()}` };
}

export class OpenAiCompatibleAdapter implements AiProviderPort {
  readonly kind: OpenAiCompatibleKind;
  private readonly options: AiAdapterOptions;

  constructor(kind: OpenAiCompatibleKind = 'openai_compatible', options: AiAdapterOptions = {}) {
    this.kind = kind;
    this.options = options;
  }

  async testConnection(input: AiConnectionTestInput): Promise<AiConnectionTestResult> {
    const res = await safeAiFetchJson({
      baseUrl: input.baseUrl,
      kind: this.kind,
      path: '/models',
      method: 'GET',
      headers: buildAuthHeaders(input.apiKey),
      timeoutMs: input.timeoutMs,
      apiKey: input.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = OpenAiModelsSchema.safeParse(res.json);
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
    const res = await safeAiFetchJson({
      baseUrl: options.baseUrl,
      kind: this.kind,
      path: '/chat/completions',
      method: 'POST',
      headers: buildAuthHeaders(options.apiKey),
      body: {
        model: options.model,
        messages: request.messages,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
      },
      timeoutMs: options.timeoutMs,
      apiKey: options.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = OpenAiChatSchema.safeParse(res.json);
    const text = parsed.success ? (parsed.data.choices?.[0]?.message?.content ?? '') : '';
    if (text.trim().length === 0) {
      return {
        ok: false,
        code: 'PROVIDER_ERROR',
        message: 'Resposta vazia recebida do provedor.',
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

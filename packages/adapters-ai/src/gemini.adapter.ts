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

const GeminiModelsSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1),
      }),
    )
    .optional(),
});

const GeminiGenerateSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().optional(),
                }),
              )
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

function buildGeminiHeaders(apiKey: string | null): Record<string, string> {
  if (!apiKey || apiKey.trim().length === 0) {
    return {};
  }
  return { 'x-goog-api-key': apiKey.trim() };
}

export class GeminiAdapter implements AiProviderPort {
  readonly kind = 'gemini' as const;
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
      headers: buildGeminiHeaders(input.apiKey),
      timeoutMs: input.timeoutMs,
      apiKey: input.apiKey,
      ...(this.options.fetchFn ? { fetchFn: this.options.fetchFn } : {}),
      ...(this.options.nowMs ? { nowMs: this.options.nowMs } : {}),
    });
    if (!res.ok) {
      return res;
    }
    const parsed = GeminiModelsSchema.safeParse(res.json);
    const models = parsed.success
      ? (parsed.data.models ?? [])
          .map((item) => item.name.replace(/^models\//, ''))
          .slice(0, 50)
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
    const contents = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      }));

    const safeModel = encodeURIComponent(options.model.replace(/^models\//, ''));
    const res = await safeAiFetchJson({
      baseUrl: options.baseUrl,
      kind: this.kind,
      path: `/models/${safeModel}:generateContent`,
      method: 'POST',
      headers: buildGeminiHeaders(options.apiKey),
      body: {
        ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
        contents,
        ...(request.temperature !== undefined || request.maxTokens !== undefined
          ? {
              generationConfig: {
                ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
                ...(request.maxTokens !== undefined ? { maxOutputTokens: request.maxTokens } : {}),
              },
            }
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
    const parsed = GeminiGenerateSchema.safeParse(res.json);
    const text = parsed.success
      ? (parsed.data.candidates?.[0]?.content?.parts ?? [])
          .map((part) => part.text ?? '')
          .join('')
      : '';
    if (text.trim().length === 0) {
      return {
        ok: false,
        code: 'PROVIDER_ERROR',
        message: 'Resposta vazia recebida do Google Gemini.',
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

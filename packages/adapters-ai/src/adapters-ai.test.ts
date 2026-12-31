import { describe, expect, it, vi } from 'vitest';
import type { AiProviderConfig } from '@guara/core';
import {
  AnthropicAdapter,
  GeminiAdapter,
  ManagedQuotaStubAdapter,
  OllamaAdapter,
  OpenAiCompatibleAdapter,
  createAiProvider,
  type AiFetchFn,
} from './index';

function makeConfig(overrides: Partial<AiProviderConfig>): AiProviderConfig {
  return {
    id: overrides.id ?? 'p-1',
    accountId: 'local',
    createdAt: '2026-12-31T12:00:00.000Z',
    updatedAt: '2026-12-31T12:00:00.000Z',
    deletedAt: null,
    revision: 1,
    name: overrides.name ?? 'Provedor Teste',
    kind: overrides.kind ?? 'openai_compatible',
    baseUrl: overrides.baseUrl ?? 'https://api.openai.com/v1',
    models: overrides.models ?? ['gpt-4o-mini'],
    enabled: true,
    hasSecret: true,
    persistSecretOptIn: false,
    timeoutMs: 5_000,
    ...overrides,
  };
}

function makeResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ManagedQuotaStubAdapter', () => {
  it('retorna contrato local de cota gratuita sem executar fetch', async () => {
    const stub = new ManagedQuotaStubAdapter();
    const quota = await stub.getQuota();
    expect(quota.plan).toBe('free');
    expect(quota.limitUnits).toBe(0);
    expect(quota.exhaustedBehavior).toBe('fallback_local_or_byok');

    stub.setExhaustedBehavior('offline_no_ai');
    expect((await stub.getQuota()).exhaustedBehavior).toBe('offline_no_ai');

    const testRes = await stub.testConnection({ baseUrl: 'https://api.guara.app/v1', apiKey: null, timeoutMs: 5000 });
    expect(testRes.ok).toBe(true);

    const completeRes = await stub.complete(
      { taskKey: 'learn_micro_lesson', messages: [{ role: 'user', content: 'oi' }] },
      { baseUrl: 'https://api.guara.app/v1', apiKey: null, model: 'guara-inclusa', timeoutMs: 5000 },
    );
    expect(completeRes.ok).toBe(false);
    if (!completeRes.ok) {
      expect(completeRes.code).toBe('QUOTA_EXHAUSTED');
    }
  });
});

describe('OllamaAdapter', () => {
  it('lista modelos em /api/tags e completa em /api/chat validando loopback', async () => {
    const fetchMock = vi.fn<AiFetchFn>(async (url) => {
      if (url === 'http://127.0.0.1:11434/api/tags') {
        return makeResponse(200, { models: [{ name: 'llama3.2' }, { name: 'qwen2.5:7b' }] });
      }
      if (url === 'http://127.0.0.1:11434/api/chat') {
        return makeResponse(200, { message: { content: 'Resposta local' } });
      }
      return makeResponse(404, { error: 'not found' });
    });

    const adapter = new OllamaAdapter({ fetchFn: fetchMock });
    const testRes = await adapter.testConnection({
      baseUrl: 'http://127.0.0.1:11434/',
      apiKey: null,
      timeoutMs: 5_000,
    });
    expect(testRes.ok).toBe(true);
    if (testRes.ok) {
      expect(testRes.models).toEqual(['llama3.2', 'qwen2.5:7b']);
    }

    const completeRes = await adapter.complete(
      { taskKey: 'learn_micro_lesson', messages: [{ role: 'user', content: 'ola' }] },
      { baseUrl: 'http://127.0.0.1:11434', apiKey: null, model: 'llama3.2', timeoutMs: 5_000 },
    );
    expect(completeRes.ok).toBe(true);
    if (completeRes.ok) {
      expect(completeRes.text).toBe('Resposta local');
    }
  });

  it('bloqueia SSRF antes de chamar fetch e retorna OFFLINE em falha de rede', async () => {
    const fetchMock = vi.fn<AiFetchFn>();
    const adapter = new OllamaAdapter({ fetchFn: fetchMock });

    const ssrf = await adapter.testConnection({
      baseUrl: 'http://169.254.169.254',
      apiKey: null,
      timeoutMs: 5_000,
    });
    expect(ssrf.ok).toBe(false);
    if (!ssrf.ok) {
      expect(ssrf.code).toBe('INVALID_URL');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const offline = await adapter.testConnection({
      baseUrl: 'http://127.0.0.1:11434',
      apiKey: null,
      timeoutMs: 5_000,
    });
    expect(offline.ok).toBe(false);
    if (!offline.ok) {
      expect(offline.code).toBe('OFFLINE');
    }
  });
});

describe('OpenAiCompatibleAdapter', () => {
  it('envia Bearer header, mascara erros 401/429 e suporta timeout', async () => {
    const secret = 'sk-secret-openai-9988';
    const fetchMock = vi.fn<AiFetchFn>(async (_url, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe(`Bearer ${secret}`);
      return makeResponse(200, {
        choices: [{ message: { content: 'Conteudo gerado' } }],
      });
    });

    const adapter = new OpenAiCompatibleAdapter('openai_compatible', { fetchFn: fetchMock });
    const ok = await adapter.complete(
      { taskKey: 'explain_more', messages: [{ role: 'user', content: 'explica' }] },
      { baseUrl: 'https://api.exemplo.com/v1', apiKey: secret, model: 'modelo-x', timeoutMs: 5_000 },
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.text).toBe('Conteudo gerado');
    }

    fetchMock.mockResolvedValueOnce(
      makeResponse(401, { error: { message: `Chave invalida ${secret}` } }),
    );
    const err401 = await adapter.complete(
      { taskKey: 'explain_more', messages: [{ role: 'user', content: 'explica' }] },
      { baseUrl: 'https://api.exemplo.com/v1', apiKey: secret, model: 'modelo-x', timeoutMs: 5_000 },
    );
    expect(err401.ok).toBe(false);
    if (!err401.ok) {
      expect(err401.code).toBe('UNAUTHORIZED');
      expect(err401.message).not.toContain(secret);
    }

    fetchMock.mockResolvedValueOnce(makeResponse(429, { error: { message: 'rate limit' } }));
    const err429 = await adapter.testConnection({
      baseUrl: 'https://api.exemplo.com/v1',
      apiKey: secret,
      timeoutMs: 5_000,
    });
    expect(err429.ok).toBe(false);
    if (!err429.ok) {
      expect(err429.code).toBe('RATE_LIMITED');
    }

    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    fetchMock.mockRejectedValueOnce(abortErr);
    const errTimeout = await adapter.testConnection({
      baseUrl: 'https://api.exemplo.com/v1',
      apiKey: secret,
      timeoutMs: 5_000,
    });
    expect(errTimeout.ok).toBe(false);
    if (!errTimeout.ok) {
      expect(errTimeout.code).toBe('TIMEOUT');
    }
  });
});

describe('AnthropicAdapter e GeminiAdapter', () => {
  it('envia x-api-key em Anthropic e x-goog-api-key no header (nunca query string) em Gemini', async () => {
    const anthropicKey = 'sk-ant-1234567890';
    const anthropicFetch = vi.fn<AiFetchFn>(async (url, init) => {
      const headers = new Headers(init?.headers);
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      expect(headers.get('x-api-key')).toBe(anthropicKey);
      expect(headers.get('anthropic-version')).toBe('2023-06-01');
      return makeResponse(200, { content: [{ type: 'text', text: 'Resposta Anthropic' }] });
    });
    const anthropic = new AnthropicAdapter({ fetchFn: anthropicFetch });
    const aRes = await anthropic.complete(
      {
        taskKey: 'feynman_eval',
        messages: [
          { role: 'system', content: 'Seja objetivo.' },
          { role: 'user', content: 'Avalie meu resumo.' },
        ],
      },
      {
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: anthropicKey,
        model: 'claude-3-5-sonnet-latest',
        timeoutMs: 5_000,
      },
    );
    expect(aRes.ok).toBe(true);
    if (aRes.ok) {
      expect(aRes.text).toBe('Resposta Anthropic');
    }

    const geminiKey = 'AIzaSyTestHeaderOnly12345';
    const geminiFetch = vi.fn<AiFetchFn>(async (url, init) => {
      const headers = new Headers(init?.headers);
      expect(url).not.toContain('key=');
      expect(url).not.toContain(geminiKey);
      expect(headers.get('x-goog-api-key')).toBe(geminiKey);
      return makeResponse(200, {
        candidates: [{ content: { parts: [{ text: 'Resposta Gemini' }] } }],
      });
    });
    const gemini = new GeminiAdapter({ fetchFn: geminiFetch });
    const gRes = await gemini.complete(
      {
        taskKey: 'news_pill',
        messages: [{ role: 'user', content: 'Resuma o fato.' }],
      },
      {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: geminiKey,
        model: 'gemini-2.0-flash',
        timeoutMs: 5_000,
      },
    );
    expect(gRes.ok).toBe(true);
    if (gRes.ok) {
      expect(gRes.text).toBe('Resposta Gemini');
    }
  });
});

describe('createAiProvider', () => {
  it('resolve o adaptador correto para cada AiProviderKind', () => {
    const quota = new ManagedQuotaStubAdapter();
    expect(createAiProvider(makeConfig({ kind: 'managed' }), { managedAdapter: quota }).kind).toBe(
      'managed',
    );
    expect(createAiProvider(makeConfig({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' })).kind).toBe(
      'ollama',
    );
    expect(createAiProvider(makeConfig({ kind: 'openai' })).kind).toBe('openai');
    expect(createAiProvider(makeConfig({ kind: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' })).kind).toBe(
      'openrouter',
    );
    expect(createAiProvider(makeConfig({ kind: 'openai_compatible' })).kind).toBe('openai_compatible');
    expect(createAiProvider(makeConfig({ kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' })).kind).toBe(
      'anthropic',
    );
    expect(
      createAiProvider(
        makeConfig({ kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }),
      ).kind,
    ).toBe('gemini');
  });
});

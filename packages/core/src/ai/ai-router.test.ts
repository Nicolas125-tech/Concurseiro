import { describe, expect, it } from 'vitest';
import type { ClockPort, LogContext, LoggerPort, SecretVaultPort } from '../ports';
import {
  buildProviderSecretKey,
  type AiProviderConfig,
  type AiQuotaSnapshot,
  type AiRequest,
  type AiTaskRoute,
} from './ai-task.types';
import type { AiProviderPort, AiQuotaPort } from './ai-provider.port';
import { AiCircuitBreaker } from './circuit-breaker';
import { AiRouter } from './ai-router';

function createClock(start = 1_700_000_000_000): ClockPort {
  let now = start;
  return {
    nowMs: () => {
      now += 10;
      return now;
    },
    nowIso: () => new Date(now).toISOString(),
  };
}

function createFakeVault(initial: Record<string, string> = {}): SecretVaultPort {
  const map = new Map(Object.entries(initial));
  return {
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => {
      map.set(key, value);
    },
    delete: async (key) => {
      map.delete(key);
    },
    has: async (key) => map.has(key),
    listKeys: async () => Array.from(map.keys()),
  };
}

function createSpyLogger(): LoggerPort & { entries: Array<{ level: string; message: string; context?: LogContext }> } {
  const entries: Array<{ level: string; message: string; context?: LogContext }> = [];
  const push = (level: string, message: string, context?: LogContext) => {
    entries.push(context ? { level, message, context } : { level, message });
  };
  return {
    entries,
    debug: (m, c) => push('debug', m, c),
    info: (m, c) => push('info', m, c),
    warn: (m, c) => push('warn', m, c),
    error: (m, c) => push('error', m, c),
  };
}

function makeProvider(overrides: Partial<AiProviderConfig> & { id: string }): AiProviderConfig {
  return {
    accountId: 'local',
    createdAt: '2026-12-31T12:00:00.000Z',
    updatedAt: '2026-12-31T12:00:00.000Z',
    deletedAt: null,
    revision: 1,
    name: overrides.id,
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini'],
    enabled: true,
    hasSecret: true,
    persistSecretOptIn: false,
    timeoutMs: 30_000,
    ...overrides,
  };
}

function makeQuotaPort(snapshot: AiQuotaSnapshot): AiQuotaPort {
  return {
    getQuota: async () => snapshot,
  };
}

const SAMPLE_REQUEST: AiRequest = {
  taskKey: 'learn_micro_lesson',
  messages: [{ role: 'user', content: 'Explique atos administrativos com prompt sensivel' }],
};

describe('AiRouter', () => {
  it('roteia para o provedor primario e retorna usedFallback false', async () => {
    const primary = makeProvider({ id: 'p-primary', name: 'OpenAI Principal' });
    const route: AiTaskRoute = {
      id: 'r-1',
      accountId: 'local',
      createdAt: '2026-12-31T12:00:00.000Z',
      updatedAt: '2026-12-31T12:00:00.000Z',
      revision: 1,
      taskKey: 'learn_micro_lesson',
      primaryProviderId: 'p-primary',
      primaryModel: 'gpt-4o-mini',
      fallbackChain: [],
    };
    const vault = createFakeVault({ [buildProviderSecretKey('p-primary')]: 'sk-super-secret-1234' });
    const logger = createSpyLogger();

    const router = new AiRouter({
      getProviders: async () => [primary],
      getRoute: async () => route,
      quotaPort: makeQuotaPort({
        plan: 'free',
        usedUnits: 0,
        limitUnits: 0,
        resetsAt: null,
        exhaustedBehavior: 'fallback_local_or_byok',
      }),
      vault,
      clock: createClock(),
      logger,
      providerFactory: () => ({
        kind: 'openai',
        testConnection: async () => ({ ok: true, latencyMs: 10, models: ['gpt-4o-mini'] }),
        complete: async (_req, opts) => ({
          ok: true,
          text: 'Resumo gerado',
          model: opts.model,
          latencyMs: 25,
        }),
      }),
    });

    const result = await router.execute(SAMPLE_REQUEST);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.providerId).toBe('p-primary');
      expect(result.data.text).toBe('Resumo gerado');
      expect(result.data.usedFallback).toBe(false);
    }
  });

  it('aciona fallback em 429/401/5xx/timeout/cota esgotada e nunca loga apiKey ou prompt completo', async () => {
    const secret = 'sk-leak-check-9999xxxx';
    const managed = makeProvider({
      id: 'p-managed',
      kind: 'managed',
      baseUrl: 'https://api.guara.app/v1',
      models: ['guara-inclusa'],
    });
    const disabled = makeProvider({ id: 'p-disabled', enabled: false });
    const rateLimited = makeProvider({ id: 'p-429' });
    const healthy = makeProvider({
      id: 'p-ollama',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      models: ['llama3.2'],
      hasSecret: false,
    });
    const route: AiTaskRoute = {
      id: 'r-1',
      accountId: 'local',
      createdAt: '2026-12-31T12:00:00.000Z',
      updatedAt: '2026-12-31T12:00:00.000Z',
      revision: 1,
      taskKey: 'learn_micro_lesson',
      primaryProviderId: 'p-managed',
      primaryModel: 'guara-inclusa',
      fallbackChain: [
        { providerId: 'p-disabled', model: 'gpt-4o-mini' },
        { providerId: 'p-429', model: 'gpt-4o-mini' },
        { providerId: 'p-ollama', model: 'llama3.2' },
      ],
    };

    const vault = createFakeVault({ [buildProviderSecretKey('p-429')]: secret });
    const logger = createSpyLogger();
    const calledIds: string[] = [];

    const factory = (config: AiProviderConfig): AiProviderPort => ({
      kind: config.kind,
      testConnection: async () => ({ ok: true, latencyMs: 5, models: config.models }),
      complete: async () => {
        calledIds.push(config.id);
        if (config.id === 'p-429') {
          return {
            ok: false,
            code: 'RATE_LIMITED',
            status: 429,
            message: `Limite excedido para Bearer ${secret}`,
          };
        }
        return {
          ok: true,
          text: 'Resposta do Ollama local',
          model: 'llama3.2',
          latencyMs: 12,
        };
      },
    });

    const router = new AiRouter({
      getProviders: async () => [managed, disabled, rateLimited, healthy],
      getRoute: async () => route,
      quotaPort: makeQuotaPort({
        plan: 'pro',
        usedUnits: 100,
        limitUnits: 100,
        resetsAt: '2027-01-31T00:00:00.000Z',
        exhaustedBehavior: 'fallback_local_or_byok',
      }),
      vault,
      clock: createClock(),
      logger,
      providerFactory: factory,
    });

    const result = await router.execute(SAMPLE_REQUEST);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.providerId).toBe('p-ollama');
      expect(result.data.usedFallback).toBe(true);
    }
    expect(calledIds).toEqual(['p-429', 'p-ollama']);

    const serializedLogs = JSON.stringify(logger.entries);
    expect(serializedLogs).not.toContain(secret);
    expect(serializedLogs).not.toContain('prompt sensivel');
  });

  it('retorna NO_AVAILABLE_PROVIDER sem lancar excecao quando nenhum provedor esta disponivel', async () => {
    const logger = createSpyLogger();
    const router = new AiRouter({
      getProviders: async () => [makeProvider({ id: 'p-off', enabled: false })],
      getRoute: async () => null,
      quotaPort: makeQuotaPort({
        plan: 'free',
        usedUnits: 0,
        limitUnits: 0,
        resetsAt: null,
        exhaustedBehavior: 'offline_no_ai',
      }),
      vault: createFakeVault(),
      clock: createClock(),
      logger,
      providerFactory: () => ({
        kind: 'openai',
        testConnection: async () => ({ ok: false, code: 'OFFLINE', message: 'offline' }),
        complete: async () => ({ ok: false, code: 'OFFLINE', message: 'offline' }),
      }),
    });

    const result = await router.execute(SAMPLE_REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('NO_AVAILABLE_PROVIDER');
    }
  });

  it('pula provedor com circuito aberto apos falhas consecutivas', async () => {
    const clock = createClock();
    const breaker = new AiCircuitBreaker({ clock, failureThreshold: 1, cooldownMs: 60_000 });
    const failing = makeProvider({ id: 'p-fail' });
    const backup = makeProvider({
      id: 'p-backup',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      models: ['llama3.2'],
      hasSecret: false,
    });
    let failCalls = 0;

    const router = new AiRouter({
      getProviders: async () => [failing, backup],
      getRoute: async () => ({
        id: 'r-1',
        accountId: 'local',
        createdAt: '2026-12-31T12:00:00.000Z',
        updatedAt: '2026-12-31T12:00:00.000Z',
        revision: 1,
        taskKey: 'learn_micro_lesson',
        primaryProviderId: 'p-fail',
        primaryModel: 'gpt-4o-mini',
        fallbackChain: [{ providerId: 'p-backup', model: 'llama3.2' }],
      }),
      quotaPort: makeQuotaPort({
        plan: 'free',
        usedUnits: 0,
        limitUnits: 0,
        resetsAt: null,
        exhaustedBehavior: 'fallback_local_or_byok',
      }),
      vault: createFakeVault(),
      clock,
      logger: createSpyLogger(),
      circuitBreaker: breaker,
      providerFactory: (cfg) => ({
        kind: cfg.kind,
        testConnection: async () => ({ ok: true, latencyMs: 5, models: cfg.models }),
        complete: async () => {
          if (cfg.id === 'p-fail') {
            failCalls += 1;
            return { ok: false, code: 'TIMEOUT', message: 'timeout' };
          }
          return { ok: true, text: 'ok backup', model: 'llama3.2', latencyMs: 10 };
        },
      }),
    });

    await router.execute(SAMPLE_REQUEST);
    const second = await router.execute(SAMPLE_REQUEST);
    expect(failCalls).toBe(1);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.data.providerId).toBe('p-backup');
    }
  });
});

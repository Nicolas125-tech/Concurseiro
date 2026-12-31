import type { ClockPort, EntityId, LoggerPort, SecretVaultPort } from '../ports';
import type { AiProviderPort, AiQuotaPort } from './ai-provider.port';
import {
  buildProviderSecretKey,
  clampAiTimeoutMs,
  type AiAttemptTrace,
  type AiProviderConfig,
  type AiRequest,
  type AiRouterResult,
  type AiTaskKey,
  type AiTaskRoute,
} from './ai-task.types';
import { AiCircuitBreaker } from './circuit-breaker';
import { redactSecretsInText } from './mask-secret';
import { validateAiBaseUrl } from './url-guard';

export interface AiRouterDependencies {
  readonly getProviders: () => Promise<readonly AiProviderConfig[]>;
  readonly getRoute: (taskKey: AiTaskKey) => Promise<AiTaskRoute | null>;
  readonly quotaPort: AiQuotaPort;
  readonly vault: SecretVaultPort;
  readonly clock: ClockPort;
  readonly logger: LoggerPort;
  readonly circuitBreaker?: AiCircuitBreaker;
  readonly providerFactory: (config: AiProviderConfig) => AiProviderPort;
}

interface Candidate {
  readonly provider: AiProviderConfig;
  readonly model: string;
}

export class AiRouter {
  private readonly getProviders: () => Promise<readonly AiProviderConfig[]>;
  private readonly getRoute: (taskKey: AiTaskKey) => Promise<AiTaskRoute | null>;
  private readonly quotaPort: AiQuotaPort;
  private readonly vault: SecretVaultPort;
  private readonly logger: LoggerPort;
  private readonly circuitBreaker: AiCircuitBreaker;
  private readonly providerFactory: (config: AiProviderConfig) => AiProviderPort;

  constructor(deps: AiRouterDependencies) {
    this.getProviders = deps.getProviders;
    this.getRoute = deps.getRoute;
    this.quotaPort = deps.quotaPort;
    this.vault = deps.vault;
    this.logger = deps.logger;
    this.circuitBreaker = deps.circuitBreaker ?? new AiCircuitBreaker({ clock: deps.clock });
    this.providerFactory = deps.providerFactory;
  }

  private resolveCandidates(
    providers: readonly AiProviderConfig[],
    route: AiTaskRoute | null,
  ): Candidate[] {
    const byId = new Map<EntityId, AiProviderConfig>();
    for (const provider of providers) {
      if (provider.enabled && !provider.deletedAt) {
        byId.set(provider.id, provider);
      }
    }

    const ordered: Candidate[] = [];
    const seen = new Set<string>();
    const add = (providerId: EntityId, model: string) => {
      const provider = byId.get(providerId);
      if (!provider) {
        return;
      }
      const chosenModel = model.trim() || provider.models[0] || '';
      if (chosenModel.length === 0) {
        return;
      }
      const key = `${provider.id}::${chosenModel}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      ordered.push({ provider, model: chosenModel });
    };

    if (route) {
      add(route.primaryProviderId, route.primaryModel);
      for (const fallback of route.fallbackChain) {
        add(fallback.providerId, fallback.model);
      }
    }

    for (const provider of byId.values()) {
      const defaultModel = provider.models[0];
      if (!route && defaultModel) {
        add(provider.id, defaultModel);
      }
    }

    return ordered;
  }

  async execute(request: AiRequest): Promise<AiRouterResult> {
    const [providers, route] = await Promise.all([
      this.getProviders(),
      this.getRoute(request.taskKey),
    ]);

    const candidates = this.resolveCandidates(providers, route);
    if (candidates.length === 0) {
      return {
        ok: false,
        code: 'NO_AVAILABLE_PROVIDER',
        message:
          'Nenhum provedor de IA está ativo. Seus estudos locais continuam disponíveis normalmente.',
        attempts: [],
      };
    }

    const attempts: AiAttemptTrace[] = [];

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (!candidate) {
        continue;
      }
      const { provider, model } = candidate;

      if (!this.circuitBreaker.canAttempt(provider.id)) {
        attempts.push({ providerId: provider.id, model, code: 'CIRCUIT_OPEN' });
        this.logger.warn('ai_router_circuit_open', {
          taskKey: request.taskKey,
          providerId: provider.id,
          providerKind: provider.kind,
        });
        continue;
      }

      const urlCheck = validateAiBaseUrl(provider.baseUrl, provider.kind);
      if (!urlCheck.ok) {
        attempts.push({ providerId: provider.id, model, code: 'INVALID_URL' });
        this.logger.warn('ai_router_invalid_url', {
          taskKey: request.taskKey,
          providerId: provider.id,
          providerKind: provider.kind,
          reason: urlCheck.reason,
        });
        continue;
      }

      if (provider.kind === 'managed') {
        const quota = await this.quotaPort.getQuota();
        if (quota.limitUnits <= 0 || quota.usedUnits >= quota.limitUnits) {
          attempts.push({ providerId: provider.id, model, code: 'QUOTA_EXHAUSTED' });
          this.logger.info('ai_router_quota_exhausted', {
            taskKey: request.taskKey,
            providerId: provider.id,
            plan: quota.plan,
            exhaustedBehavior: quota.exhaustedBehavior,
          });
          if (quota.exhaustedBehavior === 'offline_no_ai') {
            return {
              ok: false,
              code: 'NO_AVAILABLE_PROVIDER',
              message:
                'A cota mensal de IA foi atingida. Seus estudos locais continuam funcionando normalmente.',
              attempts,
            };
          }
          continue;
        }
      }

      const apiKey = await this.vault.get(buildProviderSecretKey(provider.id));
      const timeoutMs = clampAiTimeoutMs(request.timeoutMs ?? provider.timeoutMs);

      try {
        const adapter = this.providerFactory(provider);
        const result = await adapter.complete(request, {
          baseUrl: urlCheck.normalizedUrl,
          apiKey,
          model,
          timeoutMs,
        });

        if (result.ok) {
          this.circuitBreaker.recordSuccess(provider.id);
          return {
            ok: true,
            data: {
              text: result.text,
              providerId: provider.id,
              providerKind: provider.kind,
              model: result.model,
              latencyMs: result.latencyMs,
              usedFallback: index > 0,
            },
          };
        }

        const safeMessage = redactSecretsInText(result.message, [apiKey]);
        this.circuitBreaker.recordFailure(provider.id);
        attempts.push({
          providerId: provider.id,
          model,
          code: result.code,
          ...(result.status !== undefined ? { status: result.status } : {}),
        });
        this.logger.warn('ai_router_attempt_failed', {
          taskKey: request.taskKey,
          providerId: provider.id,
          providerKind: provider.kind,
          code: result.code,
          ...(result.status !== undefined ? { status: result.status } : {}),
          message: safeMessage,
        });
      } catch (error) {
        const rawMessage = error instanceof Error ? error.message : 'Erro inesperado no provedor.';
        const safeMessage = redactSecretsInText(rawMessage, [apiKey]);
        this.circuitBreaker.recordFailure(provider.id);
        attempts.push({ providerId: provider.id, model, code: 'PROVIDER_ERROR' });
        this.logger.warn('ai_router_attempt_threw', {
          taskKey: request.taskKey,
          providerId: provider.id,
          providerKind: provider.kind,
          message: safeMessage,
        });
      }
    }

    return {
      ok: false,
      code: 'NO_AVAILABLE_PROVIDER',
      message:
        'Não foi possível conectar a nenhum provedor de IA agora. Você pode continuar estudando offline normalmente.',
      attempts,
    };
  }
}

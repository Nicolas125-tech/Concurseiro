import type {
  AiCompletionOptions,
  AiCompletionResult,
  AiConnectionTestInput,
  AiConnectionTestResult,
  AiProviderPort,
  AiQuotaPort,
  AiQuotaSnapshot,
  AiRequest,
  QuotaExhaustedBehavior,
} from '@guara/core';

export interface ManagedQuotaStubOptions {
  readonly initialSnapshot?: Partial<AiQuotaSnapshot>;
}

export class ManagedQuotaStubAdapter implements AiProviderPort, AiQuotaPort {
  readonly kind = 'managed' as const;
  private snapshot: AiQuotaSnapshot;

  constructor(options: ManagedQuotaStubOptions = {}) {
    this.snapshot = {
      plan: options.initialSnapshot?.plan ?? 'free',
      usedUnits: options.initialSnapshot?.usedUnits ?? 0,
      limitUnits: options.initialSnapshot?.limitUnits ?? 0,
      resetsAt: options.initialSnapshot?.resetsAt ?? null,
      exhaustedBehavior:
        options.initialSnapshot?.exhaustedBehavior ?? 'fallback_local_or_byok',
    };
  }

  setExhaustedBehavior(behavior: QuotaExhaustedBehavior): void {
    this.snapshot = {
      ...this.snapshot,
      exhaustedBehavior: behavior,
    };
  }

  setSnapshot(snapshot: AiQuotaSnapshot): void {
    this.snapshot = { ...snapshot };
  }

  async getQuota(): Promise<AiQuotaSnapshot> {
    return { ...this.snapshot };
  }

  async testConnection(_input?: AiConnectionTestInput): Promise<AiConnectionTestResult> {
    void _input;
    return {
      ok: true,
      latencyMs: 0,
      models: ['guara-inclusa'],
    };
  }

  async complete(
    _request?: AiRequest,
    _options?: AiCompletionOptions,
  ): Promise<AiCompletionResult> {
    void _request;
    void _options;
    return {
      ok: false,
      code: 'QUOTA_EXHAUSTED',
      message:
        'A IA inclusa não está disponível no modo local gratuito. Configure Ollama local ou um provedor próprio.',
    };
  }
}

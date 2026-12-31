import type { ClockPort, EntityId } from '../ports';

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface AiCircuitBreakerOptions {
  readonly clock: ClockPort;
  readonly failureThreshold?: number;
  readonly cooldownMs?: number;
}

interface ProviderCircuitEntry {
  state: CircuitState;
  consecutiveFailures: number;
  openedAtMs: number | null;
}

export class AiCircuitBreaker {
  private readonly clock: ClockPort;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly entries = new Map<EntityId, ProviderCircuitEntry>();

  constructor(options: AiCircuitBreakerOptions) {
    this.clock = options.clock;
    this.failureThreshold = Math.max(1, Math.floor(options.failureThreshold ?? 3));
    this.cooldownMs = Math.max(1_000, Math.floor(options.cooldownMs ?? 30_000));
  }

  private getOrCreate(providerId: EntityId): ProviderCircuitEntry {
    let entry = this.entries.get(providerId);
    if (!entry) {
      entry = {
        state: 'closed',
        consecutiveFailures: 0,
        openedAtMs: null,
      };
      this.entries.set(providerId, entry);
    }
    return entry;
  }

  getState(providerId: EntityId): CircuitState {
    const entry = this.getOrCreate(providerId);
    if (entry.state === 'open' && entry.openedAtMs !== null) {
      if (this.clock.nowMs() - entry.openedAtMs >= this.cooldownMs) {
        entry.state = 'half-open';
      }
    }
    return entry.state;
  }

  canAttempt(providerId: EntityId): boolean {
    return this.getState(providerId) !== 'open';
  }

  recordSuccess(providerId: EntityId): void {
    const entry = this.getOrCreate(providerId);
    entry.state = 'closed';
    entry.consecutiveFailures = 0;
    entry.openedAtMs = null;
  }

  recordFailure(providerId: EntityId): void {
    const current = this.getState(providerId);
    const entry = this.getOrCreate(providerId);
    entry.consecutiveFailures += 1;

    if (current === 'half-open' || entry.consecutiveFailures >= this.failureThreshold) {
      entry.state = 'open';
      entry.openedAtMs = this.clock.nowMs();
    }
  }

  reset(providerId?: EntityId): void {
    if (providerId) {
      this.entries.delete(providerId);
      return;
    }
    this.entries.clear();
  }
}

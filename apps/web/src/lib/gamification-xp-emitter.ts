import {
  calculateXpForSource,
  getTodayCivilDate,
  grantXpUseCase,
  type CalculateXpForSourceInput,
  type GrantXpUseCaseResult,
} from '@guara/core';
import type { ClockPort, EntityId, IdGeneratorPort, StoragePort } from '@guara/core/ports';

export const SYSTEM_GAMIFICATION_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let gmSeq = 0;
export const CRYPTO_GAMIFICATION_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    gmSeq += 1;
    return `gm-${Date.now()}-${gmSeq}`;
  },
};

export const gamificationQueryKeys = {
  all: (accountId: string) => ['gamification', accountId] as const,
  snapshot: (accountId: string, civilDate: string) =>
    ['gamification', accountId, 'snapshot', civilDate] as const,
  prefs: (accountId: string) => ['gamification', accountId, 'prefs'] as const,
};

/**
 * Emite evento append-only idempotente em xp_events sem importar Zod (mantém bundle inicial leve).
 */
export async function emitGamificationXp(params: {
  readonly storage: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId: string;
  readonly xpInput: CalculateXpForSourceInput;
  readonly idempotencyKey: string;
  readonly referenceId?: EntityId;
  readonly civilDate?: string;
}): Promise<GrantXpUseCaseResult> {
  const clock = params.clock ?? SYSTEM_GAMIFICATION_CLOCK;
  const amount = calculateXpForSource(params.xpInput);
  return grantXpUseCase({
    storage: params.storage,
    clock,
    idGenerator: params.idGenerator ?? CRYPTO_GAMIFICATION_ID_GEN,
    accountId: params.accountId,
    source: params.xpInput.source,
    amount,
    idempotencyKey: params.idempotencyKey,
    civilDate: params.civilDate ?? getTodayCivilDate(clock),
    ...(params.referenceId ? { referenceId: params.referenceId } : {}),
  });
}

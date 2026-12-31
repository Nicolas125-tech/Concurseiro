import type { EntityId, EntityRecord, IsoTimestamp } from '../ports';

export const AI_PROVIDER_KINDS = [
  'managed',
  'ollama',
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'openai_compatible',
] as const;

export type AiProviderKind = (typeof AI_PROVIDER_KINDS)[number];

export const AI_TASK_KEYS = [
  'syllabus_parse',
  'pdf_question_extract',
  'plan_generate',
  'learn_micro_lesson',
  'learn_reinforce',
  'explain_more',
  'feynman_eval',
  'news_pill',
] as const;

export type AiTaskKey = (typeof AI_TASK_KEYS)[number];

export type QuotaExhaustedBehavior = 'fallback_local_or_byok' | 'offline_no_ai';

export type AiErrorCode =
  | 'NO_AVAILABLE_PROVIDER'
  | 'INVALID_URL'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'TIMEOUT'
  | 'OFFLINE'
  | 'PROVIDER_ERROR'
  | 'CIRCUIT_OPEN';

export const DEFAULT_AI_TIMEOUT_MS = 30_000;
export const MIN_AI_TIMEOUT_MS = 5_000;
export const MAX_AI_TIMEOUT_MS = 120_000;

export const AI_SECRET_KEY_PREFIX = 'ai:provider:';

export const DEFAULT_PROVIDER_BASE_URLS: Readonly<Record<AiProviderKind, string>> = {
  managed: 'https://api.guara.app/v1',
  ollama: 'http://127.0.0.1:11434',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
  openai_compatible: '',
};

export interface AiProviderConfig extends EntityRecord {
  readonly name: string;
  readonly kind: AiProviderKind;
  readonly baseUrl: string;
  readonly models: readonly string[];
  readonly enabled: boolean;
  readonly hasSecret: boolean;
  readonly secretHint?: string;
  readonly persistSecretOptIn: boolean;
  readonly timeoutMs: number;
}

export interface AiTaskRouteFallback {
  readonly providerId: EntityId;
  readonly model: string;
}

export interface AiTaskRoute extends EntityRecord {
  readonly taskKey: AiTaskKey;
  readonly primaryProviderId: EntityId;
  readonly primaryModel: string;
  readonly fallbackChain: readonly AiTaskRouteFallback[];
}

export interface AiQuotaSnapshot {
  readonly plan: 'free' | 'pro';
  readonly usedUnits: number;
  readonly limitUnits: number;
  readonly resetsAt: IsoTimestamp | null;
  readonly exhaustedBehavior: QuotaExhaustedBehavior;
}

export interface AiMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface AiRequest {
  readonly taskKey: AiTaskKey;
  readonly messages: readonly AiMessage[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly timeoutMs?: number;
}

export interface AiResponse {
  readonly text: string;
  readonly providerId: EntityId;
  readonly providerKind: AiProviderKind;
  readonly model: string;
  readonly latencyMs: number;
  readonly usedFallback: boolean;
}

export interface AiAttemptTrace {
  readonly providerId: EntityId;
  readonly model: string;
  readonly code: AiErrorCode;
  readonly status?: number;
}

export type AiRouterResult =
  | { readonly ok: true; readonly data: AiResponse }
  | {
      readonly ok: false;
      readonly code: AiErrorCode;
      readonly message: string;
      readonly attempts: readonly AiAttemptTrace[];
    };

export function buildProviderSecretKey(providerId: EntityId): string {
  return `${AI_SECRET_KEY_PREFIX}${providerId}:apiKey`;
}

export function clampAiTimeoutMs(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_AI_TIMEOUT_MS;
  }
  return Math.min(MAX_AI_TIMEOUT_MS, Math.max(MIN_AI_TIMEOUT_MS, Math.round(value)));
}

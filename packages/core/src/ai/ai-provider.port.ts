import type {
  AiErrorCode,
  AiProviderKind,
  AiQuotaSnapshot,
  AiRequest,
} from './ai-task.types';

export interface AiConnectionTestInput {
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly timeoutMs: number;
}

export type AiConnectionTestResult =
  | {
      readonly ok: true;
      readonly latencyMs: number;
      readonly models: readonly string[];
    }
  | {
      readonly ok: false;
      readonly code: AiErrorCode;
      readonly message: string;
      readonly status?: number;
    };

export interface AiCompletionOptions {
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly model: string;
  readonly timeoutMs: number;
}

export type AiCompletionResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly model: string;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly code: AiErrorCode;
      readonly message: string;
      readonly status?: number;
    };

export interface AiProviderPort {
  readonly kind: AiProviderKind;
  testConnection(input: AiConnectionTestInput): Promise<AiConnectionTestResult>;
  complete(request: AiRequest, options: AiCompletionOptions): Promise<AiCompletionResult>;
}

export interface AiQuotaPort {
  getQuota(): Promise<AiQuotaSnapshot>;
}

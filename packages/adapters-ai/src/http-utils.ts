import {
  clampAiTimeoutMs,
  redactSecretsInText,
  validateAiBaseUrl,
  type AiErrorCode,
  type AiProviderKind,
} from '@guara/core';

export type AiFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface AiAdapterOptions {
  readonly fetchFn?: AiFetchFn;
  readonly nowMs?: () => number;
}

export type SafeFetchResult =
  | {
      readonly ok: true;
      readonly json: unknown;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly code: AiErrorCode;
      readonly message: string;
      readonly status?: number;
    };

function defaultFetch(): AiFetchFn {
  return (input, init) => globalThis.fetch(input, init);
}

function mapHttpStatusToErrorCode(status: number): AiErrorCode {
  if (status === 401 || status === 403) {
    return 'UNAUTHORIZED';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  return 'PROVIDER_ERROR';
}

function defaultStatusMessage(status: number): string {
  if (status === 401 || status === 403) {
    return 'Chave API inválida ou sem permissão para este provedor.';
  }
  if (status === 429) {
    return 'Limite de requisições atingido neste provedor. Tente novamente em instantes.';
  }
  if (status >= 500) {
    return `O provedor retornou erro temporário (HTTP ${status}).`;
  }
  return `O provedor recusou a requisição (HTTP ${status}).`;
}

function extractErrorDetail(body: unknown): string | null {
  if (body === null || typeof body !== 'object') {
    return null;
  }
  const record = body as Record<string, unknown>;
  if (typeof record.error === 'string' && record.error.trim().length > 0) {
    return record.error.trim();
  }
  if (record.error !== null && typeof record.error === 'object') {
    const nested = record.error as Record<string, unknown>;
    if (typeof nested.message === 'string' && nested.message.trim().length > 0) {
      return nested.message.trim();
    }
  }
  if (typeof record.message === 'string' && record.message.trim().length > 0) {
    return record.message.trim();
  }
  return null;
}

export async function safeAiFetchJson(params: {
  readonly baseUrl: string;
  readonly kind: AiProviderKind;
  readonly path: string;
  readonly method: 'GET' | 'POST';
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
  readonly timeoutMs: number;
  readonly apiKey?: string | null;
  readonly fetchFn?: AiFetchFn;
  readonly nowMs?: () => number;
}): Promise<SafeFetchResult> {
  const urlCheck = validateAiBaseUrl(params.baseUrl, params.kind);
  if (!urlCheck.ok) {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: urlCheck.reason,
    };
  }

  const normalizedPath = params.path.startsWith('/') ? params.path : `/${params.path}`;
  const fullUrl = `${urlCheck.normalizedUrl}${normalizedPath}`;
  const fetchImpl = params.fetchFn ?? defaultFetch();
  const now = params.nowMs ?? (() => Date.now());
  const timeoutMs = clampAiTimeoutMs(params.timeoutMs);
  const secrets = [params.apiKey];

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = now();

  try {
    const init: RequestInit = {
      method: params.method,
      headers: {
        accept: 'application/json',
        ...(params.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(params.headers ?? {}),
      },
      signal: controller.signal,
      ...(params.body !== undefined ? { body: JSON.stringify(params.body) } : {}),
    };

    const response = await fetchImpl(fullUrl, init);
    const latencyMs = Math.max(0, now() - startedAt);
    let parsedJson: unknown = null;
    try {
      parsedJson = await response.json();
    } catch {
      parsedJson = null;
    }

    if (!response.ok) {
      const detail = extractErrorDetail(parsedJson);
      const rawMessage = detail
        ? `${defaultStatusMessage(response.status)} Detalhe: ${detail}`
        : defaultStatusMessage(response.status);
      return {
        ok: false,
        code: mapHttpStatusToErrorCode(response.status),
        status: response.status,
        message: redactSecretsInText(rawMessage, secrets),
      };
    }

    return {
      ok: true,
      json: parsedJson,
      latencyMs,
    };
  } catch (error) {
    const isAbort =
      error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError');
    if (isAbort) {
      return {
        ok: false,
        code: 'TIMEOUT',
        message: 'Tempo limite esgotado ao aguardar resposta do provedor.',
      };
    }
    return {
      ok: false,
      code: 'OFFLINE',
      message:
        params.kind === 'ollama'
          ? 'Ollama local não respondeu. Verifique se o serviço está aberto neste computador.'
          : 'Falha de conexão com o provedor. Verifique sua internet ou o endereço informado.',
    };
  } finally {
    clearTimeout(timerId);
  }
}

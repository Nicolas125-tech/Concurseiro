export const SW_CACHE_NAME = 'guara-static-v1';

export const ALLOWED_STATIC_DESTINATIONS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'font',
  'image',
]);

export type SwCacheStrategy = 'network-only' | 'cache-first' | 'stale-while-revalidate';

export interface SwRequestDescriptor {
  readonly url: string;
  readonly method: string;
  readonly destination: string;
  readonly origin: string;
  readonly hasAuthorizationHeader?: boolean;
}

export interface SwResponseDescriptor {
  readonly ok: boolean;
  readonly type: string;
  readonly headers?: Readonly<Record<string, string>>;
}

const SENSITIVE_QUERY_KEYS: ReadonlySet<string> = new Set([
  'token',
  'access_token',
  'refresh_token',
  'apikey',
  'api_key',
  'code',
  'otp',
  'session',
]);

function hasSensitiveQueryParam(parsedUrl: URL): boolean {
  for (const key of parsedUrl.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isApiOrAuthPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return lower === '/api' || lower.startsWith('/api/') || lower.includes('/auth/');
}

export function classifySwRequest(request: SwRequestDescriptor): SwCacheStrategy {
  if (request.method.toUpperCase() !== 'GET') {
    return 'network-only';
  }
  if (request.hasAuthorizationHeader === true) {
    return 'network-only';
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(request.url, request.origin);
  } catch {
    return 'network-only';
  }

  if (parsedUrl.origin !== request.origin) {
    return 'network-only';
  }
  if (isApiOrAuthPath(parsedUrl.pathname) || hasSensitiveQueryParam(parsedUrl)) {
    return 'network-only';
  }
  if (!ALLOWED_STATIC_DESTINATIONS.has(request.destination)) {
    return 'network-only';
  }

  if (request.destination === 'font' || parsedUrl.pathname.toLowerCase().endsWith('.woff2')) {
    return 'cache-first';
  }

  return 'stale-while-revalidate';
}

function getHeaderCaseInsensitive(
  headers: Readonly<Record<string, string>> | undefined,
  name: string,
): string | null {
  if (!headers) {
    return null;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return null;
}

export function shouldCacheResponse(
  request: SwRequestDescriptor,
  response: SwResponseDescriptor,
): boolean {
  if (classifySwRequest(request) === 'network-only') {
    return false;
  }
  if (!response.ok || response.type !== 'basic') {
    return false;
  }

  const cacheControl = (getHeaderCaseInsensitive(response.headers, 'cache-control') ?? '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }

  if (getHeaderCaseInsensitive(response.headers, 'set-cookie') !== null) {
    return false;
  }

  return true;
}

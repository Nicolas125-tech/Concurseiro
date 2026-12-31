const SUSPICIOUS_SECRET_KEY_REGEX =
  /(api[_-]?key|token|secret|password|senha|recovery[_-]?code|authorization|bearer|credential|private[_-]?key)/i;

export function findSecretKeysInValue(value: unknown, currentPath = ''): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findSecretKeysInValue(value[i], `${currentPath}[${i}]`));
    }
    return hits;
  }

  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      if (SUSPICIOUS_SECRET_KEY_REGEX.test(key)) {
        hits.push(nextPath);
      }
      hits.push(...findSecretKeysInValue(nested, nextPath));
    }
  }

  return hits;
}

export function stripSecretKeysDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretKeysDeep(item)) as unknown as T;
  }

  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (nested === undefined || SUSPICIOUS_SECRET_KEY_REGEX.test(key)) {
        continue;
      }
      cleaned[key] = stripSecretKeysDeep(nested);
    }
    return cleaned as T;
  }

  return value;
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item === undefined ? null : normalizeForCanonicalJson(item),
    );
  }

  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = normalizeForCanonicalJson(entry);
      }
    }
    return sorted;
  }

  return value;
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(normalizeForCanonicalJson(value));
}

interface WebCryptoLike {
  readonly subtle?: {
    digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
  };
}

interface TextEncoderLike {
  encode(input: string): Uint8Array;
}

interface TextEncoderConstructorLike {
  new (): TextEncoderLike;
}

function getRuntimeGlobals(): {
  readonly crypto?: WebCryptoLike;
  readonly TextEncoder?: TextEncoderConstructorLike;
} {
  return globalThis as unknown as {
    readonly crypto?: WebCryptoLike;
    readonly TextEncoder?: TextEncoderConstructorLike;
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const runtime = getRuntimeGlobals();
  const subtle = runtime.crypto?.subtle;
  const Encoder = runtime.TextEncoder;
  if (!subtle || !Encoder) {
    throw new Error('Verificação SHA-256 indisponível neste ambiente.');
  }
  const encoded = new Encoder().encode(text);
  const digest = await subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

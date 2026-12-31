const MASK_PREFIX = '••••';

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length < 4) {
    return MASK_PREFIX;
  }
  return `${MASK_PREFIX}${trimmed.slice(-4)}`;
}

const TOKEN_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bAIza[0-9A-Za-z_-]{10,}\b/g,
  /\b(x-api-key|x-goog-api-key|authorization)\s*:\s*[^\s,;]+/gi,
];

export function redactSecretsInText(
  input: string,
  knownSecrets: readonly (string | null | undefined)[] = [],
): string {
  let output = input;

  for (const secret of knownSecrets) {
    if (!secret) {
      continue;
    }
    const trimmed = secret.trim();
    if (trimmed.length > 0 && output.includes(trimmed)) {
      output = output.split(trimmed).join('[REDACTED]');
    }
  }

  for (const pattern of TOKEN_PATTERNS) {
    output = output.replace(pattern, (match) => {
      if (/^Bearer\s+/i.test(match)) {
        return 'Bearer [REDACTED]';
      }
      const colonIdx = match.indexOf(':');
      if (colonIdx !== -1) {
        return `${match.slice(0, colonIdx)}: [REDACTED]`;
      }
      return '[REDACTED]';
    });
  }

  return output;
}

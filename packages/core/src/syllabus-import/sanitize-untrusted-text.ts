export const UNTRUSTED_SYLLABUS_OPEN_TAG = '<edital_nao_confiavel>';
export const UNTRUSTED_SYLLABUS_CLOSE_TAG = '</edital_nao_confiavel>';
export const DEFAULT_MAX_UNTRUSTED_CHARS = 24_000;

const EMBEDDED_TAG_REGEX = /<\s*\/?\s*edital_nao_confiavel\s*>/gi;

export function isControlCharCode(code: number): boolean {
  return (
    (code >= 0x00 && code <= 0x08) ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    code === 0x7f
  );
}

export function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (isControlCharCode(value.charCodeAt(i))) {
      return true;
    }
  }
  return false;
}

export function stripControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (isControlCharCode(code)) {
      continue;
    }
    if (code === 0x0d) {
      if (raw.charCodeAt(i + 1) === 0x0a) {
        i += 1;
      }
      out += '\n';
      continue;
    }
    out += raw[i] ?? '';
  }
  return out;
}

export interface SanitizeUntrustedOptions {
  readonly maxChars?: number;
  readonly wrapDelimiters?: boolean;
}

export function sanitizeUntrustedText(
  raw: string,
  options: SanitizeUntrustedOptions = {},
): string {
  const maxChars = options.maxChars ?? DEFAULT_MAX_UNTRUSTED_CHARS;
  const wrapDelimiters = options.wrapDelimiters ?? true;

  const cleaned = stripControlChars(raw)
    .replace(EMBEDDED_TAG_REGEX, '[tag-removida]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const truncated = maxChars > 0 ? cleaned.slice(0, maxChars).trim() : '';

  if (!wrapDelimiters) {
    return truncated;
  }

  return `${UNTRUSTED_SYLLABUS_OPEN_TAG}\n${truncated}\n${UNTRUSTED_SYLLABUS_CLOSE_TAG}`;
}

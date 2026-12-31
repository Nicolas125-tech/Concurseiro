import type { AiProviderKind } from './ai-task.types';

export type AiBaseUrlValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string }
  | { readonly ok: false; readonly reason: string };

const LOOPBACK_ALLOWED_KINDS: ReadonlySet<AiProviderKind> = new Set([
  'ollama',
  'openai_compatible',
]);

const WHITESPACE_REGEX = /\s/;
const IPV4_OCTET_REGEX = /^(?:0|[1-9]\d{0,2})$/;
const OBFUSCATED_NUMBER_HOST_REGEX = /^(?:0x[0-9a-f]+|\d+)$/i;
const OCTAL_IPV4_REGEX = /^0\d+(?:\.\d+){1,3}$/;
const SHORT_IPV4_REGEX = /^\d+(?:\.\d+){0,2}$/;

function hasControlOrSpace(value: string): boolean {
  if (WHITESPACE_REGEX.test(value)) {
    return true;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isBlockedIpv4Tuple(a: number, b: number, c: number, d: number, allowExactLoopback: boolean): boolean {
  if ([a, b, c, d].some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  if (a === 0) {
    return true; // 0.0.0.0/8
  }
  if (a === 10) {
    return true; // RFC 1918
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true; // CGNAT 100.64.0.0/10
  }
  if (a === 127) {
    return !(allowExactLoopback && b === 0 && c === 0 && d === 1);
  }
  if (a === 169 && b === 254) {
    return true; // link-local e metadata cloud
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true; // RFC 1918
  }
  if (a === 192 && b === 168) {
    return true; // RFC 1918
  }
  if (a >= 224) {
    return true; // multicast e reservado
  }
  return false;
}

function parseStrictIpv4(host: string): readonly [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return null;
  }
  for (const part of parts) {
    if (!IPV4_OCTET_REGEX.test(part)) {
      return null;
    }
  }
  const [a, b, c, d] = parts.map((p) => Number(p));
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return null;
  }
  return [a, b, c, d];
}

function isBlockedIpv6Literal(inner: string): boolean {
  const lower = inner.toLowerCase();
  if (lower === '::' || lower === '::1') {
    return true;
  }
  if (/^::ffff:/i.test(lower)) {
    const tail = lower.slice('::ffff:'.length);
    const mappedV4 = parseStrictIpv4(tail);
    if (mappedV4) {
      return isBlockedIpv4Tuple(mappedV4[0], mappedV4[1], mappedV4[2], mappedV4[3], false);
    }
    return true;
  }
  if (/^fc|^fd/.test(lower)) {
    return true; // ULA fc00::/7
  }
  if (/^fe[89ab]/.test(lower)) {
    return true; // link-local fe80::/10
  }
  if (/^ff/.test(lower)) {
    return true; // multicast
  }
  return true; // bloqueia literais IPv6 diretos para evitar bypass de SSRF
}

function isValidPort(portStr: string): boolean {
  if (!/^\d+$/.test(portStr)) {
    return false;
  }
  const port = Number(portStr);
  return port >= 1 && port <= 65_535;
}

function isValidDomainName(host: string): boolean {
  if (host.length === 0 || host.length > 253) {
    return false;
  }
  const labels = host.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) {
      return false;
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      return false;
    }
  }
  return true;
}

export function validateAiBaseUrl(
  rawUrl: string,
  kind: AiProviderKind,
): AiBaseUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'Informe o endereço do provedor.' };
  }
  if (hasControlOrSpace(trimmed)) {
    return { ok: false, reason: 'O endereço não pode conter espaços ou caracteres de controle.' };
  }
  if (trimmed.includes('\\')) {
    return { ok: false, reason: 'O endereço contém caracteres inválidos.' };
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed);
  if (!schemeMatch?.[1]) {
    return { ok: false, reason: 'Use um endereço completo iniciando com https:// (ou http:// local permitido).' };
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    return { ok: false, reason: 'Protocolo não permitido. Use apenas https:// ou http:// local autorizado.' };
  }

  const rest = trimmed.slice(schemeMatch[0].length);
  const pathStartIndex = rest.search(/[/?#]/);
  const authority = pathStartIndex === -1 ? rest : rest.slice(0, pathStartIndex);
  const tail = pathStartIndex === -1 ? '' : rest.slice(pathStartIndex);

  if (authority.length === 0) {
    return { ok: false, reason: 'Endereço sem domínio ou host válido.' };
  }
  if (authority.includes('@')) {
    return { ok: false, reason: 'Credenciais no endereço (user:pass@) não são permitidas.' };
  }
  if (tail.includes('?') || tail.includes('#')) {
    return { ok: false, reason: 'Não inclua parâmetros de consulta (?) ou âncora (#) na URL base.' };
  }
  if (tail.includes('..')) {
    return { ok: false, reason: 'Caminho inválido na URL base.' };
  }

  let hostRaw: string;
  let portRaw = '';

  if (authority.startsWith('[')) {
    const closeBracket = authority.indexOf(']');
    if (closeBracket === -1) {
      return { ok: false, reason: 'Endereço IPv6 malformado.' };
    }
    const ipv6Inner = authority.slice(1, closeBracket);
    const afterBracket = authority.slice(closeBracket + 1);
    if (afterBracket.length > 0) {
      if (!afterBracket.startsWith(':') || !isValidPort(afterBracket.slice(1))) {
        return { ok: false, reason: 'Porta inválida no endereço.' };
      }
      portRaw = afterBracket.slice(1);
    }
    if (isBlockedIpv6Literal(ipv6Inner)) {
      return { ok: false, reason: 'Endereços IPv6 literais ou privados não são permitidos.' };
    }
    hostRaw = `[${ipv6Inner.toLowerCase()}]`;
  } else {
    const colonIdx = authority.lastIndexOf(':');
    if (colonIdx !== -1) {
      if (authority.indexOf(':') !== colonIdx) {
        return { ok: false, reason: 'Endereço ou porta malformados.' };
      }
      hostRaw = authority.slice(0, colonIdx).toLowerCase();
      portRaw = authority.slice(colonIdx + 1);
      if (!isValidPort(portRaw)) {
        return { ok: false, reason: 'Porta inválida no endereço.' };
      }
    } else {
      hostRaw = authority.toLowerCase();
    }
  }

  const normalizedHost = hostRaw.endsWith('.') ? hostRaw.slice(0, -1) : hostRaw;
  if (normalizedHost.length === 0) {
    return { ok: false, reason: 'Host inválido no endereço.' };
  }

  const allowLoopback = LOOPBACK_ALLOWED_KINDS.has(kind);
  const isLoopback = normalizedHost === 'localhost' || normalizedHost === '127.0.0.1';

  if (scheme === 'http') {
    if (!allowLoopback || !isLoopback) {
      return {
        ok: false,
        reason: allowLoopback
          ? 'HTTP sem criptografia só é permitido para http://127.0.0.1 ou http://localhost.'
          : 'Este provedor exige conexão segura com https://.',
      };
    }
  } else if (isLoopback && !allowLoopback) {
    return {
      ok: false,
      reason: 'Use Ollama local ou Provedor OpenAI-compatible para endereços locais.',
    };
  }

  if (!isLoopback) {
    if (
      normalizedHost === 'metadata.google.internal' ||
      normalizedHost === 'metadata.goog' ||
      normalizedHost.endsWith('.local') ||
      normalizedHost.endsWith('.internal')
    ) {
      return { ok: false, reason: 'Endereços internos ou de metadados não são permitidos.' };
    }

    if (
      OBFUSCATED_NUMBER_HOST_REGEX.test(normalizedHost) ||
      OCTAL_IPV4_REGEX.test(normalizedHost) ||
      SHORT_IPV4_REGEX.test(normalizedHost)
    ) {
      return { ok: false, reason: 'Endereços numéricos ofuscados ou privados não são permitidos.' };
    }

    const ipv4 = parseStrictIpv4(normalizedHost);
    if (ipv4) {
      if (isBlockedIpv4Tuple(ipv4[0], ipv4[1], ipv4[2], ipv4[3], false)) {
        return { ok: false, reason: 'Endereços IP privados, locais ou de metadados são bloqueados.' };
      }
    } else if (!normalizedHost.includes('.') || !isValidDomainName(normalizedHost)) {
      return { ok: false, reason: 'Informe um domínio público válido (ex.: api.openai.com).' };
    }
  }

  const normalizedPath = tail.replace(/\/+$/, '');
  const portSegment = portRaw ? `:${portRaw}` : '';
  return {
    ok: true,
    normalizedUrl: `${scheme}://${normalizedHost}${portSegment}${normalizedPath}`,
  };
}

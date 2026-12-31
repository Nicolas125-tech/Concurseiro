import { describe, expect, it } from 'vitest';
import { validateAiBaseUrl } from './url-guard';

describe('validateAiBaseUrl', () => {
  it('aceita endpoints locais loopback para ollama e openai_compatible', () => {
    expect(validateAiBaseUrl('http://127.0.0.1:11434', 'ollama')).toEqual({
      ok: true,
      normalizedUrl: 'http://127.0.0.1:11434',
    });
    expect(validateAiBaseUrl('http://localhost:11434/', 'ollama')).toEqual({
      ok: true,
      normalizedUrl: 'http://localhost:11434',
    });
    expect(validateAiBaseUrl('http://127.0.0.1:8080/v1/', 'openai_compatible')).toEqual({
      ok: true,
      normalizedUrl: 'http://127.0.0.1:8080/v1',
    });
    expect(validateAiBaseUrl('http://localhost:1234/v1', 'openai_compatible')).toEqual({
      ok: true,
      normalizedUrl: 'http://localhost:1234/v1',
    });
  });

  it('aceita endpoints externos HTTPS validos', () => {
    expect(validateAiBaseUrl('https://api.openai.com/v1', 'openai')).toEqual({
      ok: true,
      normalizedUrl: 'https://api.openai.com/v1',
    });
    expect(validateAiBaseUrl('https://api.anthropic.com/v1/', 'anthropic')).toEqual({
      ok: true,
      normalizedUrl: 'https://api.anthropic.com/v1',
    });
    expect(
      validateAiBaseUrl('https://generativelanguage.googleapis.com/v1beta', 'gemini'),
    ).toEqual({
      ok: true,
      normalizedUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    expect(validateAiBaseUrl('https://openrouter.ai/api/v1', 'openrouter')).toEqual({
      ok: true,
      normalizedUrl: 'https://openrouter.ai/api/v1',
    });
    expect(validateAiBaseUrl('https://ia.meu-servidor.com.br/v1', 'ollama')).toEqual({
      ok: true,
      normalizedUrl: 'https://ia.meu-servidor.com.br/v1',
    });
  });

  it('rejeita http externo e loopback em provedores exclusivamente remotos', () => {
    expect(validateAiBaseUrl('http://api.openai.com/v1', 'openai').ok).toBe(false);
    expect(validateAiBaseUrl('http://api.anthropic.com/v1', 'anthropic').ok).toBe(false);
    expect(validateAiBaseUrl('http://127.0.0.1:11434', 'openai').ok).toBe(false);
    expect(validateAiBaseUrl('http://localhost:11434', 'gemini').ok).toBe(false);
  });

  it('bloqueia SSRF, faixas privadas RFC 1918, metadata cloud e 0.0.0.0', () => {
    const blocked = [
      'http://169.254.169.254',
      'https://169.254.169.254/latest/meta-data',
      'http://192.168.1.10:11434',
      'https://192.168.0.1/v1',
      'http://10.0.0.5:11434',
      'https://172.16.0.1/v1',
      'https://172.31.255.254/v1',
      'http://0.0.0.0:11434',
      'https://100.64.0.1/v1',
      'https://[::1]/v1',
      'https://[fe80::1]/v1',
      'https://[fc00::1]/v1',
      'https://[fd12:3456::1]/v1',
      'https://[::ffff:169.254.169.254]/v1',
      'https://[::ffff:192.168.1.1]/v1',
      'https://2852039166/latest/meta-data',
      'https://0x7f000001/v1',
      'https://0177.0.0.1/v1',
      'https://metadata.google.internal/computeMetadata/v1',
      'https://servico.local/v1',
    ];
    for (const url of blocked) {
      expect(validateAiBaseUrl(url, 'ollama').ok, `Deveria bloquear ${url}`).toBe(false);
      expect(validateAiBaseUrl(url, 'openai_compatible').ok, `Deveria bloquear ${url}`).toBe(false);
    }
  });

  it('bloqueia esquemas perigosos, userinfo, query string, fragment e path traversal', () => {
    const invalid = [
      '',
      '   ',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/plain;base64,SGVsbG8=',
      'ftp://api.openai.com/v1',
      'https://user:pass@api.openai.com/v1',
      'https://token@api.openai.com/v1',
      'https://api.openai.com/v1?key=abc',
      'https://api.openai.com/v1#frag',
      'https://api.openai.com/v1/../admin',
      'https://api.openai.com:99999/v1',
      'https://api.openai.com\\@evil.com',
    ];
    for (const url of invalid) {
      expect(validateAiBaseUrl(url, 'openai').ok, `Deveria rejeitar ${url}`).toBe(false);
    }
  });
});

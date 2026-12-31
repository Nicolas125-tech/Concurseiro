import { describe, expect, it } from 'vitest';
import { maskApiKey, redactSecretsInText } from './mask-secret';

describe('maskApiKey', () => {
  it('retorna somente os 4 ultimos caracteres mascarados para chaves longas', () => {
    expect(maskApiKey('sk-proj-1234567890abcd')).toBe('••••abcd');
    expect(maskApiKey('  1234  ')).toBe('••••1234');
  });

  it('nao expoe nenhum caractere quando a chave tem menos de 4 caracteres', () => {
    expect(maskApiKey('abc')).toBe('••••');
    expect(maskApiKey('a')).toBe('••••');
    expect(maskApiKey('')).toBe('••••');
  });
});

describe('redactSecretsInText', () => {
  it('substitui segredos conhecidos e cabecalhos Bearer ou chaves conhecidas', () => {
    const raw =
      'Falha ao chamar API com Bearer my-secret-token-123 e chave sk-abc123456789xyz e AIzaSyExampleKey12345';
    const redacted = redactSecretsInText(raw, ['my-secret-token-123']);
    expect(redacted).not.toContain('my-secret-token-123');
    expect(redacted).not.toContain('sk-abc123456789xyz');
    expect(redacted).not.toContain('AIzaSyExampleKey12345');
    expect(redacted).toContain('[REDACTED]');
  });
});

import { describe, expect, it } from 'vitest';
import { findForbiddenTerms } from './check-forbidden-ui.mjs';

const FORBIDDEN_SAMPLES = [
  'OpenBot',
  'Mimo',
  'Duolingo',
  'Brilliant',
  'Khan Academy',
  'Quizlet',
  'Grifo Quest',
  'Onda 1',
  'Onda 2',
  'Onda 3',
  'sandbox',
  'BYOK',
  'REQ-01',
  'AC-88',
  'NIC-53',
  'protótipo',
  'demonstração',
  'amostra',
  'simular',
];

describe('check-forbidden-ui', () => {
  it('detecta cada termo proibido em fixtures negativas', () => {
    for (const term of FORBIDDEN_SAMPLES) {
      const content = `<p>Texto visível contendo ${term} no cartão.</p>`;
      const matches = findForbiddenTerms(content, 'fixture.tsx');
      expect(matches.length, `Deveria detectar "${term}"`).toBeGreaterThan(0);
    }
  });

  it('aprova fixtures limpas em português de produto', () => {
    const clean = `
      export function SampleView() {
        return (
          <section>
            <h1>Guará</h1>
            <p>Simulado Padrão com questões reais e revisão ativa.</p>
            <p>React e macaron não acionam falsos positivos.</p>
          </section>
        );
      }
    `;
    expect(findForbiddenTerms(clean, 'clean.tsx')).toEqual([]);
  });

  it('captura variações de maiúsculas e minúsculas', () => {
    const matches = findForbiddenTerms('modo BYOK e byok com onda 1', 'case.tsx');
    expect(matches.length).toBeGreaterThanOrEqual(3);
  });
});

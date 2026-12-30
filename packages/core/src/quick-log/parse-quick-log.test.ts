import { describe, expect, it } from 'vitest';
import { parseQuickLog } from './parse-quick-log';

describe('parseQuickLog', () => {
  it('faz parse válido sem banca opcional', () => {
    const result = parseQuickLog('30 22 adm');
    expect(result).toEqual({
      ok: true,
      value: {
        totalQuestions: 30,
        correctQuestions: 22,
        subjectQuery: 'adm',
      },
    });
  });

  it('faz parse válido com banca opcional', () => {
    const result = parseQuickLog('30 22 adm cebraspe');
    expect(result).toEqual({
      ok: true,
      value: {
        totalQuestions: 30,
        correctQuestions: 22,
        subjectQuery: 'adm',
        board: 'cebraspe',
      },
    });
  });

  it('aceita múltiplos espaços extras e banca composta', () => {
    const result = parseQuickLog('  15   15   portugues   fgv   rio  ');
    expect(result).toEqual({
      ok: true,
      value: {
        totalQuestions: 15,
        correctQuestions: 15,
        subjectQuery: 'portugues',
        board: 'fgv rio',
      },
    });
  });

  it('aceita zero acertos quando total é positivo', () => {
    const result = parseQuickLog('10 0 rlm');
    expect(result).toEqual({
      ok: true,
      value: {
        totalQuestions: 10,
        correctQuestions: 0,
        subjectQuery: 'rlm',
      },
    });
  });

  it('rejeita entrada vazia ou apenas espaços', () => {
    const result = parseQuickLog('   ');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/total|quest/i);
    }
  });

  it('rejeita entrada sem matéria', () => {
    const result = parseQuickLog('30 22');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/matéria/i);
    }
  });

  it('rejeita acertos maiores que o total', () => {
    const result = parseQuickLog('20 25 adm');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/maior que o total/i);
    }
  });

  it('rejeita total zero ou negativo', () => {
    expect(parseQuickLog('0 0 adm').ok).toBe(false);
    expect(parseQuickLog('-10 5 adm').ok).toBe(false);
  });

  it('rejeita acertos negativos', () => {
    const result = parseQuickLog('10 -2 adm');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/negativo/i);
    }
  });

  it('rejeita valores decimais ou não inteiros', () => {
    expect(parseQuickLog('10.5 5 adm').ok).toBe(false);
    expect(parseQuickLog('dez 5 adm').ok).toBe(false);
    expect(parseQuickLog('10 5.2 adm').ok).toBe(false);
  });
});

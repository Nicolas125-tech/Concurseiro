import { describe, expect, it } from 'vitest';
import { exportStudyHistoryCsv, sanitizeCsvCell } from './csv-export';

describe('csv-export', () => {
  it('neutraliza fórmulas iniciadas por =, +, -, @, tab e carriage return', () => {
    expect(sanitizeCsvCell("=cmd|'/C calc'!A0")).toBe(`"'=cmd|'/C calc'!A0"`);
    expect(sanitizeCsvCell('+1')).toBe(`"'+1"`);
    expect(sanitizeCsvCell('-1')).toBe(`"'-1"`);
    expect(sanitizeCsvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(sanitizeCsvCell('\t=1+1')).toBe(`"'\t=1+1"`);
    expect(sanitizeCsvCell('\r=1+1')).toBe(`"'\r=1+1"`);
  });

  it('escapa aspas duplas e lida com valores nulos/indefinidos/numéricos', () => {
    expect(sanitizeCsvCell('Direito "Constitucional"')).toBe('"Direito ""Constitucional"""');
    expect(sanitizeCsvCell(null)).toBe('""');
    expect(sanitizeCsvCell(undefined)).toBe('""');
    expect(sanitizeCsvCell(42)).toBe('"42"');
  });

  it('serializa histórico de sessões em CSV seguro', () => {
    const csv = exportStudyHistoryCsv([
      {
        id: 'sess-1',
        accountId: 'local',
        createdAt: '2026-12-31T14:00:00.000Z',
        updatedAt: '2026-12-31T14:00:00.000Z',
        deletedAt: null,
        revision: 1,
        startedAt: '2026-12-31T14:00:00.000Z',
        idempotencyKey: 'quick-log:sess-1',
        totalQuestions: 20,
        correctQuestions: 15,
        subjectQuery: '=SUM(A1:A2)',
        board: '@Cebraspe',
      },
    ]);

    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('"ID","Data","Matéria","Banca","Questões","Acertos","Aproveitamento (%)"');
    expect(lines[1]).toBe(
      '"sess-1","2026-12-31T14:00:00.000Z","\'=SUM(A1:A2)","\'@Cebraspe","20","15","75"',
    );
  });
});

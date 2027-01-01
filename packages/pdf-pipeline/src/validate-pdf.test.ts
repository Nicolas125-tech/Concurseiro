import { describe, expect, it } from 'vitest';
import { PDF_MAX_BYTES, PDF_MAX_PAGES } from '@guara/core';
import { createSyntheticPdfBytes } from './synthetic-pdf.test-helper';
import { validatePdfBuffer, validatePdfFileHeader } from './validate-pdf';

describe('pdf-pipeline: validate-pdf', () => {
  it('aceita buffer válido com assinatura %PDF-', () => {
    const bytes = createSyntheticPdfBytes([
      { lines: [{ text: 'DIREITO ADMINISTRATIVO', x: 40, y: 720 }] },
    ]);
    expect(validatePdfBuffer(bytes, { fileName: 'edital.pdf' })).toEqual({ ok: true });
  });

  it('rejeita arquivo vazio (0 bytes)', () => {
    const result = validatePdfBuffer(new Uint8Array(0), { fileName: 'vazio.pdf' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('EMPTY_FILE');
    }
  });

  it('rejeita arquivo .txt renomeado para .pdf (magic bytes inválidos)', () => {
    const fakePdf = new TextEncoder().encode('Este arquivo é apenas texto puro.');
    const result = validatePdfBuffer(fakePdf, { fileName: 'falso.pdf' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INVALID_MAGIC_BYTES');
    }
  });

  it('rejeita extensão diferente de .pdf', () => {
    const bytes = createSyntheticPdfBytes([
      { lines: [{ text: 'Edital', x: 40, y: 720 }] },
    ]);
    const result = validatePdfBuffer(bytes, { fileName: 'edital.txt' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INVALID_EXTENSION');
    }
  });

  it('rejeita arquivo acima de 50 MB e acima de 250 páginas', () => {
    const validHeader = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

    const overPages = validatePdfBuffer(validHeader, {
      fileName: 'grande.pdf',
      pageCount: PDF_MAX_PAGES + 1,
    });
    expect(overPages.ok).toBe(false);
    if (!overPages.ok) {
      expect(overPages.code).toBe('TOO_MANY_PAGES');
    }

    const fakeLargeFile = {
      name: 'enorme.pdf',
      size: PDF_MAX_BYTES + 1,
      slice: () => ({ arrayBuffer: async () => validHeader.buffer }),
    } as unknown as File;

    return expect(validatePdfFileHeader(fakeLargeFile)).resolves.toMatchObject({
      ok: false,
      code: 'FILE_TOO_LARGE',
    });
  });

  it('validatePdfFileHeader lê apenas os primeiros 5 bytes via File.slice(0, 5)', async () => {
    const slices: [number, number][] = [];
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const file = {
      name: 'edital.pdf',
      size: 1024,
      slice: (start: number, end: number) => {
        slices.push([start, end]);
        return { arrayBuffer: async () => bytes.buffer };
      },
    } as unknown as File;

    const result = await validatePdfFileHeader(file);
    expect(result).toEqual({ ok: true });
    expect(slices).toEqual([[0, 5]]);
  });
});

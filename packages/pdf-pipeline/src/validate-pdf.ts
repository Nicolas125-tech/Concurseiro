import {
  PDF_MAGIC_HEADER,
  PDF_MAX_BYTES,
  PDF_MAX_PAGES,
  type PdfValidationErrorCode,
} from '@guara/core';

export type PdfValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: PdfValidationErrorCode;
      readonly message: string;
    };

export class PdfPipelineError extends Error {
  readonly code: PdfValidationErrorCode;

  constructor(code: PdfValidationErrorCode, message: string) {
    super(message);
    this.name = 'PdfPipelineError';
    this.code = code;
  }
}

export interface ValidatePdfBufferOptions {
  readonly fileName?: string;
  readonly pageCount?: number;
}

export function hasPdfExtension(fileName: string): boolean {
  return fileName.trim().toLowerCase().endsWith('.pdf');
}

export function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC_HEADER.length) {
    return false;
  }
  for (let i = 0; i < PDF_MAGIC_HEADER.length; i += 1) {
    if (bytes[i] !== PDF_MAGIC_HEADER[i]) {
      return false;
    }
  }
  return true;
}

export function validatePdfBuffer(
  input: ArrayBuffer | Uint8Array,
  options: ValidatePdfBufferOptions = {},
): PdfValidationResult {
  if (options.fileName !== undefined && !hasPdfExtension(options.fileName)) {
    return {
      ok: false,
      code: 'INVALID_EXTENSION',
      message: 'Selecione um arquivo com extensão .pdf.',
    };
  }

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      message: 'O arquivo PDF selecionado está vazio.',
    };
  }

  if (bytes.byteLength > PDF_MAX_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: 'O arquivo excede o limite de 50 MB.',
    };
  }

  if (!hasPdfMagicBytes(bytes)) {
    return {
      ok: false,
      code: 'INVALID_MAGIC_BYTES',
      message: 'O arquivo enviado não é um PDF válido.',
    };
  }

  if (options.pageCount !== undefined && options.pageCount > PDF_MAX_PAGES) {
    return {
      ok: false,
      code: 'TOO_MANY_PAGES',
      message: `O PDF excede o limite de ${PDF_MAX_PAGES} páginas.`,
    };
  }

  return { ok: true };
}

export async function validatePdfFileHeader(file: File): Promise<PdfValidationResult> {
  if (!hasPdfExtension(file.name)) {
    return {
      ok: false,
      code: 'INVALID_EXTENSION',
      message: 'Selecione um arquivo com extensão .pdf.',
    };
  }

  if (file.size === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      message: 'O arquivo PDF selecionado está vazio.',
    };
  }

  if (file.size > PDF_MAX_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: 'O arquivo excede o limite de 50 MB.',
    };
  }

  try {
    const headerBuffer = await file.slice(0, PDF_MAGIC_HEADER.length).arrayBuffer();
    const headerBytes = new Uint8Array(headerBuffer);
    if (!hasPdfMagicBytes(headerBytes)) {
      return {
        ok: false,
        code: 'INVALID_MAGIC_BYTES',
        message: 'O arquivo enviado não é um PDF válido.',
      };
    }
  } catch {
    return {
      ok: false,
      code: 'CORRUPTED_OR_ENCRYPTED',
      message: 'Não foi possível ler o cabeçalho do arquivo PDF.',
    };
  }

  return { ok: true };
}

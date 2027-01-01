import type { PdfExtractOptions, PdfExtractResult, PdfTextItem } from '@guara/core';
import { PDF_MAX_PAGES } from '@guara/core';
import { PdfPipelineError, validatePdfBuffer } from './validate-pdf';

let workerConfigured = false;

async function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
  if (!workerConfigured) {
    const workerModule = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = workerModule;
    workerConfigured = true;
  }
  return import('pdfjs-dist/legacy/build/pdf.mjs');
}

function isAbortRequested(options?: PdfExtractOptions): boolean {
  return options?.signal?.aborted === true;
}

function isPdfStructureError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.name === 'InvalidPDFException' ||
    error.name === 'PasswordException' ||
    error.name === 'FormatError' ||
    error.name === 'MissingPDFException' ||
    /invalid pdf|password|encrypted|corrupt|xref/i.test(error.message)
  );
}

export async function extractPdfItemsFromBytes(
  input: ArrayBuffer | Uint8Array,
  options: PdfExtractOptions = {},
): Promise<PdfExtractResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  const initialValidation = validatePdfBuffer(bytes);
  if (!initialValidation.ok) {
    throw new PdfPipelineError(initialValidation.code, initialValidation.message);
  }

  if (isAbortRequested(options)) {
    throw new PdfPipelineError('CANCELLED', 'Leitura do PDF cancelada.');
  }

  const pdfjs = await loadPdfjs();
  const dataCopy = new Uint8Array(bytes);
  const loadingTask = pdfjs.getDocument({
    data: dataCopy,
    verbosity: 0,
    useSystemFonts: false,
  });

  const handleAbort = () => {
    void loadingTask.destroy();
  };
  options.signal?.addEventListener('abort', handleAbort, { once: true });

  try {
    const pdfDocument = await loadingTask.promise;
    const totalPages = pdfDocument.numPages;

    if (totalPages > PDF_MAX_PAGES) {
      throw new PdfPipelineError(
        'TOO_MANY_PAGES',
        `O PDF excede o limite de ${PDF_MAX_PAGES} páginas.`,
      );
    }

    if (totalPages === 0) {
      throw new PdfPipelineError('EMPTY_FILE', 'O arquivo PDF não contém páginas.');
    }

    options.onProgress?.({ progress: 0, pageNumber: 0, totalPages });

    const items: PdfTextItem[] = [];
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      if (isAbortRequested(options)) {
        throw new PdfPipelineError('CANCELLED', 'Leitura do PDF cancelada.');
      }

      const page = await pdfDocument.getPage(pageNumber);
      const textContent = await page.getTextContent();

      for (const entry of textContent.items) {
        if (!('str' in entry) || typeof entry.str !== 'string') {
          continue;
        }
        const trimmed = entry.str.trim();
        if (!trimmed) {
          continue;
        }
        const transform = Array.isArray(entry.transform) ? entry.transform : [1, 0, 0, 1, 0, 0];
        const x = typeof transform[4] === 'number' ? transform[4] : 0;
        const y = typeof transform[5] === 'number' ? transform[5] : 0;
        items.push({
          str: entry.str,
          x,
          y,
          width: typeof entry.width === 'number' ? entry.width : 0,
          height: typeof entry.height === 'number' ? entry.height : 0,
          pageNumber,
        });
      }

      page.cleanup();

      const percent = Math.round((pageNumber / totalPages) * 100);
      options.onProgress?.({
        progress: Math.min(100, percent),
        pageNumber,
        totalPages,
      });
    }

    return {
      pageCount: totalPages,
      items,
    };
  } catch (error) {
    if (error instanceof PdfPipelineError) {
      throw error;
    }
    if (isAbortRequested(options)) {
      throw new PdfPipelineError('CANCELLED', 'Leitura do PDF cancelada.');
    }
    if (isPdfStructureError(error)) {
      throw new PdfPipelineError(
        'CORRUPTED_OR_ENCRYPTED',
        'Não foi possível abrir o PDF. Verifique se o arquivo não está corrompido ou protegido por senha.',
      );
    }
    throw new PdfPipelineError(
      'EXTRACTION_FAILED',
      'Falha ao ler o conteúdo do PDF. Tente novamente ou cole o texto manualmente.',
    );
  } finally {
    options.signal?.removeEventListener('abort', handleAbort);
    void loadingTask.destroy();
  }
}

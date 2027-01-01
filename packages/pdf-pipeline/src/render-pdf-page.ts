import { PdfPipelineError, validatePdfBuffer } from './validate-pdf';

let renderWorkerConfigured = false;

async function loadPdfjsForRender(): Promise<typeof import('pdfjs-dist')> {
  if (!renderWorkerConfigured) {
    const workerModule = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = workerModule;
    renderWorkerConfigured = true;
  }
  return import('pdfjs-dist/legacy/build/pdf.mjs');
}

export interface RenderPdfPageOptions {
  readonly scale?: number;
}

export interface RenderPdfPageResult {
  readonly width: number;
  readonly height: number;
  readonly pageCount: number;
}

export async function renderPdfPageToCanvas(
  input: ArrayBuffer | Uint8Array,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  options: RenderPdfPageOptions = {},
): Promise<RenderPdfPageResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const validation = validatePdfBuffer(bytes);
  if (!validation.ok) {
    throw new PdfPipelineError(validation.code, validation.message);
  }

  const scale = options.scale ?? 1.5;
  const pdfjs = await loadPdfjsForRender();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    useSystemFonts: false,
  });

  try {
    const pdfDocument = await loadingTask.promise;
    const totalPages = pdfDocument.numPages;
    const safePage = Math.min(Math.max(1, Math.round(pageNumber)), totalPages);
    const page = await pdfDocument.getPage(safePage);
    const viewport = page.getViewport({ scale });

    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new PdfPipelineError(
        'EXTRACTION_FAILED',
        'Não foi possível inicializar o canvas para exibir a página do PDF.',
      );
    }

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    page.cleanup();

    return {
      width: canvas.width,
      height: canvas.height,
      pageCount: totalPages,
    };
  } catch (error) {
    if (error instanceof PdfPipelineError) {
      throw error;
    }
    throw new PdfPipelineError(
      'CORRUPTED_OR_ENCRYPTED',
      'Não foi possível renderizar a página selecionada do PDF.',
    );
  } finally {
    void loadingTask.destroy();
  }
}

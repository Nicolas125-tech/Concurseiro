import { describe, expect, it, vi } from 'vitest';
import { parseSyllabusHeuristically, type PdfExtractProgress } from '@guara/core';
import {
  PdfPipelineAdapter,
  PdfPipelineError,
  extractPdfItemsFromBytes,
  type PdfWorkerLike,
  type PdfWorkerOutboundMessage,
} from './index';
import { createSyntheticPdfBytes } from './synthetic-pdf.test-helper';

describe('pdf-pipeline: integration and worker adapter', () => {
  it('extrai PdfTextItem[] com x, y, pageNumber e progresso 0 -> 100 de um PDF sintético clean-room', async () => {
    const pdfBytes = createSyntheticPdfBytes([
      {
        lines: [
          { text: 'DIREITO ADMINISTRATIVO', x: 40, y: 740 },
          { text: '1. Atos administrativos', x: 40, y: 710 },
          { text: '2. Poderes administrativos', x: 40, y: 690 },
        ],
      },
      {
        lines: [
          { text: 'LINGUA PORTUGUESA', x: 40, y: 740 },
          { text: '1. Interpretacao de textos', x: 40, y: 710 },
          { text: '2. Concordancia verbal', x: 40, y: 690 },
        ],
      },
    ]);

    const progressEvents: PdfExtractProgress[] = [];
    const result = await extractPdfItemsFromBytes(pdfBytes, {
      onProgress: (evt) => progressEvents.push(evt),
    });

    expect(result.pageCount).toBe(2);
    expect(result.items.length).toBeGreaterThanOrEqual(6);
    expect(result.items.every((item) => item.pageNumber === 1 || item.pageNumber === 2)).toBe(true);
    expect(result.items.every((item) => Number.isFinite(item.x) && Number.isFinite(item.y))).toBe(
      true,
    );

    expect(progressEvents[0]?.progress).toBe(0);
    expect(progressEvents[progressEvents.length - 1]?.progress).toBe(100);

    const parsed = parseSyllabusHeuristically(result.items);
    expect(parsed.subjects).toHaveLength(2);
    expect(parsed.subjects[0]?.topics).toHaveLength(2);
    expect(parsed.subjects[1]?.topics).toHaveLength(2);
  });

  it('falha graciosamente com erro tipado em PDF corrompido', async () => {
    const corrupted = new TextEncoder().encode('%PDF-1.4\n%%CORRUPTED-DATA-INVALID%%');
    await expect(extractPdfItemsFromBytes(corrupted)).rejects.toMatchObject({
      name: 'PdfPipelineError',
      code: 'CORRUPTED_OR_ENCRYPTED',
    });
  });

  it('PdfPipelineAdapter encaminha progresso e cancela encerrando o worker', async () => {
    let messageListener: ((event: { readonly data: PdfWorkerOutboundMessage }) => void) | null =
      null;
    const postMessage = vi.fn();
    const terminate = vi.fn();

    const fakeWorker: PdfWorkerLike = {
      postMessage,
      terminate,
      addEventListener: ((type: string, cb: unknown) => {
        if (type === 'message') {
          messageListener = cb as (event: { readonly data: PdfWorkerOutboundMessage }) => void;
        }
      }) as PdfWorkerLike['addEventListener'],
      removeEventListener: ((type: string) => {
        if (type === 'message') {
          messageListener = null;
        }
      }) as PdfWorkerLike['removeEventListener'],
    };

    const adapter = new PdfPipelineAdapter({
      workerFactory: () => fakeWorker,
    });

    const controller = new AbortController();
    const validBytes = createSyntheticPdfBytes([
      { lines: [{ text: 'DIREITO PENAL', x: 40, y: 740 }] },
    ]);
    const progress: number[] = [];

    const promise = adapter.extractTextItems(validBytes.buffer as ArrayBuffer, {
      signal: controller.signal,
      onProgress: (p) => progress.push(p.progress),
    });

    // Usa o requestId real enviado na mensagem start
    const sent = postMessage.mock.calls[0]?.[0] as { requestId: string };
    const emitProgress = messageListener as
      | ((event: { readonly data: PdfWorkerOutboundMessage }) => void)
      | null;
    emitProgress?.({
      data: { type: 'progress', requestId: sent.requestId, progress: 50, pageNumber: 1, totalPages: 2 },
    });
    expect(progress).toContain(50);

    controller.abort();

    await expect(promise).rejects.toBeInstanceOf(PdfPipelineError);
    await expect(promise).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(terminate).toHaveBeenCalledTimes(1);
  });
});

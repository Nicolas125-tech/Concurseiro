import type {
  PdfExtractOptions,
  PdfExtractResult,
  PdfPipelinePort,
} from '@guara/core';
import type {
  PdfWorkerInboundMessage,
  PdfWorkerOutboundMessage,
} from './pdf-worker.protocol';
import { PdfPipelineError, validatePdfBuffer } from './validate-pdf';

export interface PdfWorkerLike {
  postMessage(message: PdfWorkerInboundMessage, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(
    type: 'message',
    listener: (event: { readonly data: PdfWorkerOutboundMessage }) => void,
  ): void;
  addEventListener(
    type: 'error',
    listener: (event: { readonly message?: string }) => void,
  ): void;
  removeEventListener(
    type: 'message',
    listener: (event: { readonly data: PdfWorkerOutboundMessage }) => void,
  ): void;
  removeEventListener(
    type: 'error',
    listener: (event: { readonly message?: string }) => void,
  ): void;
}

export interface PdfPipelineAdapterOptions {
  readonly workerFactory?: () => PdfWorkerLike;
}

function createRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `pdf-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function createDefaultWorker(): PdfWorkerLike {
  return new Worker(new URL('./pdf-extract.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as PdfWorkerLike;
}

export class PdfPipelineAdapter implements PdfPipelinePort {
  private readonly workerFactory: () => PdfWorkerLike;

  constructor(options: PdfPipelineAdapterOptions = {}) {
    this.workerFactory = options.workerFactory ?? createDefaultWorker;
  }

  async extractTextItems(
    buffer: ArrayBuffer,
    options: PdfExtractOptions = {},
  ): Promise<PdfExtractResult> {
    const validation = validatePdfBuffer(buffer);
    if (!validation.ok) {
      throw new PdfPipelineError(validation.code, validation.message);
    }

    if (options.signal?.aborted) {
      throw new PdfPipelineError('CANCELLED', 'Leitura do PDF cancelada.');
    }

    const requestId = createRequestId();
    const worker = this.workerFactory();
    const transferableCopy = buffer.slice(0);

    return new Promise<PdfExtractResult>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onWorkerError);
        options.signal?.removeEventListener('abort', onAbort);
      };

      const finishResolve = (result: PdfExtractResult) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        worker.terminate();
        resolve(result);
      };

      const finishReject = (error: PdfPipelineError) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        worker.terminate();
        reject(error);
      };

      const onMessage = (event: { readonly data: PdfWorkerOutboundMessage }) => {
        const message = event.data;
        if (message.requestId !== requestId) {
          return;
        }
        if (message.type === 'progress') {
          options.onProgress?.({
            progress: message.progress,
            pageNumber: message.pageNumber,
            totalPages: message.totalPages,
          });
          return;
        }
        if (message.type === 'result') {
          finishResolve(message.result);
          return;
        }
        if (message.type === 'error') {
          finishReject(new PdfPipelineError(message.code, message.message));
        }
      };

      const onWorkerError = () => {
        finishReject(
          new PdfPipelineError(
            'EXTRACTION_FAILED',
            'Ocorreu uma falha ao processar o PDF em segundo plano.',
          ),
        );
      };

      const onAbort = () => {
        try {
          worker.postMessage({ type: 'cancel', requestId });
        } catch {
          // Worker pode já ter encerrado.
        }
        finishReject(new PdfPipelineError('CANCELLED', 'Leitura do PDF cancelada.'));
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onWorkerError);
      options.signal?.addEventListener('abort', onAbort, { once: true });

      worker.postMessage(
        { type: 'start', requestId, buffer: transferableCopy },
        [transferableCopy],
      );
    });
  }
}

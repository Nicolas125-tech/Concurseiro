/// <reference lib="webworker" />
import { extractPdfItemsFromBytes } from './extract-pdf-core';
import type {
  PdfWorkerInboundMessage,
  PdfWorkerOutboundMessage,
} from './pdf-worker.protocol';
import { PdfPipelineError } from './validate-pdf';

const activeControllers = new Map<string, AbortController>();

function postOutbound(message: PdfWorkerOutboundMessage): void {
  self.postMessage(message);
}

self.addEventListener('message', (event: MessageEvent<PdfWorkerInboundMessage>) => {
  const payload = event.data;

  if (payload.type === 'cancel') {
    const controller = activeControllers.get(payload.requestId);
    if (controller) {
      controller.abort();
      activeControllers.delete(payload.requestId);
    }
    return;
  }

  if (payload.type === 'start') {
    const { requestId, buffer } = payload;
    const controller = new AbortController();
    activeControllers.set(requestId, controller);

    void extractPdfItemsFromBytes(buffer, {
      signal: controller.signal,
      onProgress: (evt) => {
        postOutbound({
          type: 'progress',
          requestId,
          progress: evt.progress,
          pageNumber: evt.pageNumber,
          totalPages: evt.totalPages,
        });
      },
    })
      .then((result) => {
        postOutbound({ type: 'result', requestId, result });
      })
      .catch((error: unknown) => {
        if (error instanceof PdfPipelineError) {
          postOutbound({
            type: 'error',
            requestId,
            code: error.code,
            message: error.message,
          });
          return;
        }
        postOutbound({
          type: 'error',
          requestId,
          code: 'EXTRACTION_FAILED',
          message: 'Falha ao ler o arquivo PDF. Tente novamente.',
        });
      })
      .finally(() => {
        activeControllers.delete(requestId);
      });
  }
});

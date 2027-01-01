import type { PdfExtractResult, PdfValidationErrorCode } from '@guara/core';

export interface PdfWorkerStartMessage {
  readonly type: 'start';
  readonly requestId: string;
  readonly buffer: ArrayBuffer;
}

export interface PdfWorkerCancelMessage {
  readonly type: 'cancel';
  readonly requestId: string;
}

export type PdfWorkerInboundMessage = PdfWorkerStartMessage | PdfWorkerCancelMessage;

export interface PdfWorkerProgressMessage {
  readonly type: 'progress';
  readonly requestId: string;
  readonly progress: number;
  readonly pageNumber: number;
  readonly totalPages: number;
}

export interface PdfWorkerResultMessage {
  readonly type: 'result';
  readonly requestId: string;
  readonly result: PdfExtractResult;
}

export interface PdfWorkerErrorMessage {
  readonly type: 'error';
  readonly requestId: string;
  readonly code: PdfValidationErrorCode;
  readonly message: string;
}

export type PdfWorkerOutboundMessage =
  | PdfWorkerProgressMessage
  | PdfWorkerResultMessage
  | PdfWorkerErrorMessage;

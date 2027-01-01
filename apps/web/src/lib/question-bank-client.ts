import { IndexedDbBlobAdapter } from '@guara/adapters-storage';
import {
  IMAGE_MAX_BYTES,
  IMAGE_MAX_DIMENSION_PX,
  buildQuestionExtractMessages,
  type DraftQuestion,
  type ExamPackage,
  type Question,
  type QuestionAsset,
  type SegmentExamMetadata,
  type SharedPassage,
  type Subject,
  type Topic,
} from '@guara/core';
import type { ObjectStoragePort, StoragePort } from '@guara/core/ports';
import { validateImageMagicBytes } from '@guara/pdf-pipeline';
import { parseAiQuestionsJson } from '@guara/shared-schemas';
import { DEFAULT_LOCAL_ACCOUNT_ID, storageAdapter } from './storage-client';
import type { AiRouterExecutor } from './syllabus-import-client';

export const objectStorageAdapter: ObjectStoragePort = new IndexedDbBlobAdapter();

export interface QuestionBankSnapshot {
  readonly packages: readonly ExamPackage[];
  readonly passages: readonly SharedPassage[];
  readonly questions: readonly Question[];
  readonly assets: readonly QuestionAsset[];
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
}

export const questionBankQueryKeys = {
  all: (accountId: string) => ['question-bank', accountId] as const,
};

export async function loadQuestionBankSnapshot(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<QuestionBankSnapshot> {
  const [packages, passages, questions, assets, subjects, topics] = await Promise.all([
    storage.list<ExamPackage>('exam_packages', { accountId }),
    storage.list<SharedPassage>('shared_passages', { accountId }),
    storage.list<Question>('questions', { accountId }),
    storage.list<QuestionAsset>('question_assets', { accountId }),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
  ]);

  const sortedPackages = [...packages].sort(
    (a, b) => b.year - a.year || b.createdAt.localeCompare(a.createdAt),
  );
  const sortedQuestions = [...questions].sort(
    (a, b) => (a.questionNumber ?? 9999) - (b.questionNumber ?? 9999) || a.id.localeCompare(b.id),
  );

  return {
    packages: sortedPackages,
    passages,
    questions: sortedQuestions,
    assets,
    subjects,
    topics,
  };
}

export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Verificação SHA-256 indisponível neste navegador.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface EncodedWebpAsset {
  readonly objectKey: string;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

function clampDimensions(width: number, height: number): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  if (safeW <= IMAGE_MAX_DIMENSION_PX && safeH <= IMAGE_MAX_DIMENSION_PX) {
    return { width: safeW, height: safeH };
  }
  const ratio = Math.min(IMAGE_MAX_DIMENSION_PX / safeW, IMAGE_MAX_DIMENSION_PX / safeH);
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

function canvasToWebpBlob(canvas: HTMLCanvasElement, quality = 0.85): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Não foi possível converter a imagem para WebP neste navegador.'));
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality,
    );
  });
}

export async function encodeCanvasToWebpAsset(
  sourceCanvas: HTMLCanvasElement,
  crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<EncodedWebpAsset> {
  const sx = Math.max(0, Math.round(crop?.x ?? 0));
  const sy = Math.max(0, Math.round(crop?.y ?? 0));
  const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.round(crop?.width ?? sourceCanvas.width)));
  const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.round(crop?.height ?? sourceCanvas.height)));
  const target = clampDimensions(sw, sh);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = target.width;
  outCanvas.height = target.height;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D indisponível para converter a imagem.');
  }
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, target.width, target.height);

  let blob = await canvasToWebpBlob(outCanvas, 0.85);
  if (blob.size > IMAGE_MAX_BYTES) {
    blob = await canvasToWebpBlob(outCanvas, 0.65);
  }
  if (blob.size > IMAGE_MAX_BYTES) {
    throw new Error('A imagem recortada excede o limite máximo de 2 MB.');
  }

  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sha256 = await sha256BytesHex(bytes);

  return {
    objectKey: `${sha256}.webp`,
    sha256,
    bytes,
    byteSize: bytes.byteLength,
    width: target.width,
    height: target.height,
  };
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível decodificar o arquivo de imagem.'));
    img.src = objectUrl;
  });
}

export async function reencodeImageFileToWebp(file: File): Promise<EncodedWebpAsset> {
  const rawBuffer = await file.arrayBuffer();
  const check = validateImageMagicBytes(rawBuffer);
  if (!check.ok) {
    throw new Error(check.message);
  }

  const mime = check.format === 'png' ? 'image/png' : check.format === 'jpeg' ? 'image/jpeg' : 'image/webp';
  const tempUrl = URL.createObjectURL(new Blob([rawBuffer], { type: mime }));
  try {
    const img = await loadImageElement(tempUrl);
    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = Math.max(1, img.naturalWidth || img.width);
    sourceCanvas.height = Math.max(1, img.naturalHeight || img.height);
    const ctx = sourceCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D indisponível neste navegador.');
    }
    ctx.drawImage(img, 0, 0);
    return await encodeCanvasToWebpAsset(sourceCanvas);
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

export async function storeWebpAsset(
  objectStorage: ObjectStoragePort,
  asset: EncodedWebpAsset,
): Promise<void> {
  await objectStorage.put({
    key: asset.objectKey,
    contentType: 'image/webp',
    data: asset.bytes,
    sha256: asset.sha256,
  });
}

export async function tryRefineQuestionsWithAi(params: {
  readonly aiRouter: AiRouterExecutor;
  readonly rawText: string;
  readonly metadata: SegmentExamMetadata;
}): Promise<{ readonly ok: true; readonly questions: readonly DraftQuestion[] } | { readonly ok: false }> {
  if (!params.rawText.trim()) {
    return { ok: false };
  }
  const messages = buildQuestionExtractMessages(params.rawText, params.metadata);
  const response = await params.aiRouter.execute({
    taskKey: 'pdf_question_extract',
    messages,
  });
  if (!response.ok) {
    return { ok: false };
  }
  const parsed = parseAiQuestionsJson(response.data.text);
  if (!parsed.ok) {
    return { ok: false };
  }

  const questions: DraftQuestion[] = parsed.data.questions.map((item, idx) => ({
    tempId: `ai-q-${item.questionNumber ?? idx + 1}-${idx + 1}`,
    selected: true,
    ...(item.questionNumber !== undefined ? { questionNumber: item.questionNumber } : {}),
    statement: item.statement,
    alternatives: item.alternatives,
    answerStatus: item.answerStatus,
    ...(item.answerStatus !== 'annulled' && item.officialAnswer
      ? { officialAnswer: item.officialAnswer }
      : {}),
    board: params.metadata.board,
    year: params.metadata.year,
    agency: params.metadata.agency,
    role: params.metadata.role,
    assetTempIds: [],
    origin: 'real_exam',
  }));

  return { ok: true, questions };
}

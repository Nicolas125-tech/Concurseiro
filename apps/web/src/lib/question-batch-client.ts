import {
  BATCH_MAX_BYTES,
  ingestQuestionBatchUseCase,
  parseQuestionBatchCsv,
  parseQuestionBatchJson,
  type BatchIngestIssue,
  type BatchIngestItemStatus,
  type BatchIngestReport,
  type NormalizedQuestionTaxonomy,
} from '@guara/core';
import type {
  ClockPort,
  IdGeneratorPort,
  QuestionSearchPort,
  StoragePort,
} from '@guara/core/ports';
import { invalidateQuestionSearchCache } from './question-search-client';
import { upsertActivityRecord } from './storage-client';

export type BatchImportStep = 'input' | 'preview' | 'committing' | 'done';

export type BatchImportFormat = 'json' | 'csv';

export interface BatchImportUiState {
  readonly step: BatchImportStep;
  readonly rawFormat: BatchImportFormat;
  readonly report: BatchIngestReport | null;
  readonly selectedRowIndices: ReadonlySet<number>;
  readonly errorMessage: string | null;
}

export interface BatchPreviewRow {
  readonly rowIndex: number;
  readonly status: BatchIngestItemStatus;
  readonly contentHash?: string;
  readonly taxonomy?: NormalizedQuestionTaxonomy;
  readonly issues: readonly BatchIngestIssue[];
  readonly rawBoard?: string;
  readonly rawAgency?: string;
  readonly rawRole?: string;
  readonly rawYear?: number | string;
  readonly rawSubject?: string;
  readonly rawTopic?: string;
  readonly statementPreview?: string;
  readonly boardAliasApplied?: string;
  readonly agencyAliasApplied?: string;
  readonly roleAliasApplied?: string;
}

export interface BatchPreviewPayload {
  readonly format: BatchImportFormat;
  readonly report: BatchIngestReport;
  readonly rows: readonly BatchPreviewRow[];
  readonly parsedItems: readonly unknown[];
  readonly summaryText: string;
}

export interface BatchCommitResult {
  readonly added: number;
  readonly duplicate: number;
  readonly invalid: number;
  readonly totalDuplicatesIgnored: number;
  readonly examPackageIds: readonly string[];
  readonly activityId: string;
  readonly summaryText: string;
}

export type BatchPreviewOutcome =
  | { readonly ok: true; readonly payload: BatchPreviewPayload }
  | { readonly ok: false; readonly message: string };

const ALLOWED_EXTENSIONS = new Set(['.json', '.csv']);
const PREVIEW_STATEMENT_MAX_LENGTH = 160;
const PREVIEW_LABEL_MAX_LENGTH = 80;

function utf8ByteLength(text: string): number {
  if (typeof globalThis.TextEncoder === 'function') {
    return new globalThis.TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

function truncateText(raw: string, maxLength: number): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLength - 1)}…`;
}

function readRawString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = truncateText(value, maxLength);
  return trimmed.length > 0 ? trimmed : undefined;
}

function readRawYear(value: unknown): number | string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed.slice(0, 12) : undefined;
  }
  return undefined;
}

function buildAliasDiff(rawLabel: string | undefined, normalizedLabel: string | undefined): string | undefined {
  if (!rawLabel || !normalizedLabel) {
    return undefined;
  }
  const cleanRaw = rawLabel.replace(/\s+/g, ' ').trim();
  const cleanNorm = normalizedLabel.replace(/\s+/g, ' ').trim();
  if (!cleanRaw || !cleanNorm || cleanRaw === cleanNorm) {
    return undefined;
  }
  return `${cleanRaw} → ${cleanNorm}`;
}

export function formatBatchPreviewSummary(
  report: Pick<BatchIngestReport, 'added' | 'duplicate' | 'invalid'>,
): string {
  const addedLabel = report.added === 1 ? '1 nova' : `${report.added} novas`;
  const duplicateLabel =
    report.duplicate === 1
      ? '1 duplicada ignorada'
      : `${report.duplicate} duplicadas ignoradas`;
  const invalidLabel = report.invalid === 1 ? '1 inválida' : `${report.invalid} inválidas`;
  return `${addedLabel} · ${duplicateLabel} · ${invalidLabel}`;
}

export function formatBatchCommitSummary(added: number, duplicatesIgnored: number): string {
  const addedLabel = added === 1 ? '1 questão adicionada' : `${added} questões adicionadas`;
  const duplicateLabel =
    duplicatesIgnored === 1
      ? '1 duplicada ignorada'
      : `${duplicatesIgnored} duplicadas ignoradas`;
  return `${addedLabel} · ${duplicateLabel}`;
}

export function validateBatchImportFile(
  file: Pick<File, 'name' | 'size'>,
): { readonly ok: true; readonly format: BatchImportFormat } | { readonly ok: false; readonly message: string } {
  const lowerName = file.name.trim().toLowerCase();
  const dotIndex = lowerName.lastIndexOf('.');
  const extension = dotIndex >= 0 ? lowerName.slice(dotIndex) : '';

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    return {
      ok: false,
      message: 'Formato de arquivo inválido. Selecione um arquivo .json ou .csv.',
    };
  }

  if (file.size === 0) {
    return {
      ok: false,
      message: 'O arquivo selecionado está vazio.',
    };
  }

  if (file.size > BATCH_MAX_BYTES) {
    return {
      ok: false,
      message: 'O arquivo excede o limite máximo de 5 MB por lote.',
    };
  }

  return {
    ok: true,
    format: extension === '.csv' ? 'csv' : 'json',
  };
}

export async function previewQuestionBatchImport(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: string;
  readonly rawText: string;
  readonly format: BatchImportFormat;
}): Promise<BatchPreviewOutcome> {
  if (params.rawText.trim().length === 0) {
    return {
      ok: false,
      message: 'Selecione um arquivo .json/.csv ou cole o conteúdo do lote.',
    };
  }

  if (utf8ByteLength(params.rawText) > BATCH_MAX_BYTES) {
    return {
      ok: false,
      message: 'O lote excede o limite máximo de 5 MB por importação.',
    };
  }

  const parsed =
    params.format === 'csv'
      ? parseQuestionBatchCsv(params.rawText)
      : parseQuestionBatchJson(params.rawText);

  if (!parsed.ok) {
    return { ok: false, message: parsed.message };
  }

  if (parsed.totalRows === 0) {
    return {
      ok: false,
      message: 'Nenhuma questão encontrada no lote informado.',
    };
  }

  const report = await ingestQuestionBatchUseCase({
    storage: params.storage,
    clock: params.clock,
    idGenerator: params.idGenerator,
    accountId: params.accountId,
    items: parsed.items,
    previewOnly: true,
  });

  const rows: BatchPreviewRow[] = report.items.map((item) => {
    const rawCandidate = parsed.items[item.rowIndex - 1];
    const rec =
      rawCandidate !== null && typeof rawCandidate === 'object' && !Array.isArray(rawCandidate)
        ? (rawCandidate as Record<string, unknown>)
        : {};

    const rawBoard = readRawString(rec.board, PREVIEW_LABEL_MAX_LENGTH);
    const rawAgency = readRawString(rec.agency, PREVIEW_LABEL_MAX_LENGTH);
    const rawRole = readRawString(rec.role, PREVIEW_LABEL_MAX_LENGTH);
    const rawYear = readRawYear(rec.year);
    const rawSubject = readRawString(rec.subject, PREVIEW_LABEL_MAX_LENGTH);
    const rawTopic = readRawString(rec.topic, PREVIEW_LABEL_MAX_LENGTH);
    const statementPreview = readRawString(rec.statement, PREVIEW_STATEMENT_MAX_LENGTH);

    const boardAliasApplied = buildAliasDiff(rawBoard, item.taxonomy?.board);
    const agencyAliasApplied = buildAliasDiff(rawAgency, item.taxonomy?.agency);
    const roleAliasApplied = buildAliasDiff(rawRole, item.taxonomy?.role);

    return {
      rowIndex: item.rowIndex,
      status: item.status,
      ...(item.contentHash ? { contentHash: item.contentHash } : {}),
      ...(item.taxonomy ? { taxonomy: item.taxonomy } : {}),
      issues: item.issues,
      ...(rawBoard ? { rawBoard } : {}),
      ...(rawAgency ? { rawAgency } : {}),
      ...(rawRole ? { rawRole } : {}),
      ...(rawYear !== undefined ? { rawYear } : {}),
      ...(rawSubject ? { rawSubject } : {}),
      ...(rawTopic ? { rawTopic } : {}),
      ...(statementPreview ? { statementPreview } : {}),
      ...(boardAliasApplied ? { boardAliasApplied } : {}),
      ...(agencyAliasApplied ? { agencyAliasApplied } : {}),
      ...(roleAliasApplied ? { roleAliasApplied } : {}),
    };
  });

  return {
    ok: true,
    payload: {
      format: params.format,
      report,
      rows,
      parsedItems: parsed.items,
      summaryText: formatBatchPreviewSummary(report),
    },
  };
}

export async function commitQuestionBatchImport(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: string;
  readonly preview: BatchPreviewPayload;
  readonly selectedRowIndices: ReadonlySet<number>;
  readonly searchPort?: QuestionSearchPort;
  readonly onActivitiesChanged?: () => Promise<void> | void;
}): Promise<BatchCommitResult> {
  const selectedItems: unknown[] = [];
  for (const row of params.preview.rows) {
    if (row.status === 'added' && params.selectedRowIndices.has(row.rowIndex)) {
      const candidate = params.preview.parsedItems[row.rowIndex - 1];
      if (candidate !== undefined) {
        selectedItems.push(candidate);
      }
    }
  }

  if (selectedItems.length === 0) {
    throw new Error('Selecione ao menos uma questão nova antes de confirmar a importação.');
  }

  const activity = await upsertActivityRecord(
    {
      label: 'Importação de lote',
      detail: `Importando ${selectedItems.length} ${selectedItems.length === 1 ? 'questão' : 'questões'}…`,
      status: 'running',
      progress: 0,
    },
    params.storage,
    params.accountId,
  );
  await params.onActivitiesChanged?.();

  try {
    const commitReport = await ingestQuestionBatchUseCase({
      storage: params.storage,
      clock: params.clock,
      idGenerator: params.idGenerator,
      accountId: params.accountId,
      items: selectedItems,
      previewOnly: false,
    });

    const totalDuplicatesIgnored = params.preview.report.duplicate + commitReport.duplicate;
    const summaryText = formatBatchCommitSummary(commitReport.added, totalDuplicatesIgnored);

    await upsertActivityRecord(
      {
        id: activity.id,
        label: 'Importação de lote',
        detail: summaryText,
        status: 'completed',
        progress: 100,
      },
      params.storage,
      params.accountId,
    );

    params.searchPort?.invalidate(params.accountId);
    invalidateQuestionSearchCache(params.accountId);
    await params.onActivitiesChanged?.();

    return {
      added: commitReport.added,
      duplicate: commitReport.duplicate,
      invalid: params.preview.report.invalid + commitReport.invalid,
      totalDuplicatesIgnored,
      examPackageIds: commitReport.examPackageIds,
      activityId: activity.id,
      summaryText,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Não foi possível concluir a importação do lote.';

    await upsertActivityRecord(
      {
        id: activity.id,
        label: 'Importação de lote',
        detail: message,
        status: 'failed',
        progress: 0,
      },
      params.storage,
      params.accountId,
    );
    await params.onActivitiesChanged?.();
    throw error;
  }
}

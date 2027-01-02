import type { EntityId, EntityRecord } from '../ports/storage.port';

export const TAXONOMY_DIMENSIONS = ['board', 'agency', 'role', 'subject', 'topic'] as const;
export type TaxonomyDimension = (typeof TAXONOMY_DIMENSIONS)[number];

export const BATCH_MAX_BYTES = 5 * 1024 * 1024;
export const BATCH_MAX_ITEMS = 500;

export const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export interface TaxonomyAlias extends EntityRecord {
  readonly dimension: TaxonomyDimension;
  readonly aliasKey: string;
  readonly canonicalKey: string;
  readonly displayLabel: string;
}

export interface NormalizedQuestionTaxonomy {
  readonly board: string;
  readonly boardKey: string;
  readonly agency: string;
  readonly agencyKey: string;
  readonly role: string;
  readonly roleKey: string;
  readonly year: number;
  readonly subjectKey?: string;
  readonly topicKey?: string;
}

export type BatchIngestItemStatus = 'added' | 'duplicate' | 'invalid';

export type BatchIngestIssueCode =
  | 'INVALID_ORIGIN'
  | 'INVALID_SCHEMA'
  | 'MISSING_ANSWER'
  | 'XSS_REJECTED'
  | 'LIMIT_EXCEEDED';

export interface BatchIngestIssue {
  readonly rowIndex: number;
  readonly field: string;
  readonly code: BatchIngestIssueCode;
  readonly message: string;
}

export interface BatchIngestItemResult {
  readonly rowIndex: number;
  readonly status: BatchIngestItemStatus;
  readonly contentHash?: string;
  readonly taxonomy?: NormalizedQuestionTaxonomy;
  readonly issues: readonly BatchIngestIssue[];
}

export interface BatchIngestReport {
  readonly totalRows: number;
  readonly added: number;
  readonly duplicate: number;
  readonly invalid: number;
  readonly previewOnly: boolean;
  readonly examPackageIds: readonly EntityId[];
  readonly items: readonly BatchIngestItemResult[];
}

export interface RawBatchAlternativeInput {
  readonly letter: string;
  readonly text: string;
}

export interface RawBatchQuestionInput {
  readonly statement?: unknown;
  readonly board?: unknown;
  readonly agency?: unknown;
  readonly role?: unknown;
  readonly year?: unknown;
  readonly subject?: unknown;
  readonly topic?: unknown;
  readonly subjectId?: unknown;
  readonly topicId?: unknown;
  readonly questionNumber?: unknown;
  readonly alternatives?: unknown;
  readonly officialAnswer?: unknown;
  readonly answerStatus?: unknown;
  readonly level?: unknown;
  readonly format?: unknown;
  readonly title?: unknown;
  readonly origin?: unknown;
}

export type ParseQuestionBatchResult =
  | {
      readonly ok: true;
      readonly items: readonly RawBatchQuestionInput[];
      readonly totalRows: number;
    }
  | {
      readonly ok: false;
      readonly code: 'INVALID_SCHEMA' | 'LIMIT_EXCEEDED' | 'XSS_REJECTED';
      readonly message: string;
      readonly issues: readonly BatchIngestIssue[];
    };

const TAXONOMY_DIMENSION_SET: ReadonlySet<string> = new Set(TAXONOMY_DIMENSIONS);

export function isTaxonomyDimension(value: unknown): value is TaxonomyDimension {
  return typeof value === 'string' && TAXONOMY_DIMENSION_SET.has(value);
}

export function isValidTaxonomyAliasRecord(value: unknown): value is TaxonomyAlias {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    rec.id.trim().length > 0 &&
    typeof rec.accountId === 'string' &&
    rec.accountId.trim().length > 0 &&
    isTaxonomyDimension(rec.dimension) &&
    typeof rec.aliasKey === 'string' &&
    rec.aliasKey.trim().length > 0 &&
    rec.aliasKey.length <= 120 &&
    typeof rec.canonicalKey === 'string' &&
    rec.canonicalKey.trim().length > 0 &&
    rec.canonicalKey.length <= 120 &&
    typeof rec.displayLabel === 'string' &&
    rec.displayLabel.trim().length > 0 &&
    rec.displayLabel.length <= 120
  );
}

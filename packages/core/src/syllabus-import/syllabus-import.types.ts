import type { EntityId } from '../ports/storage.port';
import type { TopicWeight } from '../syllabus/syllabus.types';

export const PDF_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
export const PDF_MAX_PAGES = 250;
export const PDF_MAGIC_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

export const SYLLABUS_MAX_SUBJECTS = 40;
export const SYLLABUS_MAX_TOPICS_PER_SUBJECT = 150;
export const SYLLABUS_MAX_SUBJECT_NAME_LENGTH = 120;
export const SYLLABUS_MAX_TOPIC_NAME_LENGTH = 160;

export type SyllabusImportSource = 'pdf_heuristic' | 'pdf_ai' | 'role_search_ai';
export type DraftTopicStatus = 'new' | 'link_existing' | 'duplicate';

export interface PdfTextItem {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly pageNumber: number;
}

export interface DraftTopic {
  readonly tempId: string;
  readonly name: string;
  readonly weight: TopicWeight;
  readonly selected: boolean;
  readonly status: DraftTopicStatus;
  readonly existingTopicId?: EntityId;
}

export interface DraftSubject {
  readonly tempId: string;
  readonly name: string;
  readonly existingSubjectId?: EntityId;
  readonly topics: readonly DraftTopic[];
}

export interface SyllabusImportDraft {
  readonly targetExamProfileId: EntityId;
  readonly source: SyllabusImportSource;
  readonly fileName?: string;
  readonly pageCount?: number;
  readonly subjects: readonly DraftSubject[];
}

export interface RawDraftTopicInput {
  readonly tempId?: string;
  readonly name: string;
  readonly weight?: TopicWeight;
  readonly selected?: boolean;
}

export interface RawDraftSubjectInput {
  readonly tempId?: string;
  readonly name: string;
  readonly topics: readonly RawDraftTopicInput[];
}

export interface ImportDiffSummary {
  readonly totalNew: number;
  readonly totalLinkExisting: number;
  readonly totalDuplicate: number;
  readonly selectedNew: number;
  readonly selectedLinkExisting: number;
  readonly totalSelected: number;
  readonly totalIgnored: number;
}

export interface SyllabusParseTopic {
  readonly name: string;
  readonly weight: TopicWeight;
}

export interface SyllabusParseSubject {
  readonly name: string;
  readonly topics: readonly SyllabusParseTopic[];
}

export interface SyllabusParseResult {
  readonly subjects: readonly SyllabusParseSubject[];
  readonly source: SyllabusImportSource;
  readonly warnings: readonly string[];
}

export interface CommitSyllabusImportSummary {
  readonly createdSubjects: number;
  readonly createdTopics: number;
  readonly linkedExistingTopics: number;
  readonly skippedDuplicates: number;
}

export interface RoleSearchQuery {
  readonly role: string;
  readonly agency?: string;
  readonly board?: string;
  readonly level: 'medio' | 'superior';
  readonly area?: string;
}

export type PdfValidationErrorCode =
  | 'INVALID_EXTENSION'
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_MAGIC_BYTES'
  | 'TOO_MANY_PAGES'
  | 'CORRUPTED_OR_ENCRYPTED'
  | 'CANCELLED'
  | 'EXTRACTION_FAILED';

export interface PdfExtractProgress {
  readonly progress: number;
  readonly pageNumber: number;
  readonly totalPages: number;
}

export interface PdfExtractResult {
  readonly pageCount: number;
  readonly items: readonly PdfTextItem[];
}

export interface PdfAbortSignalLike {
  readonly aborted: boolean;
  addEventListener(
    type: 'abort',
    listener: () => void,
    options?: { readonly once?: boolean },
  ): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface PdfExtractOptions {
  readonly signal?: PdfAbortSignalLike;
  readonly onProgress?: (progress: PdfExtractProgress) => void;
}

export interface PdfPipelinePort {
  extractTextItems(buffer: ArrayBuffer, options?: PdfExtractOptions): Promise<PdfExtractResult>;
}

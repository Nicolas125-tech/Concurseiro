import type { EntityId, EntityRecord } from '../ports/storage.port';

export const QUESTION_ANSWER_STATUSES = ['valid', 'annulled', 'changed'] as const;
export type QuestionAnswerStatus = (typeof QUESTION_ANSWER_STATUSES)[number];

export const QUESTION_FORMATS = [
  'multiple_choice_5',
  'multiple_choice_4',
  'cebraspe_tf',
] as const;
export type QuestionFormat = (typeof QUESTION_FORMATS)[number];

export const EXAM_PACKAGE_SOURCES = [
  'pdf_import',
  'manual',
  'starter_public',
] as const;
export type ExamPackageSource = (typeof EXAM_PACKAGE_SOURCES)[number];

export const QUESTION_LEVELS = ['medio', 'superior'] as const;
export type QuestionLevel = (typeof QUESTION_LEVELS)[number];

export const QUESTION_ALTERNATIVE_LETTERS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'C_TF',
  'E_TF',
] as const;
export type QuestionAlternativeLetter = (typeof QUESTION_ALTERNATIVE_LETTERS)[number];

export const QUESTION_MIN_YEAR = 1990;
export const QUESTION_MAX_YEAR = 2030;
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_MAX_DIMENSION_PX = 1600;
export const IMAGE_ALT_TEXT_MAX_LENGTH = 160;
export const QUESTION_STATEMENT_MAX_LENGTH = 8000;
export const QUESTION_ALTERNATIVE_MAX_LENGTH = 2000;
export const SHARED_PASSAGE_MAX_LENGTH = 16_000;
export const EXAM_PACKAGE_TITLE_MAX_LENGTH = 160;
export const OFFICIAL_META_MAX_LENGTH = 120;

export const OBJECT_KEY_WEBP_REGEX = /^[a-f0-9]{64}\.webp$/;

export interface ExamPackage extends EntityRecord {
  readonly title: string;
  readonly board: string;
  readonly year: number;
  readonly agency: string;
  readonly role: string;
  readonly level: QuestionLevel;
  readonly format: QuestionFormat;
  readonly source: ExamPackageSource;
  readonly enabled: boolean;
  readonly isRemovable: boolean;
  readonly questionCount: number;
}

export interface SharedPassage extends EntityRecord {
  readonly examPackageId: EntityId;
  readonly title?: string;
  readonly content: string;
  readonly assetIds: readonly EntityId[];
}

export interface QuestionAsset extends EntityRecord {
  readonly objectKey: string;
  readonly mimeType: 'image/webp';
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly altText: string;
}

export interface QuestionAlternative {
  readonly letter: QuestionAlternativeLetter;
  readonly text: string;
}

export interface Question extends EntityRecord {
  readonly examPackageId: EntityId;
  readonly sharedPassageId?: EntityId;
  readonly questionNumber?: number;
  readonly statement: string;
  readonly alternatives: readonly QuestionAlternative[];
  readonly officialAnswer?: string;
  readonly answerStatus: QuestionAnswerStatus;
  readonly board: string;
  readonly boardKey?: string;
  readonly year: number;
  readonly agency: string;
  readonly agencyKey?: string;
  readonly role: string;
  readonly roleKey?: string;
  readonly subjectId?: EntityId;
  readonly subjectKey?: string;
  readonly topicId?: EntityId;
  readonly topicKey?: string;
  readonly assetIds: readonly EntityId[];
  readonly contentHash: string;
  readonly canonicalKey?: string;
  readonly origin: 'real_exam';
}

export interface OfficialExamMetadata {
  readonly title: string;
  readonly board: string;
  readonly year: number;
  readonly agency: string;
  readonly role: string;
  readonly level: QuestionLevel;
  readonly format: QuestionFormat;
  readonly source: ExamPackageSource;
}

export interface DraftSharedPassage {
  readonly tempId: string;
  readonly title?: string;
  readonly content: string;
  readonly startQuestion?: number;
  readonly endQuestion?: number;
  readonly assetTempIds: readonly string[];
}

export interface DraftQuestionAsset {
  readonly tempId: string;
  readonly objectKey: string;
  readonly mimeType: 'image/webp';
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly altText: string;
}

export interface DraftQuestion {
  readonly tempId: string;
  readonly selected: boolean;
  readonly questionNumber?: number;
  readonly sharedPassageTempId?: string;
  readonly statement: string;
  readonly alternatives: readonly QuestionAlternative[];
  readonly officialAnswer?: string;
  readonly answerStatus: QuestionAnswerStatus;
  readonly board: string;
  readonly year: number;
  readonly agency: string;
  readonly role: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly assetTempIds: readonly string[];
  readonly origin?: 'real_exam';
}

export interface ExamImportDraft {
  readonly packageMeta: OfficialExamMetadata;
  readonly passages: readonly DraftSharedPassage[];
  readonly assets: readonly DraftQuestionAsset[];
  readonly questions: readonly DraftQuestion[];
}

export type QuestionDedupStatus = 'new' | 'duplicate';

export interface ClassifiedDraftQuestion {
  readonly question: DraftQuestion;
  readonly contentHash: string;
  readonly dedupStatus: QuestionDedupStatus;
}

export interface QuestionDedupSummary {
  readonly items: readonly ClassifiedDraftQuestion[];
  readonly newCount: number;
  readonly duplicateCount: number;
}

export interface CommitExamImportSummary {
  readonly examPackageId: EntityId | null;
  readonly added: number;
  readonly skippedDuplicates: number;
  readonly passagesCreated: number;
  readonly assetsCreated: number;
}

export interface ParsedAnswerKeyEntry {
  readonly questionNumber: number;
  readonly answerStatus: QuestionAnswerStatus;
  readonly officialAnswer?: string;
}

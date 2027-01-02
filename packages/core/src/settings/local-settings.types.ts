import type { EntityId, EntityRecord } from '../ports/storage.port';
import type { ErrorEntry } from '../error-notebook/error-notebook.types';
import type { Flashcard, FlashcardDeck } from '../flashcards/flashcards.types';
import type { MicroLesson, TopicMasteryState } from '../learning-mode/learning-mode.types';
import type { TaxonomyAlias } from '../question-bank/taxonomy.types';
import type { MockExamRun } from '../study-engine/mock-exam.types';
import type { QuestionAttempt, QuestionReport } from '../study-engine/question-session.types';
import type { StudyBlock } from '../study-plan/study-plan.types';
import type { AppearancePreferences } from '../theme/appearance.schema';

export type QuestionFormatOption = 'auto' | 'a-e' | 'a-d' | 'cebraspe' | 'mixed';
export type ExamLevelOption = 'medio' | 'superior';
export type ExamProfileStatus = 'active' | 'archived';

export interface UserProfileLocal {
  readonly displayName: string;
  readonly timezone: string;
  readonly updatedAt: string;
}

export interface ExamProfileRecord extends EntityRecord {
  readonly name: string;
  readonly category: string;
  readonly questionFormat: QuestionFormatOption;
  readonly targetExam: string;
  readonly level: ExamLevelOption;
  readonly aiGuidelines: string;
  readonly radarArea: string;
  readonly radarKeywords: readonly string[];
  readonly board?: string;
  readonly examDate?: string | null;
  readonly cutoffScore?: number | null;
  readonly scoringMode?: 'standard' | 'cebraspe';
  readonly status: ExamProfileStatus;
}

export interface BackupSessionLogRecord extends EntityRecord {
  readonly startedAt: string;
  readonly idempotencyKey: string;
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly subjectQuery: string;
  readonly subjectId?: EntityId;
  readonly board?: string;
  readonly mode?:
    | 'standard'
    | 'express_5min'
    | 'pomodoro'
    | 'free_study'
    | 'free_work'
    | 'manual_external';
  readonly focusCategory?: 'study' | 'work';
  readonly durationSeconds?: number;
  readonly durationMinutes?: number;
}

export interface BackupXpEventRecord extends EntityRecord {
  readonly idempotencyKey: string;
  readonly points: number;
  readonly reason: string;
  readonly source?:
    | 'study_block_completed'
    | 'question_answered'
    | 'quick_log'
    | 'error_reviewed'
    | 'flashcard_reviewed'
    | 'mock_exam_completed'
    | 'micro_lesson_completed'
    | 'mission_bonus';
  readonly amount?: number;
  readonly civilDate?: string;
  readonly referenceId?: EntityId;
}

export interface GuaraBackupData {
  readonly profile: UserProfileLocal | null;
  readonly examProfiles: readonly ExamProfileRecord[];
  readonly sessionLogs: readonly BackupSessionLogRecord[];
  readonly xpEvents: readonly BackupXpEventRecord[];
  readonly studyBlocks?: readonly StudyBlock[];
  readonly questionAttempts?: readonly QuestionAttempt[];
  readonly questionReports?: readonly QuestionReport[];
  readonly mockExamRuns?: readonly MockExamRun[];
  readonly errorEntries?: readonly ErrorEntry[];
  readonly flashcardDecks?: readonly FlashcardDeck[];
  readonly flashcards?: readonly Flashcard[];
  readonly learningLessonCache?: readonly MicroLesson[];
  readonly learningProgress?: readonly TopicMasteryState[];
  readonly taxonomy_aliases?: readonly TaxonomyAlias[];
  readonly appearance?: AppearancePreferences;
}

export interface GuaraBackupEnvelope {
  readonly format: 'guara-backup';
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly accountScope: 'local';
  readonly checksumSha256: string;
  readonly data: GuaraBackupData;
}

export const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

export const COMMON_TIMEZONES: readonly string[] = [
  'America/Sao_Paulo',
  'America/Manaus',
  'America/Belem',
  'America/Fortaleza',
  'America/Recife',
  'America/Bahia',
  'America/Cuiaba',
  'America/Campo_Grande',
  'America/Porto_Velho',
  'America/Boa_Vista',
  'America/Rio_Branco',
  'America/Noronha',
  'UTC',
];

export const EXAM_CATEGORIES: readonly string[] = [
  'Administrativa',
  'Fiscal',
  'Tribunais',
  'Policial',
  'Controle',
  'Bancária',
  'Educação',
  'Saúde',
  'Geral',
];

export const QUESTION_FORMAT_OPTIONS: readonly {
  readonly value: QuestionFormatOption;
  readonly label: string;
}[] = [
  { value: 'auto', label: 'Automático' },
  { value: 'a-e', label: 'A-E' },
  { value: 'a-d', label: 'A-D' },
  { value: 'cebraspe', label: 'Certo/Errado' },
  { value: 'mixed', label: 'Misto' },
];

export const EXAM_LEVEL_OPTIONS: readonly {
  readonly value: ExamLevelOption;
  readonly label: string;
}[] = [
  { value: 'medio', label: 'Médio' },
  { value: 'superior', label: 'Superior' },
];

export function resolveDefaultTimezone(): string {
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof detected === 'string' && detected.trim().length > 0) {
      return detected;
    }
  } catch {
    // Fallback para fuso padrão de Brasília.
  }
  return DEFAULT_TIMEZONE;
}

export function getQuestionFormatLabel(format: QuestionFormatOption): string {
  return (
    QUESTION_FORMAT_OPTIONS.find((item) => item.value === format)?.label ?? 'Automático'
  );
}

export function getExamLevelLabel(level: ExamLevelOption): string {
  return EXAM_LEVEL_OPTIONS.find((item) => item.value === level)?.label ?? 'Superior';
}

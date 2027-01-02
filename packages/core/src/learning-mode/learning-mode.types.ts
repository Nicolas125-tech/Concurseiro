import type { EntityId, EntityRecord, IsoTimestamp } from '../ports';

export const LEARNING_EXERCISE_FORMATS = [
  'mcq_commented',
  'true_false',
  'fill_blank_chips',
] as const;

export type LearningExerciseFormat = (typeof LEARNING_EXERCISE_FORMATS)[number];

export const MASTERY_LEVELS = ['beginner', 'practicing', 'mastered'] as const;
export type MasteryLevel = (typeof MASTERY_LEVELS)[number];

export const MASTERY_LEVEL_LABELS: Readonly<Record<MasteryLevel, string>> = {
  beginner: 'Iniciante',
  practicing: 'Praticando',
  mastered: 'Dominado',
};

export const LEARNING_LESSON_KINDS = ['core', 'reinforcement'] as const;
export type LearningLessonKind = (typeof LEARNING_LESSON_KINDS)[number];

export const LEARNING_FIXATION_ORIGIN = 'learning_fixation' as const;

export const MIN_LESSON_MINUTES = 3;
export const MAX_LESSON_MINUTES = 5;

export interface MicroCard {
  readonly id: EntityId;
  readonly title: string;
  readonly body: string;
}

export interface MiniExercise {
  readonly id: EntityId;
  readonly origin: typeof LEARNING_FIXATION_ORIGIN; // literal imutável — nunca 'real_exam' (AC-72)
  readonly format: LearningExerciseFormat;
  readonly prompt: string;
  readonly options?: readonly string[];
  readonly chips?: readonly string[];
  readonly correctAnswer: string;
  readonly hint: string;
  readonly explanationDetailed: string; // Iniciante (AC-71)
  readonly explanationConcise: string; // Dominado (AC-71)
}

export interface MicroLesson extends EntityRecord {
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly kind: LearningLessonKind;
  readonly title: string;
  readonly estimatedMinutes: number; // 3..5 min
  readonly cacheKey: string; // único por accountId
  readonly cards: readonly MicroCard[];
  readonly exercises: readonly MiniExercise[];
}

export interface TopicMasteryState extends EntityRecord {
  readonly topicId: EntityId;
  readonly subjectId: EntityId;
  readonly masteryLevel: MasteryLevel;
  readonly completedLessonsCount: number;
  readonly firstTryAccuracyPercent: number; // 0..100
  readonly lastCompletedAt?: IsoTimestamp;
}

export interface LessonRunState {
  readonly lessonId: EntityId;
  readonly totalExercises: number;
  readonly pendingQueue: readonly MiniExercise[];
  readonly requeuedIds: readonly EntityId[];
  readonly firstTryResults: Readonly<Record<string, boolean>>;
  readonly correctExerciseIds: readonly EntityId[];
  readonly comboCount: number; // zera no erro; zero vidas punitivas (AC-63)
  readonly maxComboCount: number;
  readonly requeuedCount: number;
  readonly isRepracticePass: boolean;
  readonly completed: boolean;
  readonly firstTryAccuracyPercent: number; // 0..100
}

export interface AnswerExerciseResult {
  readonly run: LessonRunState;
  readonly exercise: MiniExercise;
  readonly isCorrect: boolean;
  readonly normalizedAnswer: string;
  readonly explanation: string;
  readonly requeued: boolean;
  readonly comboCount: number;
  readonly completed: boolean;
}

export function isLearningExerciseFormat(value: unknown): value is LearningExerciseFormat {
  return (
    value === 'mcq_commented' ||
    value === 'true_false' ||
    value === 'fill_blank_chips'
  );
}

export function isMasteryLevel(value: unknown): value is MasteryLevel {
  return value === 'beginner' || value === 'practicing' || value === 'mastered';
}

export function isLearningLessonKind(value: unknown): value is LearningLessonKind {
  return value === 'core' || value === 'reinforcement';
}

function isNonEmptyString(value: unknown, maxLen = 2000): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

export function isValidMicroCard(raw: unknown): raw is MicroCard {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const c = raw as Record<string, unknown>;
  return (
    isNonEmptyString(c.id, 160) &&
    isNonEmptyString(c.title, 140) &&
    isNonEmptyString(c.body, 2000)
  );
}

export function isValidMiniExercise(raw: unknown): raw is MiniExercise {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const e = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(e.id, 160) ||
    e.origin !== LEARNING_FIXATION_ORIGIN ||
    !isLearningExerciseFormat(e.format) ||
    !isNonEmptyString(e.prompt, 1000) ||
    !isNonEmptyString(e.correctAnswer, 300) ||
    !isNonEmptyString(e.hint, 500) ||
    !isNonEmptyString(e.explanationDetailed, 1500) ||
    !isNonEmptyString(e.explanationConcise, 600)
  ) {
    return false;
  }

  if (e.options !== undefined) {
    if (!Array.isArray(e.options) || e.options.some((item) => !isNonEmptyString(item, 300))) {
      return false;
    }
  }
  if (e.chips !== undefined) {
    if (!Array.isArray(e.chips) || e.chips.some((item) => !isNonEmptyString(item, 120))) {
      return false;
    }
  }

  if (e.format === 'mcq_commented' && (!Array.isArray(e.options) || e.options.length < 2)) {
    return false;
  }
  if (e.format === 'fill_blank_chips' && (!Array.isArray(e.chips) || e.chips.length < 1)) {
    return false;
  }
  return true;
}

export function isValidMicroLessonRecord(raw: unknown): raw is MicroLesson {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const l = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(l.id, 160) ||
    !isNonEmptyString(l.accountId, 120) ||
    !isNonEmptyString(l.createdAt, 64) ||
    !isNonEmptyString(l.updatedAt, 64) ||
    typeof l.revision !== 'number' ||
    !Number.isInteger(l.revision) ||
    l.revision < 0 ||
    !isNonEmptyString(l.subjectId, 160) ||
    !isNonEmptyString(l.topicId, 160) ||
    !isLearningLessonKind(l.kind) ||
    !isNonEmptyString(l.title, 180) ||
    typeof l.estimatedMinutes !== 'number' ||
    !Number.isInteger(l.estimatedMinutes) ||
    l.estimatedMinutes < MIN_LESSON_MINUTES ||
    l.estimatedMinutes > MAX_LESSON_MINUTES ||
    !isNonEmptyString(l.cacheKey, 200) ||
    !Array.isArray(l.cards) ||
    l.cards.length < 1 ||
    l.cards.length > 6 ||
    !Array.isArray(l.exercises) ||
    l.exercises.length < 1 ||
    l.exercises.length > 8
  ) {
    return false;
  }

  return l.cards.every(isValidMicroCard) && l.exercises.every(isValidMiniExercise);
}

export function isValidTopicMasteryState(raw: unknown): raw is TopicMasteryState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const p = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(p.id, 160) ||
    !isNonEmptyString(p.accountId, 120) ||
    !isNonEmptyString(p.createdAt, 64) ||
    !isNonEmptyString(p.updatedAt, 64) ||
    typeof p.revision !== 'number' ||
    !Number.isInteger(p.revision) ||
    p.revision < 0 ||
    !isNonEmptyString(p.topicId, 160) ||
    !isNonEmptyString(p.subjectId, 160) ||
    !isMasteryLevel(p.masteryLevel) ||
    typeof p.completedLessonsCount !== 'number' ||
    !Number.isInteger(p.completedLessonsCount) ||
    p.completedLessonsCount < 0 ||
    typeof p.firstTryAccuracyPercent !== 'number' ||
    !Number.isFinite(p.firstTryAccuracyPercent) ||
    p.firstTryAccuracyPercent < 0 ||
    p.firstTryAccuracyPercent > 100
  ) {
    return false;
  }
  if (p.lastCompletedAt !== undefined && !isNonEmptyString(p.lastCompletedAt, 64)) {
    return false;
  }
  return true;
}

export function buildLessonCacheKey(params: {
  readonly kind: LearningLessonKind;
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly variant?: string;
}): string {
  const variant = (params.variant ?? 'default').trim().toLowerCase().replace(/[^a-z0-9:_-]+/g, '-');
  return `${params.kind}:${params.subjectId}:${params.topicId}:${variant}`.slice(0, 200);
}

import type { AccountId, EntityId, IsoTimestamp } from '../ports';
import type {
  AnswerExerciseResult,
  LessonRunState,
  MasteryLevel,
  MicroLesson,
  MiniExercise,
  TopicMasteryState,
} from './learning-mode.types';

export function normalizeExerciseAnswer(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function clampNonNegativeInt(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function clampPercent(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

function computeFirstTryAccuracy(
  totalExercises: number,
  firstTryResults: Readonly<Record<string, boolean>>,
): number {
  const safeTotal = clampNonNegativeInt(totalExercises);
  if (safeTotal === 0) {
    return 0;
  }
  let hits = 0;
  for (const val of Object.values(firstTryResults)) {
    if (val) {
      hits += 1;
    }
  }
  return clampPercent((hits / safeTotal) * 100);
}

export function adaptExplanationDepth(
  exercise: Pick<MiniExercise, 'explanationDetailed' | 'explanationConcise' | 'hint'>,
  masteryLevel: MasteryLevel,
): string {
  if (masteryLevel === 'beginner') {
    return exercise.explanationDetailed;
  }
  if (masteryLevel === 'mastered') {
    return exercise.explanationConcise;
  }
  const concise = exercise.explanationConcise.trim();
  const hint = exercise.hint.trim();
  if (!hint) {
    return concise;
  }
  return `${concise} Atenção: ${hint}`;
}

export function computeTopicMasteryLevel(params: {
  readonly completedLessonsCount: number;
  readonly firstTryAccuracyPercent: number;
}): MasteryLevel {
  const completed = clampNonNegativeInt(params.completedLessonsCount);
  const accuracy = clampPercent(params.firstTryAccuracyPercent);

  if (completed >= 3 && accuracy >= 80) {
    return 'mastered';
  }
  if ((completed >= 1 && accuracy >= 50) || completed >= 2) {
    return 'practicing';
  }
  return 'beginner';
}

export function computeNextTopicMasteryState(params: {
  readonly existing: TopicMasteryState | null;
  readonly id: EntityId;
  readonly accountId: AccountId;
  readonly topicId: EntityId;
  readonly subjectId: EntityId;
  readonly lessonFirstTryAccuracyPercent: number;
  readonly nowIso: IsoTimestamp;
}): TopicMasteryState {
  const prevCount = clampNonNegativeInt(params.existing?.completedLessonsCount ?? 0);
  const prevAccuracy = clampPercent(params.existing?.firstTryAccuracyPercent ?? 0);
  const lessonAccuracy = clampPercent(params.lessonFirstTryAccuracyPercent);

  const nextCount = prevCount + 1;
  const nextAccuracy = clampPercent((prevAccuracy * prevCount + lessonAccuracy) / nextCount);
  const masteryLevel = computeTopicMasteryLevel({
    completedLessonsCount: nextCount,
    firstTryAccuracyPercent: nextAccuracy,
  });

  return {
    id: params.existing?.id ?? params.id,
    accountId: params.accountId,
    createdAt: params.existing?.createdAt ?? params.nowIso,
    updatedAt: params.nowIso,
    deletedAt: null,
    revision: (params.existing?.revision ?? 0) + 1,
    topicId: params.topicId,
    subjectId: params.subjectId,
    masteryLevel,
    completedLessonsCount: nextCount,
    firstTryAccuracyPercent: nextAccuracy,
    lastCompletedAt: params.nowIso,
  };
}

export function createLessonRun(lesson: MicroLesson): LessonRunState {
  const queue = lesson.exercises.map((item) => ({ ...item }));
  return {
    lessonId: lesson.id,
    totalExercises: queue.length,
    pendingQueue: queue,
    requeuedIds: [],
    firstTryResults: {},
    correctExerciseIds: [],
    comboCount: 0,
    maxComboCount: 0,
    requeuedCount: 0,
    isRepracticePass: false,
    completed: queue.length === 0,
    firstTryAccuracyPercent: 0,
  };
}

export function answerExercise(params: {
  readonly run: LessonRunState;
  readonly answer: string;
  readonly masteryLevel?: MasteryLevel;
}): AnswerExerciseResult {
  const { run, answer } = params;
  const current = run.pendingQueue[0];
  if (!current) {
    throw new Error('Não há mini-exercícios pendentes nesta micro-lição.');
  }

  const normalizedAnswer = normalizeExerciseAnswer(answer);
  const normalizedExpected = normalizeExerciseAnswer(current.correctAnswer);
  const isCorrect = normalizedAnswer.length > 0 && normalizedAnswer === normalizedExpected;
  const rest = run.pendingQueue.slice(1);

  const hasFirstTry = Object.prototype.hasOwnProperty.call(run.firstTryResults, current.id);
  const firstTryResults = hasFirstTry
    ? run.firstTryResults
    : { ...run.firstTryResults, [current.id]: isCorrect };

  const explanation = adaptExplanationDepth(current, params.masteryLevel ?? 'beginner');

  if (isCorrect) {
    const nextCombo = run.comboCount + 1;
    const nextMaxCombo = Math.max(run.maxComboCount, nextCombo);
    const correctSet = new Set<EntityId>(run.correctExerciseIds);
    correctSet.add(current.id);
    const completed = rest.length === 0;
    const nextHead = rest[0];
    const nextRepractice = nextHead ? run.requeuedIds.includes(nextHead.id) : false;

    const nextRun: LessonRunState = {
      ...run,
      pendingQueue: rest,
      firstTryResults,
      correctExerciseIds: Array.from(correctSet),
      comboCount: nextCombo,
      maxComboCount: nextMaxCombo,
      isRepracticePass: nextRepractice,
      completed,
      firstTryAccuracyPercent: computeFirstTryAccuracy(run.totalExercises, firstTryResults),
    };

    return {
      run: nextRun,
      exercise: current,
      isCorrect: true,
      normalizedAnswer,
      explanation,
      requeued: false,
      comboCount: nextCombo,
      completed,
    };
  }

  // Sem vidas punitivas: zera combo e re-enfileira ao final da mesma lição (AC-63).
  const nextQueue = [...rest, current];
  const requeuedSet = new Set<EntityId>(run.requeuedIds);
  requeuedSet.add(current.id);
  const nextHead = nextQueue[0];
  const nextRepractice = nextHead ? requeuedSet.has(nextHead.id) : true;

  const nextRun: LessonRunState = {
    ...run,
    pendingQueue: nextQueue,
    requeuedIds: Array.from(requeuedSet),
    firstTryResults,
    comboCount: 0,
    requeuedCount: run.requeuedCount + 1,
    isRepracticePass: nextRepractice,
    completed: false,
    firstTryAccuracyPercent: computeFirstTryAccuracy(run.totalExercises, firstTryResults),
  };

  return {
    run: nextRun,
    exercise: current,
    isCorrect: false,
    normalizedAnswer,
    explanation,
    requeued: true,
    comboCount: 0,
    completed: false,
  };
}

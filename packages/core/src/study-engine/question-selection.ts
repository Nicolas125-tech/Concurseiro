import type { EntityId } from '../ports';
import type { ExamPackage, Question } from '../question-bank/question-bank.types';
import { TOPIC_WEIGHT_VALUES, type ExamTopicLink, type TopicWeight } from '../syllabus/syllabus.types';
import {
  QUESTION_SESSION_DEFAULT_TARGET_ACCURACY,
  type QuestionAttempt,
  type QuestionSessionVolume,
} from './question-session.types';

const MS_PER_DAY = 86_400_000;

export interface QuestionWeightScoreInput {
  readonly weight: TopicWeight;
  readonly totalValidAttempts: number;
  readonly correctAttempts: number;
  readonly lastAttemptMs: number | null;
  readonly nowMs: number;
  readonly finalSprint?: boolean;
  readonly isDueReview?: boolean;
}

export interface QuestionRankingOptions {
  readonly finalSprint?: boolean;
  readonly dueReviewQuestionIds?: readonly EntityId[];
  readonly dueReviewTopicIds?: readonly EntityId[];
}

export interface QuestionSelectionFilters {
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly board?: string;
  readonly year?: number;
  readonly volume: QuestionSessionVolume;
  readonly targetAccuracyPercent?: number;
}

export interface SelectWeightedQuestionsInput {
  readonly questions: readonly Question[];
  readonly packages: readonly ExamPackage[];
  readonly attempts: readonly QuestionAttempt[];
  readonly examTopicLinks: readonly ExamTopicLink[];
  readonly filters: QuestionSelectionFilters;
  readonly nowMs: number;
  readonly finalSprint?: boolean;
  readonly dueReviewQuestionIds?: readonly EntityId[];
  readonly dueReviewTopicIds?: readonly EntityId[];
}

export interface SelectReinforcementQuestionsInput extends SelectWeightedQuestionsInput {
  readonly openErrorQuestionIds?: readonly EntityId[];
  readonly openErrorTopicIds?: readonly EntityId[];
}

export interface AttemptAccuracySummary {
  readonly total: number;
  readonly valid: number;
  readonly annulled: number;
  readonly correct: number;
  readonly accuracyPercent: number;
}

interface QuestionAttemptStats {
  totalValid: number;
  correct: number;
  lastAttemptMs: number | null;
}

function buildQuestionStatsMap(
  attempts: readonly QuestionAttempt[],
): Map<EntityId, QuestionAttemptStats> {
  const map = new Map<EntityId, QuestionAttemptStats>();
  for (const attempt of attempts) {
    if (attempt.deletedAt) {
      continue;
    }
    const existing = map.get(attempt.questionId) ?? {
      totalValid: 0,
      correct: 0,
      lastAttemptMs: null,
    };
    const attemptMs = Date.parse(attempt.createdAt);
    if (Number.isFinite(attemptMs)) {
      existing.lastAttemptMs =
        existing.lastAttemptMs === null
          ? attemptMs
          : Math.max(existing.lastAttemptMs, attemptMs);
    }
    if (attempt.isCorrect !== null) {
      existing.totalValid += 1;
      if (attempt.isCorrect) {
        existing.correct += 1;
      }
    }
    map.set(attempt.questionId, existing);
  }
  return map;
}

function buildTopicAccuracyMap(
  attempts: readonly QuestionAttempt[],
): Map<EntityId, { totalValid: number; correct: number }> {
  const map = new Map<EntityId, { totalValid: number; correct: number }>();
  for (const attempt of attempts) {
    if (attempt.deletedAt || !attempt.topicId || attempt.isCorrect === null) {
      continue;
    }
    const existing = map.get(attempt.topicId) ?? { totalValid: 0, correct: 0 };
    existing.totalValid += 1;
    if (attempt.isCorrect) {
      existing.correct += 1;
    }
    map.set(attempt.topicId, existing);
  }
  return map;
}

function resolveQuestionWeight(
  question: Question,
  links: readonly ExamTopicLink[],
): TopicWeight {
  if (question.topicId) {
    const topicLink = links.find((link) => !link.deletedAt && link.topicId === question.topicId);
    if (topicLink) {
      return topicLink.weight;
    }
  }
  if (question.subjectId) {
    let best: TopicWeight | null = null;
    for (const link of links) {
      if (link.deletedAt || link.subjectId !== question.subjectId) {
        continue;
      }
      if (!best || TOPIC_WEIGHT_VALUES[link.weight] > TOPIC_WEIGHT_VALUES[best]) {
        best = link.weight;
      }
    }
    if (best) {
      return best;
    }
  }
  return 'low';
}

export function scoreQuestionWeight(input: QuestionWeightScoreInput): number {
  const weightValue = TOPIC_WEIGHT_VALUES[input.weight] ?? 1;
  const weightMultiplier = input.finalSprint && input.weight === 'high' ? 2 : 1;
  const weightComponent = weightValue * 2 * weightMultiplier;
  const dueReviewBonus = input.isDueReview ? (input.finalSprint ? 8 : 4) : 0;

  const weaknessComponent =
    input.totalValidAttempts <= 0
      ? 1.5
      : (1 - Math.min(input.correctAttempts, input.totalValidAttempts) / input.totalValidAttempts) * 3;

  const recencyComponent =
    input.lastAttemptMs === null || !Number.isFinite(input.lastAttemptMs)
      ? 2
      : Math.min(Math.max(0, (input.nowMs - input.lastAttemptMs) / MS_PER_DAY) / 7, 2);

  return Number((weightComponent + dueReviewBonus + weaknessComponent + recencyComponent).toFixed(6));
}

export function filterEligibleRealQuestions(
  questions: readonly Question[],
  packages: readonly ExamPackage[],
  filters: Omit<QuestionSelectionFilters, 'volume' | 'targetAccuracyPercent'>,
): readonly Question[] {
  const enabledPackageIds = new Set<EntityId>();
  for (const pkg of packages) {
    if (!pkg.deletedAt && pkg.enabled) {
      enabledPackageIds.add(pkg.id);
    }
  }

  const normalizedBoard = filters.board?.trim().toLowerCase() ?? '';
  const hasSubject = Boolean(filters.subjectId?.trim());
  const hasTopic = Boolean(filters.topicId?.trim());

  return questions.filter((question) => {
    if (question.deletedAt) {
      return false;
    }
    if (question.origin !== 'real_exam') {
      return false;
    }
    if (!enabledPackageIds.has(question.examPackageId)) {
      return false;
    }
    if (hasSubject && question.subjectId !== filters.subjectId) {
      return false;
    }
    if (hasTopic && question.topicId !== filters.topicId) {
      return false;
    }
    if (normalizedBoard && question.board.trim().toLowerCase() !== normalizedBoard) {
      return false;
    }
    if (filters.year !== undefined && question.year !== filters.year) {
      return false;
    }
    return true;
  });
}

export function rankQuestions(
  eligible: readonly Question[],
  attempts: readonly QuestionAttempt[],
  examTopicLinks: readonly ExamTopicLink[],
  nowMs: number,
  limit: number,
  options: QuestionRankingOptions = {},
): readonly Question[] {
  const statsMap = buildQuestionStatsMap(attempts);
  const dueQuestions = new Set(options.dueReviewQuestionIds ?? []);
  const dueTopics = new Set(options.dueReviewTopicIds ?? []);
  const scored = eligible.map((question) => {
    const stats = statsMap.get(question.id) ?? {
      totalValid: 0,
      correct: 0,
      lastAttemptMs: null,
    };
    const weight = resolveQuestionWeight(question, examTopicLinks);
    const isDueReview =
      dueQuestions.has(question.id) ||
      (question.topicId !== undefined && dueTopics.has(question.topicId));
    return {
      question,
      score: scoreQuestionWeight({
        weight,
        totalValidAttempts: stats.totalValid,
        correctAttempts: stats.correct,
        lastAttemptMs: stats.lastAttemptMs,
        nowMs,
        ...(options.finalSprint !== undefined ? { finalSprint: options.finalSprint } : {}),
        ...(isDueReview ? { isDueReview: true } : {}),
      }),
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.question.questionNumber ?? 9999) - (b.question.questionNumber ?? 9999) ||
      a.question.id.localeCompare(b.question.id),
  );

  return scored.slice(0, limit).map((entry) => entry.question);
}

export function selectWeightedQuestions(
  input: SelectWeightedQuestionsInput,
): readonly Question[] {
  const eligible = filterEligibleRealQuestions(input.questions, input.packages, input.filters);
  return rankQuestions(
    eligible,
    input.attempts,
    input.examTopicLinks,
    input.nowMs,
    input.filters.volume,
    {
      ...(input.finalSprint !== undefined ? { finalSprint: input.finalSprint } : {}),
      ...(input.dueReviewQuestionIds ? { dueReviewQuestionIds: input.dueReviewQuestionIds } : {}),
      ...(input.dueReviewTopicIds ? { dueReviewTopicIds: input.dueReviewTopicIds } : {}),
    },
  );
}

export function selectReinforcementQuestions(
  input: SelectReinforcementQuestionsInput,
): readonly Question[] {
  const targetPercent =
    input.filters.targetAccuracyPercent ?? QUESTION_SESSION_DEFAULT_TARGET_ACCURACY;
  const openErrorQuestions = new Set(input.openErrorQuestionIds ?? []);
  const openErrorTopics = new Set(input.openErrorTopicIds ?? []);
  const topicAccuracy = buildTopicAccuracyMap(input.attempts);

  const eligible = filterEligibleRealQuestions(input.questions, input.packages, input.filters);
  const reinforced = eligible.filter((question) => {
    if (openErrorQuestions.has(question.id)) {
      return true;
    }
    if (question.topicId && openErrorTopics.has(question.topicId)) {
      return true;
    }
    if (question.topicId) {
      const stats = topicAccuracy.get(question.topicId);
      if (stats && stats.totalValid > 0) {
        const percent = (stats.correct / stats.totalValid) * 100;
        return percent < targetPercent;
      }
    }
    return false;
  });

  return rankQuestions(
    reinforced,
    input.attempts,
    input.examTopicLinks,
    input.nowMs,
    input.filters.volume,
    {
      ...(input.finalSprint !== undefined ? { finalSprint: input.finalSprint } : {}),
      ...(input.dueReviewQuestionIds ? { dueReviewQuestionIds: input.dueReviewQuestionIds } : {}),
      ...(input.dueReviewTopicIds ? { dueReviewTopicIds: input.dueReviewTopicIds } : {}),
    },
  );
}

export function computeAttemptAccuracy(
  attempts: readonly Pick<QuestionAttempt, 'isCorrect'>[],
): AttemptAccuracySummary {
  let total = 0;
  let valid = 0;
  let annulled = 0;
  let correct = 0;

  for (const attempt of attempts) {
    total += 1;
    if (attempt.isCorrect === null) {
      annulled += 1;
      continue;
    }
    valid += 1;
    if (attempt.isCorrect) {
      correct += 1;
    }
  }

  return {
    total,
    valid,
    annulled,
    correct,
    accuracyPercent: valid === 0 ? 0 : Math.round((correct / valid) * 100),
  };
}

import type { AccountId, EntityId } from '../ports';
import type { QuestionAttempt } from '../study-engine/question-session.types';
import type { Subject } from '../syllabus/syllabus.types';
import type { AccuracyTone, SubjectAccuracyStat } from './dashboard.types';

function computeSafePercent(correctCount: number, totalAnswered: number): number {
  if (totalAnswered <= 0 || !Number.isFinite(correctCount) || !Number.isFinite(totalAnswered)) {
    return 0;
  }
  const raw = Math.round((correctCount / totalAnswered) * 100);
  if (!Number.isFinite(raw)) {
    return 0;
  }
  return Math.min(100, Math.max(0, raw));
}

export function classifyAccuracyTone(percent: number): AccuracyTone {
  const safe = Number.isFinite(percent) ? percent : 0;
  if (safe >= 70) {
    return 'success';
  }
  if (safe >= 50) {
    return 'warning';
  }
  return 'danger';
}

/**
 * Calcula taxa de acerto por matéria usando exclusivamente tentativas válidas
 * (ignorando questões anuladas com `isCorrect === null` e isolando por `accountId`).
 */
export function computeSubjectAccuracyStats(
  attempts: readonly QuestionAttempt[],
  subjects: readonly Subject[],
  accountId?: AccountId,
): readonly SubjectAccuracyStat[] {
  const buckets = new Map<
    EntityId,
    { subjectName: string; totalAnswered: number; correctCount: number }
  >();
  const deletedSubjectIds = new Set<EntityId>();

  for (const subject of subjects) {
    if (accountId !== undefined && subject.accountId !== accountId) {
      continue;
    }
    if (subject.deletedAt) {
      deletedSubjectIds.add(subject.id);
      continue;
    }
    buckets.set(subject.id, {
      subjectName: subject.name,
      totalAnswered: 0,
      correctCount: 0,
    });
  }

  for (const attempt of attempts) {
    if (attempt.deletedAt) {
      continue;
    }
    if (accountId !== undefined && attempt.accountId !== accountId) {
      continue;
    }
    // Ignora questões anuladas ou sem correção booleana.
    if (attempt.isCorrect === null || typeof attempt.isCorrect !== 'boolean') {
      continue;
    }
    const subjectId = attempt.subjectId;
    if (!subjectId || deletedSubjectIds.has(subjectId)) {
      continue;
    }

    let bucket = buckets.get(subjectId);
    if (!bucket) {
      bucket = {
        subjectName: 'Outras matérias',
        totalAnswered: 0,
        correctCount: 0,
      };
      buckets.set(subjectId, bucket);
    }

    bucket.totalAnswered += 1;
    if (attempt.isCorrect) {
      bucket.correctCount += 1;
    }
  }

  const stats: SubjectAccuracyStat[] = [];
  for (const [subjectId, bucket] of buckets.entries()) {
    stats.push({
      subjectId,
      subjectName: bucket.subjectName,
      totalAnswered: bucket.totalAnswered,
      correctCount: bucket.correctCount,
      accuracyPercent: computeSafePercent(bucket.correctCount, bucket.totalAnswered),
    });
  }

  return stats.sort((a, b) => {
    const byVolume = b.totalAnswered - a.totalAnswered;
    if (byVolume !== 0) {
      return byVolume;
    }
    return a.subjectName.localeCompare(b.subjectName, 'pt-BR');
  });
}

export function computeOverallAccuracy(
  stats: readonly SubjectAccuracyStat[],
): {
  readonly totalAnswered: number;
  readonly correctCount: number;
  readonly accuracyPercent: number;
} {
  let totalAnswered = 0;
  let correctCount = 0;
  for (const stat of stats) {
    if (Number.isFinite(stat.totalAnswered) && stat.totalAnswered > 0) {
      totalAnswered += stat.totalAnswered;
    }
    if (Number.isFinite(stat.correctCount) && stat.correctCount > 0) {
      correctCount += stat.correctCount;
    }
  }
  const safeCorrect = Math.min(totalAnswered, correctCount);
  return {
    totalAnswered,
    correctCount: safeCorrect,
    accuracyPercent: computeSafePercent(safeCorrect, totalAnswered),
  };
}

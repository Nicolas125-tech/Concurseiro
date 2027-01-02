import type { AccountId } from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import type { QuestionAttempt } from '../study-engine/question-session.types';
import type { Subject } from '../syllabus/syllabus.types';
import type { MasteryBadgeTier, SubjectMasteryBadge } from './gamification.types';

const TIER_ORDER: Readonly<Record<MasteryBadgeTier, number>> = {
  gold: 3,
  silver: 2,
  bronze: 1,
};

const TIER_LABELS: Readonly<Record<MasteryBadgeTier, 'Bronze' | 'Prata' | 'Ouro'>> = {
  bronze: 'Bronze',
  silver: 'Prata',
  gold: 'Ouro',
};

function resolveTier(
  totalQuestions: number,
  accuracyPercent: number,
): MasteryBadgeTier | null {
  if (totalQuestions >= 60 && accuracyPercent >= 85) {
    return 'gold';
  }
  if (totalQuestions >= 30 && accuracyPercent >= 75) {
    return 'silver';
  }
  if (totalQuestions >= 10 && accuracyPercent >= 60) {
    return 'bronze';
  }
  return null;
}

export interface ComputeSubjectMasteryBadgesInput {
  readonly accountId: AccountId;
  readonly subjects: readonly Subject[];
  readonly questionAttempts: readonly QuestionAttempt[];
  readonly sessionLogs: readonly BackupSessionLogRecord[];
}

export function computeSubjectMasteryBadges(
  input: ComputeSubjectMasteryBadgesInput,
): readonly SubjectMasteryBadge[] {
  const { accountId, subjects, questionAttempts, sessionLogs } = input;
  const subjectNames = new Map<string, string>();
  for (const subject of subjects) {
    if (!subject.deletedAt && subject.accountId === accountId) {
      subjectNames.set(subject.id, subject.name);
    }
  }

  const stats = new Map<string, { total: number; correct: number }>();

  for (const attempt of questionAttempts) {
    if (
      attempt.deletedAt ||
      attempt.accountId !== accountId ||
      !attempt.subjectId ||
      attempt.isCorrect === null
    ) {
      continue;
    }
    const current = stats.get(attempt.subjectId) ?? { total: 0, correct: 0 };
    current.total += 1;
    if (attempt.isCorrect) {
      current.correct += 1;
    }
    stats.set(attempt.subjectId, current);
  }

  for (const log of sessionLogs) {
    if (
      log.deletedAt ||
      log.accountId !== accountId ||
      !log.subjectId ||
      log.totalQuestions <= 0 ||
      log.idempotencyKey.startsWith('question-session:') ||
      log.idempotencyKey.startsWith('mock-exam-log:')
    ) {
      continue;
    }
    const total = Math.floor(log.totalQuestions);
    const correct = Math.min(total, Math.max(0, Math.floor(log.correctQuestions)));
    const current = stats.get(log.subjectId) ?? { total: 0, correct: 0 };
    current.total += total;
    current.correct += correct;
    stats.set(log.subjectId, current);
  }

  const badges: SubjectMasteryBadge[] = [];
  for (const [subjectId, entry] of stats.entries()) {
    const subjectName = subjectNames.get(subjectId);
    if (!subjectName || entry.total <= 0) {
      continue;
    }
    const accuracyPercent = Math.round((entry.correct / entry.total) * 100);
    const tier = resolveTier(entry.total, accuracyPercent);
    if (!tier) {
      continue;
    }
    badges.push({
      subjectId,
      subjectName,
      tier,
      tierLabel: TIER_LABELS[tier],
      totalQuestions: entry.total,
      correctQuestions: entry.correct,
      accuracyPercent,
    });
  }

  badges.sort((a, b) => {
    const byTier = TIER_ORDER[b.tier] - TIER_ORDER[a.tier];
    if (byTier !== 0) return byTier;
    const byAcc = b.accuracyPercent - a.accuracyPercent;
    if (byAcc !== 0) return byAcc;
    return a.subjectName.localeCompare(b.subjectName, 'pt-BR');
  });

  return badges;
}

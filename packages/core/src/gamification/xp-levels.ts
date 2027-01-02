import {
  XP_SOURCE_MAX_AMOUNTS,
  type LevelProgress,
  type XpSource,
} from './gamification.types';

export type CalculateXpForSourceInput =
  | { readonly source: 'study_block_completed' }
  | { readonly source: 'question_answered'; readonly isCorrect: boolean }
  | { readonly source: 'quick_log'; readonly correctQuestions: number }
  | { readonly source: 'error_reviewed'; readonly graduated?: boolean }
  | { readonly source: 'flashcard_reviewed' }
  | { readonly source: 'mock_exam_completed' }
  | { readonly source: 'micro_lesson_completed'; readonly comboCount?: number }
  | { readonly source: 'mission_bonus'; readonly rewardXp: number };

function safeNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

export function isValidXpAmount(source: XpSource, amount: unknown): amount is number {
  return (
    typeof amount === 'number' &&
    Number.isFinite(amount) &&
    Number.isInteger(amount) &&
    amount > 0 &&
    amount <= XP_SOURCE_MAX_AMOUNTS[source]
  );
}

export function calculateXpForSource(input: CalculateXpForSourceInput): number {
  switch (input.source) {
    case 'study_block_completed':
      return 25;
    case 'question_answered':
      return input.isCorrect ? 10 : 5;
    case 'quick_log': {
      const correct = safeNonNegativeInt(input.correctQuestions);
      return Math.min(XP_SOURCE_MAX_AMOUNTS.quick_log, 15 + correct * 2);
    }
    case 'error_reviewed':
      return input.graduated ? 30 : 10;
    case 'flashcard_reviewed':
      return 5;
    case 'mock_exam_completed':
      return 100;
    case 'micro_lesson_completed': {
      const combo = safeNonNegativeInt(input.comboCount ?? 0);
      return Math.min(XP_SOURCE_MAX_AMOUNTS.micro_lesson_completed, 30 + combo * 5);
    }
    case 'mission_bonus': {
      const bonus = Math.max(1, safeNonNegativeInt(input.rewardXp));
      return Math.min(XP_SOURCE_MAX_AMOUNTS.mission_bonus, bonus);
    }
  }
}

/**
 * XP acumulado necessário para atingir o nível `level` (L >= 1):
 * L1 -> 0, L2 -> 100, L3 -> 250, L4 -> 450, L5 -> 700.
 * Cada nível pede 100 + (L - 1) * 50 XP para avançar.
 */
export function getCumulativeXpForLevel(level: number): number {
  const safeLevel = Number.isFinite(level) && level > 1 ? Math.floor(level) : 1;
  return 25 * (safeLevel - 1) * (safeLevel + 2);
}

export function getXpSpanForLevel(level: number): number {
  const safeLevel = Number.isFinite(level) && level > 1 ? Math.floor(level) : 1;
  return 100 + (safeLevel - 1) * 50;
}

export function calculateLevelFromXp(rawTotalXp: number): LevelProgress {
  if (typeof rawTotalXp !== 'number' || !Number.isFinite(rawTotalXp) || rawTotalXp <= 0) {
    return {
      totalXp: 0,
      level: 1,
      currentLevelXp: 0,
      nextLevelXp: getXpSpanForLevel(1),
      progressPercent: 0,
    };
  }

  const totalXp = Math.floor(rawTotalXp);
  // Fórmula fechada O(1): 25(L-1)(L+2) <= totalXp
  let level = Math.max(1, Math.floor((-1 + Math.sqrt(9 + (4 * totalXp) / 25)) / 2));

  while (getCumulativeXpForLevel(level + 1) <= totalXp) {
    level += 1;
  }
  while (level > 1 && getCumulativeXpForLevel(level) > totalXp) {
    level -= 1;
  }

  const levelFloorXp = getCumulativeXpForLevel(level);
  const nextLevelXp = getXpSpanForLevel(level);
  const currentLevelXp = Math.max(0, totalXp - levelFloorXp);
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.floor((currentLevelXp / nextLevelXp) * 100)),
  );

  return {
    totalXp,
    level,
    currentLevelXp,
    nextLevelXp,
    progressPercent,
  };
}

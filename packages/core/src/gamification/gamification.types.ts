import type { AccountId, EntityId, EntityRecord } from '../ports';

export const XP_SOURCES = [
  'study_block_completed',
  'question_answered',
  'quick_log',
  'error_reviewed',
  'flashcard_reviewed',
  'mock_exam_completed',
  'micro_lesson_completed',
  'mission_bonus',
] as const;

export type XpSource = (typeof XP_SOURCES)[number];

export const GAMIFICATION_PREFS_SETTING_KEY = 'gamification_prefs';

export const WEEKLY_SHIELD_LIMIT_RANGE = { min: 0, max: 3 } as const;
export const DAILY_QUESTIONS_GOAL_RANGE = { min: 5, max: 200 } as const;
export const WEEKLY_HOURS_GOAL_RANGE = { min: 1, max: 60 } as const;

export const XP_SOURCE_MAX_AMOUNTS: Readonly<Record<XpSource, number>> = {
  study_block_completed: 25,
  question_answered: 10,
  quick_log: 100,
  error_reviewed: 30,
  flashcard_reviewed: 5,
  mock_exam_completed: 100,
  micro_lesson_completed: 60,
  mission_bonus: 150,
};

export const XP_SOURCE_LABELS: Readonly<Record<XpSource, string>> = {
  study_block_completed: 'Bloco de estudo concluído',
  question_answered: 'Questão respondida',
  quick_log: 'Registro rápido',
  error_reviewed: 'Erro revisado',
  flashcard_reviewed: 'Flashcard revisado',
  mock_exam_completed: 'Simulado concluído',
  micro_lesson_completed: 'Micro-lição concluída',
  mission_bonus: 'Bônus de meta',
};

export interface XpEvent extends EntityRecord {
  readonly source: XpSource;
  readonly amount: number;
  readonly civilDate: string;
  readonly referenceId?: EntityId;
  readonly idempotencyKey: string;
  readonly points?: number;
  readonly reason?: string;
}

export interface LevelProgress {
  readonly totalXp: number;
  readonly level: number;
  readonly currentLevelXp: number;
  readonly nextLevelXp: number;
  readonly progressPercent: number;
}

export type StreakDayStatus = 'active' | 'shielded' | 'missed';

export interface StreakDayEntry {
  readonly date: string;
  readonly status: StreakDayStatus;
}

export interface StreakEvaluation {
  readonly currentStreakDays: number;
  readonly bestStreakDays: number;
  readonly shieldsUsedThisWeek: number;
  readonly shieldsRemainingThisWeek: number;
  readonly weeklyShieldLimit: number;
  readonly shieldedDates: readonly string[];
  readonly last28Days: readonly StreakDayEntry[];
}

export type MissionPeriod = 'daily' | 'weekly';

export interface MissionProgress {
  readonly id: string;
  readonly period: MissionPeriod;
  readonly periodKey: string;
  readonly title: string;
  readonly description: string;
  readonly current: number;
  readonly target: number;
  readonly progressPercent: number;
  readonly rewardXp: number;
  readonly idempotencyKey: string;
  readonly completed: boolean;
  readonly claimed: boolean;
}

export type MasteryBadgeTier = 'bronze' | 'silver' | 'gold';

export interface SubjectMasteryBadge {
  readonly subjectId: EntityId;
  readonly subjectName: string;
  readonly tier: MasteryBadgeTier;
  readonly tierLabel: 'Bronze' | 'Prata' | 'Ouro';
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly accuracyPercent: number;
}

export interface GamificationPrefs {
  readonly weeklyShieldLimit: number;
  readonly dailyQuestionsGoal: number;
  readonly weeklyHoursGoal: number;
}

export const DEFAULT_GAMIFICATION_PREFS: GamificationPrefs = {
  weeklyShieldLimit: 2,
  dailyQuestionsGoal: 20,
  weeklyHoursGoal: 10,
};

export interface GamificationSnapshot {
  readonly accountId: AccountId;
  readonly civilDate: string;
  readonly level: LevelProgress;
  readonly streak: StreakEvaluation;
  readonly missions: readonly MissionProgress[];
  readonly badges: readonly SubjectMasteryBadge[];
  readonly prefs: GamificationPrefs;
  readonly recentXpEvents: readonly XpEvent[];
  readonly totalEventsCount: number;
  readonly todayXp: number;
  readonly corruptedEventsCount: number;
}

export function isXpSource(value: unknown): value is XpSource {
  return typeof value === 'string' && (XP_SOURCES as readonly string[]).includes(value);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.trunc(value);
  if (!Number.isInteger(rounded) || rounded < min || rounded > max) {
    return fallback;
  }
  return rounded;
}

export function sanitizeGamificationPrefs(raw: unknown): GamificationPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_GAMIFICATION_PREFS };
  }
  const record = raw as Record<string, unknown>;
  return {
    weeklyShieldLimit: clampInt(
      record.weeklyShieldLimit,
      WEEKLY_SHIELD_LIMIT_RANGE.min,
      WEEKLY_SHIELD_LIMIT_RANGE.max,
      DEFAULT_GAMIFICATION_PREFS.weeklyShieldLimit,
    ),
    dailyQuestionsGoal: clampInt(
      record.dailyQuestionsGoal,
      DAILY_QUESTIONS_GOAL_RANGE.min,
      DAILY_QUESTIONS_GOAL_RANGE.max,
      DEFAULT_GAMIFICATION_PREFS.dailyQuestionsGoal,
    ),
    weeklyHoursGoal: clampInt(
      record.weeklyHoursGoal,
      WEEKLY_HOURS_GOAL_RANGE.min,
      WEEKLY_HOURS_GOAL_RANGE.max,
      DEFAULT_GAMIFICATION_PREFS.weeklyHoursGoal,
    ),
  };
}

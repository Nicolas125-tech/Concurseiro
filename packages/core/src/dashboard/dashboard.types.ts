import type { AccountId, EntityId } from '../ports';
import type { WeeklyFocusSummary } from '../focus-timer/focus-timer.types';
import type { StreakEvaluation } from '../gamification/gamification.types';
import type { MockExamRun } from '../study-engine/mock-exam.types';

export const HOME_BLOCK_KEYS = [
  'consistency_28d',
  'weekly_goals',
  'exam_countdown',
  'subject_accuracy',
] as const;

export type HomeBlockKey = (typeof HOME_BLOCK_KEYS)[number];

export const HOME_LAYOUT_PREFS_SETTING_KEY = 'home_layout_prefs';

export const HOME_BLOCK_LABELS: Readonly<Record<HomeBlockKey, string>> = {
  consistency_28d: 'Constância 28 dias',
  weekly_goals: 'Metas da semana',
  exam_countdown: 'Contagem regressiva',
  subject_accuracy: 'Acerto por matéria',
};

export interface HomeBlockConfig {
  readonly key: HomeBlockKey;
  readonly visible: boolean;
  readonly order: number;
}

export interface HomeLayoutPrefs {
  readonly blocks: readonly HomeBlockConfig[];
}

export interface SubjectAccuracyStat {
  readonly subjectId: EntityId;
  readonly subjectName: string;
  readonly totalAnswered: number;
  readonly correctCount: number;
  readonly accuracyPercent: number;
}

export type AccuracyTone = 'success' | 'warning' | 'danger';

export interface PerformanceSnapshot {
  readonly accountId: AccountId;
  readonly civilDate: string;
  readonly subjectAccuracy: readonly SubjectAccuracyStat[];
  readonly weeklyFocus: WeeklyFocusSummary;
  readonly streak: StreakEvaluation;
  readonly mockHistory: readonly MockExamRun[];
  readonly mockHistoryError: string | null;
  readonly totalAnswered: number;
  readonly totalCorrect: number;
  readonly overallAccuracyPercent: number;
}

export function isHomeBlockKey(value: unknown): value is HomeBlockKey {
  return (
    typeof value === 'string' &&
    (HOME_BLOCK_KEYS as readonly string[]).includes(value)
  );
}

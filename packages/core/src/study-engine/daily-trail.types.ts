import type { AccountId, EntityId, IsoTimestamp } from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';

export const DAILY_TRAIL_STEP_KEYS = [
  'reviews',
  'micro_lesson',
  'real_questions',
  'close_day',
] as const;
export type DailyTrailStepKey = (typeof DAILY_TRAIL_STEP_KEYS)[number];

export const DAILY_TRAIL_STEP_STATUSES = ['pending', 'current', 'completed'] as const;
export type DailyTrailStepStatus = (typeof DAILY_TRAIL_STEP_STATUSES)[number];

export const DAILY_TRAIL_AUTO_COMPLETED_REASONS = ['no_due_reviews'] as const;
export type DailyTrailAutoCompletedReason =
  (typeof DAILY_TRAIL_AUTO_COMPLETED_REASONS)[number];

export const DAILY_TRAIL_SETTING_PREFIX = 'daily_trail:';

export const DAILY_TRAIL_STEP_DEFINITIONS: readonly {
  readonly key: DailyTrailStepKey;
  readonly order: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly targetRoute: string;
}[] = [
  { key: 'reviews', order: 1, label: 'Revisões', targetRoute: '/revisar' },
  { key: 'micro_lesson', order: 2, label: 'Micro-lição', targetRoute: '/estudar/aprender' },
  { key: 'real_questions', order: 3, label: 'Questões reais', targetRoute: '/estudar/questoes' },
  { key: 'close_day', order: 4, label: 'Fechar o dia', targetRoute: '/hoje' },
];

export interface DailyTrailStep {
  readonly key: DailyTrailStepKey;
  readonly order: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly status: DailyTrailStepStatus;
  readonly pendingCount: number;
  readonly autoCompletedReason?: DailyTrailAutoCompletedReason;
  readonly targetRoute: string;
}

export interface DailyTrailState {
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly civilDate: string;
  readonly steps: readonly DailyTrailStep[];
  readonly currentStepKey: DailyTrailStepKey;
  readonly completedAt?: IsoTimestamp;
}

export interface DayClosingSummary {
  readonly civilDate: string;
  readonly totalMinutes: number;
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly accuracyPercent: number;
  readonly earnedXp: number;
  readonly streakDays: number;
}

export interface SessionLogLike extends BackupSessionLogRecord {
  readonly durationMinutes?: number;
  readonly durationSeconds?: number;
}

export function buildDailyTrailSettingKey(examProfileId: EntityId, civilDate: string): string {
  return `${DAILY_TRAIL_SETTING_PREFIX}${examProfileId}:${civilDate}`;
}

export function isDailyTrailStepKey(value: unknown): value is DailyTrailStepKey {
  return (
    typeof value === 'string' &&
    (DAILY_TRAIL_STEP_KEYS as readonly string[]).includes(value)
  );
}

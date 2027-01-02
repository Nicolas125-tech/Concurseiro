import type { AccountId, EntityId, IsoTimestamp } from '../ports';
import type { BackupXpEventRecord } from '../settings/local-settings.types';
import { addDaysToCivilDate, isValidCivilDate } from '../study-plan/study-plan.types';
import {
  DAILY_TRAIL_STEP_DEFINITIONS,
  type DailyTrailState,
  type DailyTrailStep,
  type DailyTrailStepKey,
  type DailyTrailStepStatus,
  type DayClosingSummary,
  type SessionLogLike,
} from './daily-trail.types';

function clampNonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

export interface ResolveDailyTrailStateInput {
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly civilDate: string;
  readonly dueReviewsCount: number;
  readonly lessonPendingCount?: number;
  readonly questionsPendingCount?: number;
  readonly completedStepKeys?: readonly DailyTrailStepKey[];
  readonly completedAt?: IsoTimestamp;
  readonly reviewsReadFailed?: boolean;
}

export function resolveDailyTrailState(input: ResolveDailyTrailStateInput): DailyTrailState {
  const dueReviews = clampNonNegativeInt(input.dueReviewsCount);
  const lessonPending = clampNonNegativeInt(input.lessonPendingCount);
  const questionsPending = clampNonNegativeInt(input.questionsPendingCount);
  const explicitDone = new Set<DailyTrailStepKey>(input.completedStepKeys ?? []);
  const allCompleted = Boolean(input.completedAt);
  const reviewsReadFailed = Boolean(input.reviewsReadFailed);

  const rawSteps = DAILY_TRAIL_STEP_DEFINITIONS.map((def) => {
    const isReviews = def.key === 'reviews';
    const pendingCount =
      def.key === 'reviews'
        ? dueReviews
        : def.key === 'micro_lesson'
          ? lessonPending
          : def.key === 'real_questions'
            ? questionsPending
            : 0;

    const autoSkipReviews =
      isReviews && !allCompleted && !explicitDone.has('reviews') && !reviewsReadFailed && dueReviews === 0;
    const isCompleted = allCompleted || explicitDone.has(def.key) || autoSkipReviews;

    return {
      def,
      pendingCount,
      isCompleted,
      autoCompletedReason: autoSkipReviews ? ('no_due_reviews' as const) : undefined,
    };
  });

  let currentStepKey: DailyTrailStepKey = 'close_day';
  if (!allCompleted) {
    const nextStep =
      rawSteps.find(
        (entry) =>
          !entry.isCompleted && !(reviewsReadFailed && entry.def.key === 'reviews'),
      ) ?? rawSteps.find((entry) => !entry.isCompleted);
    currentStepKey = nextStep?.def.key ?? 'close_day';
  }

  const steps: DailyTrailStep[] = rawSteps.map((entry) => {
    let status: DailyTrailStepStatus = 'pending';
    if (entry.isCompleted) {
      status = 'completed';
    } else if (!allCompleted && entry.def.key === currentStepKey) {
      status = 'current';
    }

    return {
      key: entry.def.key,
      order: entry.def.order,
      label: entry.def.label,
      status,
      pendingCount: entry.pendingCount,
      ...(entry.autoCompletedReason
        ? { autoCompletedReason: entry.autoCompletedReason }
        : {}),
      targetRoute: entry.def.targetRoute,
    };
  });

  return {
    accountId: input.accountId,
    examProfileId: input.examProfileId,
    civilDate: input.civilDate,
    steps,
    currentStepKey,
    ...(input.completedAt ? { completedAt: input.completedAt } : {}),
  };
}

export interface BuildDayClosingSummaryInput {
  readonly accountId: AccountId;
  readonly civilDate: string;
  readonly sessionLogs: readonly SessionLogLike[];
  readonly xpEvents: readonly BackupXpEventRecord[];
}

function getSessionMinutes(log: SessionLogLike): number {
  if (typeof log.durationMinutes === 'number' && Number.isFinite(log.durationMinutes) && log.durationMinutes > 0) {
    return Math.round(log.durationMinutes);
  }
  if (typeof log.durationSeconds === 'number' && Number.isFinite(log.durationSeconds) && log.durationSeconds > 0) {
    return Math.round(log.durationSeconds / 60);
  }
  return 0;
}

const MAX_STREAK_LOOKBACK_DAYS = 3650;

export function buildDayClosingSummary(input: BuildDayClosingSummaryInput): DayClosingSummary {
  const { accountId, civilDate, sessionLogs, xpEvents } = input;
  const activeDates = new Set<string>();

  let totalMinutes = 0;
  let totalQuestions = 0;
  let correctQuestions = 0;

  for (const log of sessionLogs) {
    if (log.deletedAt || log.accountId !== accountId) {
      continue;
    }
    const logDate = typeof log.startedAt === 'string' ? log.startedAt.slice(0, 10) : '';
    if (!isValidCivilDate(logDate)) {
      continue;
    }
    activeDates.add(logDate);

    if (logDate !== civilDate) {
      continue;
    }
    const qty = clampNonNegativeInt(log.totalQuestions);
    const correct = Math.min(qty, clampNonNegativeInt(log.correctQuestions));
    totalQuestions += qty;
    correctQuestions += correct;
    totalMinutes += getSessionMinutes(log);
  }

  let earnedXp = 0;
  for (const xp of xpEvents) {
    if (xp.deletedAt || xp.accountId !== accountId) {
      continue;
    }
    const xpDate =
      typeof xp.civilDate === 'string' && isValidCivilDate(xp.civilDate)
        ? xp.civilDate
        : typeof xp.createdAt === 'string'
          ? xp.createdAt.slice(0, 10)
          : '';
    if (xpDate !== civilDate) {
      continue;
    }
    const xpValue =
      typeof xp.amount === 'number' && Number.isFinite(xp.amount) && xp.amount > 0
        ? xp.amount
        : typeof xp.points === 'number' && Number.isFinite(xp.points) && xp.points > 0
          ? xp.points
          : 0;
    if (xpValue > 0) {
      earnedXp += xpValue;
    }
  }

  let streakDays = 0;
  if (isValidCivilDate(civilDate)) {
    let cursor = civilDate;
    while (streakDays < MAX_STREAK_LOOKBACK_DAYS && activeDates.has(cursor)) {
      streakDays += 1;
      cursor = addDaysToCivilDate(cursor, -1);
    }
  }

  const accuracyPercent =
    totalQuestions === 0 ? 0 : Math.round((correctQuestions / totalQuestions) * 100);

  return {
    civilDate,
    totalMinutes,
    totalQuestions,
    correctQuestions,
    accuracyPercent,
    earnedXp: Math.round(earnedXp),
    streakDays,
  };
}

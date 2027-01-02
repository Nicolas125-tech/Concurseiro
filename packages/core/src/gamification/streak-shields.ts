import {
  addDaysToCivilDate,
  isValidCivilDate,
  parseCivilDateUtc,
} from '../study-plan/study-plan.types';
import {
  DEFAULT_GAMIFICATION_PREFS,
  WEEKLY_SHIELD_LIMIT_RANGE,
  type StreakDayEntry,
  type StreakDayStatus,
  type StreakEvaluation,
} from './gamification.types';

const MAX_STREAK_LOOKBACK_DAYS = 3650;

function sanitizeWeeklyShieldLimit(limit: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_GAMIFICATION_PREFS.weeklyShieldLimit;
  }
  const intLimit = Math.trunc(limit);
  if (intLimit < WEEKLY_SHIELD_LIMIT_RANGE.min) {
    return WEEKLY_SHIELD_LIMIT_RANGE.min;
  }
  if (intLimit > WEEKLY_SHIELD_LIMIT_RANGE.max) {
    return WEEKLY_SHIELD_LIMIT_RANGE.max;
  }
  return intLimit;
}

/**
 * Retorna a chave de semana ISO-8601 (`YYYY-Www`) baseada em data civil UTC.
 */
export function getIsoWeekKey(civilDate: string): string {
  const date = parseCivilDateUtc(civilDate);
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${String(isoYear).padStart(4, '0')}-W${String(weekNo).padStart(2, '0')}`;
}

export interface EvaluateDailyStreakInput {
  readonly activeDates: ReadonlySet<string> | readonly string[];
  readonly todayCivilDate: string;
  readonly weeklyShieldLimit: number;
}

export function evaluateDailyStreak(input: EvaluateDailyStreakInput): StreakEvaluation {
  const safeLimit = sanitizeWeeklyShieldLimit(input.weeklyShieldLimit);

  if (!isValidCivilDate(input.todayCivilDate)) {
    return {
      currentStreakDays: 0,
      bestStreakDays: 0,
      shieldsUsedThisWeek: 0,
      shieldsRemainingThisWeek: safeLimit,
      weeklyShieldLimit: safeLimit,
      shieldedDates: [],
      last28Days: [],
    };
  }

  const today = input.todayCivilDate;
  const minAllowedDate = addDaysToCivilDate(today, -MAX_STREAK_LOOKBACK_DAYS);
  const activeSet = new Set<string>();
  let earliestActive: string | null = null;

  for (const rawDate of input.activeDates) {
    if (typeof rawDate !== 'string' || !isValidCivilDate(rawDate)) {
      continue;
    }
    if (rawDate > today || rawDate < minAllowedDate) {
      continue;
    }
    activeSet.add(rawDate);
    if (earliestActive === null || rawDate < earliestActive) {
      earliestActive = rawDate;
    }
  }

  const last28Start = addDaysToCivilDate(today, -27);
  if (earliestActive === null) {
    const emptyWindow: StreakDayEntry[] = [];
    for (let i = 0; i < 28; i += 1) {
      emptyWindow.push({ date: addDaysToCivilDate(last28Start, i), status: 'missed' });
    }
    return {
      currentStreakDays: 0,
      bestStreakDays: 0,
      shieldsUsedThisWeek: 0,
      shieldsRemainingThisWeek: safeLimit,
      weeklyShieldLimit: safeLimit,
      shieldedDates: [],
      last28Days: emptyWindow,
    };
  }

  const dayStatusMap = new Map<string, StreakDayStatus>();
  const shieldsUsedByWeek = new Map<string, number>();
  const shieldedDates: string[] = [];

  let runningStreak = 0;
  let bestStreakDays = 0;
  let cursor = earliestActive;

  while (cursor <= today) {
    if (activeSet.has(cursor)) {
      runningStreak += 1;
      if (runningStreak > bestStreakDays) {
        bestStreakDays = runningStreak;
      }
      dayStatusMap.set(cursor, 'active');
    } else if (runningStreak > 0 && cursor < today) {
      const weekKey = getIsoWeekKey(cursor);
      const used = shieldsUsedByWeek.get(weekKey) ?? 0;
      if (used < safeLimit) {
        shieldsUsedByWeek.set(weekKey, used + 1);
        shieldedDates.push(cursor);
        dayStatusMap.set(cursor, 'shielded');
      } else {
        runningStreak = 0;
        dayStatusMap.set(cursor, 'missed');
      }
    } else {
      dayStatusMap.set(cursor, 'missed');
    }
    cursor = addDaysToCivilDate(cursor, 1);
  }

  const currentWeekKey = getIsoWeekKey(today);
  const shieldsUsedThisWeek = shieldsUsedByWeek.get(currentWeekKey) ?? 0;
  const shieldsRemainingThisWeek = Math.max(0, safeLimit - shieldsUsedThisWeek);

  const last28Days: StreakDayEntry[] = [];
  for (let i = 0; i < 28; i += 1) {
    const date = addDaysToCivilDate(last28Start, i);
    last28Days.push({
      date,
      status: dayStatusMap.get(date) ?? 'missed',
    });
  }

  return {
    currentStreakDays: runningStreak,
    bestStreakDays,
    shieldsUsedThisWeek,
    shieldsRemainingThisWeek,
    weeklyShieldLimit: safeLimit,
    shieldedDates,
    last28Days,
  };
}

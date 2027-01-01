import { addDaysToCivilDate, isValidCivilDate } from '../study-plan/study-plan.types';
import {
  ERROR_CADENCE_DAYS,
  GRADUATION_CONSECUTIVE_HITS,
  REINFORCEMENT_ERROR_THRESHOLD,
  REINFORCEMENT_WINDOW_DAYS,
  type ErrorCadenceStep,
  type ErrorEntry,
  type ErrorEntryStatus,
  type ReinforcementSuggestion,
} from './error-notebook.types';

export interface ErrorScheduleUpdate {
  readonly status: ErrorEntryStatus;
  readonly cadenceStep: ErrorCadenceStep;
  readonly consecutiveHits: number;
  readonly nextReviewDate: string;
}

export function getInitialErrorSchedule(todayCivilDate: string): ErrorScheduleUpdate {
  if (!isValidCivilDate(todayCivilDate)) {
    throw new Error(`Data civil UTC inválida: "${todayCivilDate}".`);
  }
  return {
    status: 'active',
    cadenceStep: 0,
    consecutiveHits: 0,
    nextReviewDate: addDaysToCivilDate(todayCivilDate, ERROR_CADENCE_DAYS[0]),
  };
}

/**
 * Avança o agendamento 1/3/7d a partir de uma revisão (acerto ou erro) usando data civil UTC.
 * - Acerto 1 -> +3d (cadenceStep 1, consecutiveHits 1)
 * - Acerto 2 -> +7d (cadenceStep 2, consecutiveHits 2)
 * - Acerto 3 -> graduated (sai da fila 1/3/7d)
 * - Erro em qualquer passo -> reset para +1d (cadenceStep 0, consecutiveHits 0)
 */
export function advanceErrorSchedule(
  entry: Pick<ErrorEntry, 'status' | 'cadenceStep' | 'consecutiveHits' | 'nextReviewDate'>,
  hit: boolean,
  todayCivilDate: string,
): ErrorScheduleUpdate {
  if (!isValidCivilDate(todayCivilDate)) {
    throw new Error(`Data civil UTC inválida: "${todayCivilDate}".`);
  }

  if (!hit) {
    return {
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: addDaysToCivilDate(todayCivilDate, ERROR_CADENCE_DAYS[0]),
    };
  }

  const nextHits = Math.max(0, entry.consecutiveHits) + 1;
  if (nextHits >= GRADUATION_CONSECUTIVE_HITS) {
    return {
      status: 'graduated',
      cadenceStep: 2,
      consecutiveHits: nextHits,
      nextReviewDate: todayCivilDate,
    };
  }

  const nextStep: ErrorCadenceStep = nextHits === 1 ? 1 : 2;
  const intervalDays = ERROR_CADENCE_DAYS[nextStep];
  return {
    status: 'active',
    cadenceStep: nextStep,
    consecutiveHits: nextHits,
    nextReviewDate: addDaysToCivilDate(todayCivilDate, intervalDays),
  };
}

export function isErrorDueOnDate(
  entry: Pick<ErrorEntry, 'status' | 'nextReviewDate' | 'deletedAt'>,
  civilDate: string,
): boolean {
  if (entry.deletedAt || entry.status !== 'active') {
    return false;
  }
  if (!isValidCivilDate(civilDate) || !isValidCivilDate(entry.nextReviewDate)) {
    return false;
  }
  return entry.nextReviewDate <= civilDate;
}

export function getCadenceLabelDays(cadenceStep: ErrorCadenceStep): number {
  return ERROR_CADENCE_DAYS[cadenceStep];
}

export interface DetectReinforcementOptions {
  readonly threshold?: number;
  readonly windowDays?: number;
}

export function detectTopicsNeedingReinforcement(
  entries: readonly ErrorEntry[],
  todayCivilDate: string,
  options: DetectReinforcementOptions = {},
): readonly ReinforcementSuggestion[] {
  if (!isValidCivilDate(todayCivilDate)) {
    return [];
  }

  const threshold = options.threshold ?? REINFORCEMENT_ERROR_THRESHOLD;
  const windowDays = options.windowDays ?? REINFORCEMENT_WINDOW_DAYS;
  const cutoffDate = addDaysToCivilDate(todayCivilDate, -windowDays);

  const grouped = new Map<
    string,
    { subjectId: string; count: number; latestCreatedAt: string }
  >();

  for (const entry of entries) {
    if (entry.deletedAt) {
      continue;
    }
    const createdDate = typeof entry.createdAt === 'string' ? entry.createdAt.slice(0, 10) : '';
    if (!isValidCivilDate(createdDate)) {
      continue;
    }
    if (createdDate < cutoffDate || createdDate > todayCivilDate) {
      continue;
    }
    const current = grouped.get(entry.topicId);
    if (!current) {
      grouped.set(entry.topicId, {
        subjectId: entry.subjectId,
        count: 1,
        latestCreatedAt: entry.createdAt,
      });
    } else {
      grouped.set(entry.topicId, {
        subjectId: entry.createdAt >= current.latestCreatedAt ? entry.subjectId : current.subjectId,
        count: current.count + 1,
        latestCreatedAt:
          entry.createdAt >= current.latestCreatedAt ? entry.createdAt : current.latestCreatedAt,
      });
    }
  }

  const suggestions: ReinforcementSuggestion[] = [];
  for (const [topicId, stats] of grouped.entries()) {
    if (stats.count >= threshold) {
      suggestions.push({
        topicId,
        subjectId: stats.subjectId,
        recentErrorCount: stats.count,
        targetRoute: `/estudar/aprender?topicId=${encodeURIComponent(topicId)}`,
      });
    }
  }

  suggestions.sort((a, b) => {
    const byCount = b.recentErrorCount - a.recentErrorCount;
    return byCount !== 0 ? byCount : a.topicId.localeCompare(b.topicId);
  });

  return suggestions;
}

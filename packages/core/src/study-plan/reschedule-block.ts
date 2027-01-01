import type { IsoTimestamp } from '../ports/storage.port';
import {
  addDaysToCivilDate,
  getCivilDayOfWeek,
  isValidCivilDate,
  type StudyBlock,
} from './study-plan.types';

export function findNextStudyDate(
  currentDate: string,
  studyDays: readonly number[],
): string {
  const validDays = new Set(
    studyDays.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  );
  if (validDays.size === 0) {
    return addDaysToCivilDate(currentDate, 1);
  }
  for (let offset = 1; offset <= 7; offset += 1) {
    const candidate = addDaysToCivilDate(currentDate, offset);
    if (validDays.has(getCivilDayOfWeek(candidate))) {
      return candidate;
    }
  }
  return addDaysToCivilDate(currentDate, 1);
}

export function completeStudyBlock(
  block: StudyBlock,
  nowIso: IsoTimestamp,
): StudyBlock {
  return {
    ...block,
    status: 'completed',
    completedAt: nowIso,
    updatedAt: nowIso,
    revision: block.revision + 1,
  };
}

export function reopenStudyBlock(
  block: StudyBlock,
  nowIso: IsoTimestamp,
): StudyBlock {
  const { completedAt: _removed, ...rest } = block;
  void _removed;
  return {
    ...rest,
    status: 'pending',
    updatedAt: nowIso,
    revision: block.revision + 1,
  };
}

export interface PostponeStudyBlockOptions {
  readonly studyDays: readonly number[];
  readonly targetDate?: string;
  readonly mode?: 'move' | 'archive';
  readonly nowIso: IsoTimestamp;
}

export function postponeStudyBlock(
  block: StudyBlock,
  options: PostponeStudyBlockOptions,
): StudyBlock {
  const originalDate = block.postponedFromDate ?? block.plannedDate;
  const { completedAt: _removed, ...rest } = block;
  void _removed;

  if (options.mode === 'archive') {
    return {
      ...rest,
      status: 'postponed',
      postponedFromDate: originalDate,
      updatedAt: options.nowIso,
      revision: block.revision + 1,
    };
  }

  const nextDate =
    options.targetDate && isValidCivilDate(options.targetDate)
      ? options.targetDate
      : findNextStudyDate(block.plannedDate, options.studyDays);

  return {
    ...rest,
    plannedDate: nextDate,
    status: 'pending',
    postponedFromDate: originalDate,
    updatedAt: options.nowIso,
    revision: block.revision + 1,
  };
}

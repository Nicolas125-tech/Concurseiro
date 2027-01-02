import {
  createLearningModeDailyLessonPort,
  type DailyLessonSummaryPort,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';

/**
 * Adaptador puro (sem importar Zod) para a Trilha do Dia.
 */
export function createDefaultDailyLessonSummaryPort(
  storage: StoragePort,
): DailyLessonSummaryPort {
  return createLearningModeDailyLessonPort(storage);
}

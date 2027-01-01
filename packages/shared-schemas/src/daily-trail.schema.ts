import { z } from 'zod';
import {
  DAILY_TRAIL_AUTO_COMPLETED_REASONS,
  DAILY_TRAIL_STEP_KEYS,
  DAILY_TRAIL_STEP_STATUSES,
  type DailyTrailState,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';
import { CivilDateSchema } from './study-plan.schema';

const LOCAL_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

export const DailyTrailStepKeySchema = z.enum(DAILY_TRAIL_STEP_KEYS);
export const DailyTrailStepStatusSchema = z.enum(DAILY_TRAIL_STEP_STATUSES);
export const DailyTrailAutoCompletedReasonSchema = z.enum(DAILY_TRAIL_AUTO_COMPLETED_REASONS);

export const DailyTrailStepSchema = z
  .object({
    key: DailyTrailStepKeySchema,
    order: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    label: z.string().trim().min(1).max(80),
    status: DailyTrailStepStatusSchema,
    pendingCount: z.number().int().nonnegative(),
    autoCompletedReason: DailyTrailAutoCompletedReasonSchema.optional(),
    targetRoute: z.string().trim().min(1).max(160),
  })
  .strict();

export const DailyTrailStateSchema = z
  .object({
    accountId: z.string().trim().min(1).max(120),
    examProfileId: LOCAL_ENTITY_ID_SCHEMA,
    civilDate: CivilDateSchema,
    steps: z.array(DailyTrailStepSchema).length(DAILY_TRAIL_STEP_KEYS.length),
    currentStepKey: DailyTrailStepKeySchema,
    completedAt: isoTimestampSchema.optional(),
  })
  .strict();

export type DailyTrailStateDto = z.infer<typeof DailyTrailStateSchema>;

export const DayClosingSummarySchema = z
  .object({
    civilDate: CivilDateSchema,
    totalMinutes: z.number().int().nonnegative(),
    totalQuestions: z.number().int().nonnegative(),
    correctQuestions: z.number().int().nonnegative(),
    accuracyPercent: z.number().int().min(0).max(100),
    earnedXp: z.number().int().nonnegative(),
    streakDays: z.number().int().nonnegative(),
  })
  .strict();

export type DayClosingSummaryDto = z.infer<typeof DayClosingSummarySchema>;

export type ParseDailyTrailStateResult =
  | { readonly ok: true; readonly data: DailyTrailState }
  | { readonly ok: false };

export function validateDailyTrailState(raw: unknown): ParseDailyTrailStateResult {
  const parsed = DailyTrailStateSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false };
  }
  const normalizedSteps = parsed.data.steps.map((step) => ({
    key: step.key,
    order: step.order,
    label: step.label,
    status: step.status,
    pendingCount: step.pendingCount,
    ...(step.autoCompletedReason ? { autoCompletedReason: step.autoCompletedReason } : {}),
    targetRoute: step.targetRoute,
  }));
  return {
    ok: true,
    data: {
      accountId: parsed.data.accountId,
      examProfileId: parsed.data.examProfileId,
      civilDate: parsed.data.civilDate,
      steps: normalizedSteps,
      currentStepKey: parsed.data.currentStepKey,
      ...(parsed.data.completedAt ? { completedAt: parsed.data.completedAt } : {}),
    },
  };
}

export function parseDailyTrailStateJson(rawText: string): ParseDailyTrailStateResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawText);
  } catch {
    return { ok: false };
  }
  return validateDailyTrailState(decoded);
}

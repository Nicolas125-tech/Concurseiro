import { z } from 'zod';
import {
  DAILY_QUESTIONS_GOAL_RANGE,
  DEFAULT_GAMIFICATION_PREFS,
  WEEKLY_HOURS_GOAL_RANGE,
  WEEKLY_SHIELD_LIMIT_RANGE,
  XP_SOURCES,
  XP_SOURCE_MAX_AMOUNTS,
  isValidCivilDate,
  type GamificationPrefs,
  type XpEvent,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const LOCAL_ENTITY_ID_SCHEMA = z.string().min(1).max(160);

export const XpSourceSchema = z.enum(XP_SOURCES);

export const GamificationCivilDateSchema = z
  .string()
  .refine(isValidCivilDate, 'Data civil inválida (use AAAA-MM-DD).');

export const XpEventSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    source: XpSourceSchema,
    amount: z.number().finite().int().positive(),
    civilDate: GamificationCivilDateSchema,
    referenceId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    idempotencyKey: z.string().trim().min(1).max(200),
    points: z.number().finite().int().nonnegative().max(1_000_000).optional(),
    reason: z.string().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((event, ctx) => {
    const cap = XP_SOURCE_MAX_AMOUNTS[event.source];
    if (event.amount > cap) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: `Quantidade de XP acima do limite permitido para ${event.source} (${cap}).`,
      });
    }
  });

export const GamificationPrefsSchema = z
  .object({
    weeklyShieldLimit: z
      .number({ message: 'Informe um número válido para escudos semanais.' })
      .finite('Escudos semanais deve ser um número finito.')
      .int('Escudos semanais deve ser um número inteiro.')
      .min(
        WEEKLY_SHIELD_LIMIT_RANGE.min,
        `Escudos semanais deve ficar entre ${WEEKLY_SHIELD_LIMIT_RANGE.min} e ${WEEKLY_SHIELD_LIMIT_RANGE.max}.`,
      )
      .max(
        WEEKLY_SHIELD_LIMIT_RANGE.max,
        `Escudos semanais deve ficar entre ${WEEKLY_SHIELD_LIMIT_RANGE.min} e ${WEEKLY_SHIELD_LIMIT_RANGE.max}.`,
      ),
    dailyQuestionsGoal: z
      .number({ message: 'Informe um número válido para a meta diária de questões.' })
      .finite('A meta diária de questões deve ser um número finito.')
      .int('A meta diária de questões deve ser um número inteiro.')
      .min(
        DAILY_QUESTIONS_GOAL_RANGE.min,
        `A meta diária de questões deve ficar entre ${DAILY_QUESTIONS_GOAL_RANGE.min} e ${DAILY_QUESTIONS_GOAL_RANGE.max}.`,
      )
      .max(
        DAILY_QUESTIONS_GOAL_RANGE.max,
        `A meta diária de questões deve ficar entre ${DAILY_QUESTIONS_GOAL_RANGE.min} e ${DAILY_QUESTIONS_GOAL_RANGE.max}.`,
      ),
    weeklyHoursGoal: z
      .number({ message: 'Informe um número válido para a meta semanal de horas.' })
      .finite('A meta semanal de horas deve ser um número finito.')
      .int('A meta semanal de horas deve ser um número inteiro.')
      .min(
        WEEKLY_HOURS_GOAL_RANGE.min,
        `A meta semanal de horas deve ficar entre ${WEEKLY_HOURS_GOAL_RANGE.min} e ${WEEKLY_HOURS_GOAL_RANGE.max}.`,
      )
      .max(
        WEEKLY_HOURS_GOAL_RANGE.max,
        `A meta semanal de horas deve ficar entre ${WEEKLY_HOURS_GOAL_RANGE.min} e ${WEEKLY_HOURS_GOAL_RANGE.max}.`,
      ),
  })
  .strict();

export function validateXpEventRecord(
  raw: unknown,
): { readonly ok: true; readonly data: XpEvent } | { readonly ok: false; readonly error: string } {
  const parsed = XpEventSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Evento de XP inválido.',
    };
  }
  const d = parsed.data;
  return {
    ok: true,
    data: {
      id: d.id,
      accountId: d.accountId,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
      revision: d.revision,
      source: d.source,
      amount: d.amount,
      civilDate: d.civilDate,
      ...(d.referenceId ? { referenceId: d.referenceId } : {}),
      idempotencyKey: d.idempotencyKey,
      ...(d.points !== undefined ? { points: d.points } : {}),
      ...(d.reason ? { reason: d.reason } : {}),
    },
  };
}

export function validateGamificationPrefs(
  raw: unknown,
):
  | { readonly ok: true; readonly data: GamificationPrefs }
  | { readonly ok: false; readonly error: string } {
  const parsed = GamificationPrefsSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revise os valores informados antes de salvar.',
    };
  }
  return { ok: true, data: parsed.data };
}

export function parseGamificationPrefsJson(raw: string | null): GamificationPrefs {
  if (!raw) {
    return { ...DEFAULT_GAMIFICATION_PREFS };
  }
  try {
    const decoded: unknown = JSON.parse(raw);
    const parsed = GamificationPrefsSchema.safeParse(decoded);
    return parsed.success ? parsed.data : { ...DEFAULT_GAMIFICATION_PREFS };
  } catch {
    return { ...DEFAULT_GAMIFICATION_PREFS };
  }
}

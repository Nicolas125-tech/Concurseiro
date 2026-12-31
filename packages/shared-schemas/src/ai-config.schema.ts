import { z } from 'zod';
import {
  AI_PROVIDER_KINDS,
  AI_TASK_KEYS,
  MAX_AI_TIMEOUT_MS,
  MIN_AI_TIMEOUT_MS,
  validateAiBaseUrl,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

export const AiProviderKindSchema = z.enum(AI_PROVIDER_KINDS);
export const AiTaskKeySchema = z.enum(AI_TASK_KEYS);
export const QuotaExhaustedBehaviorSchema = z.enum([
  'fallback_local_or_byok',
  'offline_no_ai',
]);

const MODEL_NAME_SCHEMA = z
  .string()
  .trim()
  .min(1, 'Informe o nome do modelo.')
  .max(120, 'Nome do modelo muito longo.');

const ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

export const AiProviderFormInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Informe um nome para o provedor.')
      .max(80, 'O nome deve ter no máximo 80 caracteres.'),
    kind: AiProviderKindSchema,
    baseUrl: z.string().trim().min(1, 'Informe o endereço do provedor.').max(500),
    models: z
      .array(MODEL_NAME_SCHEMA)
      .min(1, 'Informe ao menos um modelo.')
      .max(50, 'Limite de 50 modelos por provedor.'),
    enabled: z.boolean(),
    persistSecretOptIn: z.boolean(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_AI_TIMEOUT_MS, 'Tempo limite mínimo de 5 segundos.')
      .max(MAX_AI_TIMEOUT_MS, 'Tempo limite máximo de 120 segundos.'),
  })
  .strict()
  .superRefine((value, ctx) => {
    const check = validateAiBaseUrl(value.baseUrl, value.kind);
    if (!check.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baseUrl'],
        message: check.reason,
      });
    }
  });

export type AiProviderFormInputDto = z.infer<typeof AiProviderFormInputSchema>;

export const AiProviderConfigRecordSchema = z
  .object({
    id: ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    name: z.string().trim().min(1).max(80),
    kind: AiProviderKindSchema,
    baseUrl: z.string().trim().min(1).max(500),
    models: z.array(MODEL_NAME_SCHEMA).min(1).max(50),
    enabled: z.boolean(),
    hasSecret: z.boolean(),
    secretHint: z.string().max(12).optional(),
    persistSecretOptIn: z.boolean(),
    timeoutMs: z.number().int().min(MIN_AI_TIMEOUT_MS).max(MAX_AI_TIMEOUT_MS),
  })
  .strict()
  .superRefine((value, ctx) => {
    const check = validateAiBaseUrl(value.baseUrl, value.kind);
    if (!check.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baseUrl'],
        message: check.reason,
      });
    }
  });

export type AiProviderConfigRecordDto = z.infer<typeof AiProviderConfigRecordSchema>;

export const AiTaskRouteFallbackSchema = z
  .object({
    providerId: ENTITY_ID_SCHEMA,
    model: MODEL_NAME_SCHEMA,
  })
  .strict();

export const AiTaskRouteInputSchema = z
  .object({
    taskKey: AiTaskKeySchema,
    primaryProviderId: ENTITY_ID_SCHEMA,
    primaryModel: MODEL_NAME_SCHEMA,
    fallbackChain: z.array(AiTaskRouteFallbackSchema).max(10),
  })
  .strict();

export type AiTaskRouteInputDto = z.infer<typeof AiTaskRouteInputSchema>;

export const AiQuotaSnapshotSchema = z
  .object({
    plan: z.enum(['free', 'pro']),
    usedUnits: z.number().int().nonnegative(),
    limitUnits: z.number().int().nonnegative(),
    resetsAt: isoTimestampSchema.nullable(),
    exhaustedBehavior: QuotaExhaustedBehaviorSchema,
  })
  .strict();

export type AiQuotaSnapshotDto = z.infer<typeof AiQuotaSnapshotSchema>;

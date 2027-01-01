import { z } from 'zod';
import {
  STUDY_BLOCK_SOURCES,
  STUDY_BLOCK_STATUSES,
  STUDY_BLOCK_WEIGHTS,
  STUDY_PLAN_MAX_IMPORT_ROWS,
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MAX_NOTES_LENGTH,
  STUDY_PLAN_MAX_TITLE_LENGTH,
  STUDY_PLAN_MIN_MINUTES,
  hasControlCharacters,
  hasCsvFormulaPrefix,
  isValidCivilDate,
} from '@guara/core';
import { isoTimestampSchema } from './primitives';

const LOCAL_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);
const noControlCharsRefine = (value: string) => !hasControlCharacters(value);
const noFormulaPrefixRefine = (value: string) => !hasCsvFormulaPrefix(value.trim());

export const StudyBlockStatusSchema = z.enum(STUDY_BLOCK_STATUSES);
export const StudyBlockSourceSchema = z.enum(STUDY_BLOCK_SOURCES);
export const StudyBlockWeightSchema = z.enum(STUDY_BLOCK_WEIGHTS);

export const CivilDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.')
  .refine(isValidCivilDate, { message: 'Informe uma data válida.' });

export const StudyBlockManualFormSchema = z
  .object({
    subjectId: LOCAL_ENTITY_ID_SCHEMA,
    topicId: z.string().trim().max(160).optional(),
    title: z
      .string()
      .trim()
      .min(1, 'Informe o título do bloco.')
      .max(
        STUDY_PLAN_MAX_TITLE_LENGTH,
        `O título deve ter no máximo ${STUDY_PLAN_MAX_TITLE_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, { message: 'O título contém caracteres inválidos.' })
      .refine(noFormulaPrefixRefine, {
        message: 'Remova prefixos de fórmula (=, +, -, @) do título.',
      }),
    plannedDate: CivilDateSchema,
    plannedMinutes: z
      .number()
      .int('Informe a duração em minutos inteiros.')
      .min(
        STUDY_PLAN_MIN_MINUTES,
        `A duração mínima é de ${STUDY_PLAN_MIN_MINUTES} minutos.`,
      )
      .max(
        STUDY_PLAN_MAX_MINUTES,
        `A duração máxima é de ${STUDY_PLAN_MAX_MINUTES} minutos.`,
      ),
    weight: StudyBlockWeightSchema,
    notes: z
      .string()
      .trim()
      .max(
        STUDY_PLAN_MAX_NOTES_LENGTH,
        `A nota deve ter no máximo ${STUDY_PLAN_MAX_NOTES_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, { message: 'A nota contém caracteres inválidos.' })
      .refine(noFormulaPrefixRefine, {
        message: 'Remova prefixos de fórmula (=, +, -, @) da nota.',
      })
      .optional(),
  })
  .strict();

export type StudyBlockManualFormDto = z.infer<typeof StudyBlockManualFormSchema>;

export const StudyBlockRecordSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    examProfileId: LOCAL_ENTITY_ID_SCHEMA,
    subjectId: LOCAL_ENTITY_ID_SCHEMA,
    topicId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    title: z
      .string()
      .trim()
      .min(1)
      .max(STUDY_PLAN_MAX_TITLE_LENGTH)
      .refine(noControlCharsRefine),
    plannedDate: CivilDateSchema,
    plannedMinutes: z
      .number()
      .int()
      .min(STUDY_PLAN_MIN_MINUTES)
      .max(STUDY_PLAN_MAX_MINUTES),
    weight: StudyBlockWeightSchema,
    status: StudyBlockStatusSchema,
    source: StudyBlockSourceSchema,
    orderIndex: z.number().int().nonnegative(),
    notes: z.string().trim().max(STUDY_PLAN_MAX_NOTES_LENGTH).optional(),
    completedAt: isoTimestampSchema.optional(),
    postponedFromDate: CivilDateSchema.optional(),
  })
  .strict();

export const PlanImportRowInputSchema = StudyBlockManualFormSchema;

export const PlanImportCommitSchema = z
  .object({
    rows: z
      .array(PlanImportRowInputSchema)
      .min(1, 'Inclua ao menos uma linha válida para importar.')
      .max(
        STUDY_PLAN_MAX_IMPORT_ROWS,
        `O limite máximo é de ${STUDY_PLAN_MAX_IMPORT_ROWS} linhas por importação.`,
      ),
  })
  .strict();

export type PlanImportCommitDto = z.infer<typeof PlanImportCommitSchema>;

export const GeneratePlanConfigSchema = z
  .object({
    weekStartDate: CivilDateSchema,
    dailyMinutes: z
      .number()
      .int('Informe a meta diária em minutos inteiros.')
      .min(STUDY_PLAN_MIN_MINUTES, `Informe ao menos ${STUDY_PLAN_MIN_MINUTES} minutos por dia.`)
      .max(720, 'O limite diário máximo é de 720 minutos.'),
    studyDays: z
      .array(z.number().int().min(0).max(6))
      .min(1, 'Selecione ao menos um dia de estudo.')
      .max(7),
    useAiOrdering: z.boolean().default(false),
  })
  .strict();

export const AiPlanGenerateOutputSchema = z
  .object({
    orderedBlockIds: z.array(LOCAL_ENTITY_ID_SCHEMA).min(1).max(STUDY_PLAN_MAX_IMPORT_ROWS),
    notesById: z
      .record(
        z.string().min(1).max(160),
        z.string().trim().max(240).refine(noControlCharsRefine),
      )
      .optional(),
    summary: z.string().trim().max(400).optional(),
  })
  .strict();

export type AiPlanGenerateOutputDto = z.infer<typeof AiPlanGenerateOutputSchema>;

export type ParseAiPlanGenerateJsonResult =
  | { readonly ok: true; readonly data: AiPlanGenerateOutputDto }
  | { readonly ok: false; readonly message: string };

function stripCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1] ? match[1].trim() : trimmed;
}

export function parseAiPlanGenerateJson(rawText: string): ParseAiPlanGenerateJsonResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(stripCodeFence(rawText));
  } catch {
    return {
      ok: false,
      message: 'A resposta da IA não está em formato JSON válido.',
    };
  }
  const parsed = AiPlanGenerateOutputSchema.safeParse(decoded);
  if (!parsed.success) {
    return {
      ok: false,
      message:
        parsed.error.issues[0]?.message ??
        'A resposta da IA não seguiu o formato esperado para reorganização do plano.',
    };
  }
  return { ok: true, data: parsed.data };
}

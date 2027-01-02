import { z } from 'zod';
import {
  EXAM_PACKAGE_SOURCES,
  EXAM_PACKAGE_TITLE_MAX_LENGTH,
  IMAGE_ALT_TEXT_MAX_LENGTH,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_DIMENSION_PX,
  OBJECT_KEY_WEBP_REGEX,
  OFFICIAL_META_MAX_LENGTH,
  QUESTION_ALTERNATIVE_LETTERS,
  QUESTION_ALTERNATIVE_MAX_LENGTH,
  QUESTION_ANSWER_STATUSES,
  QUESTION_FORMATS,
  QUESTION_LEVELS,
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  QUESTION_STATEMENT_MAX_LENGTH,
  SHARED_PASSAGE_MAX_LENGTH,
  TAXONOMY_DIMENSIONS,
  hasControlCharacters,
  hasDangerousHtmlOrScript,
} from '@guara/core';
import { isoTimestampSchema, uuidSchema } from './primitives';

const noControlCharsRefine = (value: string) => !hasControlCharacters(value);
const noDangerousHtmlRefine = (value: string) => !hasDangerousHtmlOrScript(value);
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;
const LOCAL_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(160);

export const QuestionAnswerStatusSchema = z.enum(QUESTION_ANSWER_STATUSES);
export const BankQuestionFormatSchema = z.enum(QUESTION_FORMATS);
export const ExamPackageSourceSchema = z.enum(EXAM_PACKAGE_SOURCES);
export const BankQuestionLevelSchema = z.enum(QUESTION_LEVELS);
export const QuestionAlternativeLetterSchema = z.enum(QUESTION_ALTERNATIVE_LETTERS);
export const TaxonomyDimensionSchema = z.enum(TAXONOMY_DIMENSIONS);

export const QuestionAlternativeSchema = z
  .object({
    letter: QuestionAlternativeLetterSchema,
    text: z
      .string()
      .trim()
      .min(1, 'O texto da alternativa não pode ficar vazio.')
      .max(
        QUESTION_ALTERNATIVE_MAX_LENGTH,
        `A alternativa deve ter no máximo ${QUESTION_ALTERNATIVE_MAX_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, {
        message: 'A alternativa contém caracteres inválidos.',
      }),
  })
  .strict();

export const OfficialQuestionMetadataSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, 'Informe um título para o pacote da prova.')
      .max(
        EXAM_PACKAGE_TITLE_MAX_LENGTH,
        `O título deve ter no máximo ${EXAM_PACKAGE_TITLE_MAX_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, {
        message: 'O título contém caracteres inválidos.',
      }),
    board: z
      .string()
      .trim()
      .min(2, 'Informe a banca oficial.')
      .max(OFFICIAL_META_MAX_LENGTH, `A banca deve ter no máximo ${OFFICIAL_META_MAX_LENGTH} caracteres.`)
      .refine(noControlCharsRefine, { message: 'A banca contém caracteres inválidos.' }),
    year: z
      .number()
      .int('Informe um ano inteiro.')
      .min(QUESTION_MIN_YEAR, `O ano deve ser igual ou superior a ${QUESTION_MIN_YEAR}.`)
      .max(QUESTION_MAX_YEAR, `O ano deve ser igual ou inferior a ${QUESTION_MAX_YEAR}.`),
    agency: z
      .string()
      .trim()
      .min(2, 'Informe o órgão da prova.')
      .max(OFFICIAL_META_MAX_LENGTH, `O órgão deve ter no máximo ${OFFICIAL_META_MAX_LENGTH} caracteres.`)
      .refine(noControlCharsRefine, { message: 'O órgão contém caracteres inválidos.' }),
    role: z
      .string()
      .trim()
      .min(2, 'Informe o cargo da prova.')
      .max(OFFICIAL_META_MAX_LENGTH, `O cargo deve ter no máximo ${OFFICIAL_META_MAX_LENGTH} caracteres.`)
      .refine(noControlCharsRefine, { message: 'O cargo contém caracteres inválidos.' }),
    level: BankQuestionLevelSchema,
    format: BankQuestionFormatSchema,
  })
  .strict();

export type OfficialQuestionMetadataDto = z.infer<typeof OfficialQuestionMetadataSchema>;

const baseEntityFields = {
  id: uuidSchema,
  accountId: z.string().min(1).max(120),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  deletedAt: isoTimestampSchema.nullable().optional(),
  revision: z.number().int().nonnegative(),
};

export const QuestionAssetSchema = z
  .object({
    ...baseEntityFields,
    objectKey: z
      .string()
      .regex(OBJECT_KEY_WEBP_REGEX, 'A chave da imagem deve estar no formato <sha256>.webp.'),
    mimeType: z.literal('image/webp'),
    byteSize: z.number().int().positive().max(IMAGE_MAX_BYTES),
    width: z.number().int().positive().max(IMAGE_MAX_DIMENSION_PX),
    height: z.number().int().positive().max(IMAGE_MAX_DIMENSION_PX),
    altText: z
      .string()
      .trim()
      .min(1, 'Informe uma descrição alternativa para a imagem.')
      .max(
        IMAGE_ALT_TEXT_MAX_LENGTH,
        `O texto alternativo deve ter no máximo ${IMAGE_ALT_TEXT_MAX_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, {
        message: 'O texto alternativo contém caracteres inválidos.',
      }),
  })
  .strict();

export const ExamPackageSchema = z
  .object({
    ...baseEntityFields,
    title: z.string().trim().min(1).max(EXAM_PACKAGE_TITLE_MAX_LENGTH),
    board: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH),
    year: z.number().int().min(QUESTION_MIN_YEAR).max(QUESTION_MAX_YEAR),
    agency: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH),
    role: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH),
    level: BankQuestionLevelSchema,
    format: BankQuestionFormatSchema,
    source: ExamPackageSourceSchema,
    enabled: z.boolean(),
    isRemovable: z.boolean(),
    questionCount: z.number().int().nonnegative(),
  })
  .strict();

export const SharedPassageSchema = z
  .object({
    ...baseEntityFields,
    examPackageId: uuidSchema,
    title: z.string().trim().max(EXAM_PACKAGE_TITLE_MAX_LENGTH).optional(),
    content: z.string().trim().min(1).max(SHARED_PASSAGE_MAX_LENGTH),
    assetIds: z.array(uuidSchema).max(20),
  })
  .strict();

export const QuestionSchema = z
  .object({
    ...baseEntityFields,
    examPackageId: uuidSchema,
    sharedPassageId: uuidSchema.optional(),
    questionNumber: z.number().int().positive().max(500).optional(),
    statement: z.string().trim().min(1).max(QUESTION_STATEMENT_MAX_LENGTH),
    alternatives: z.array(QuestionAlternativeSchema).max(5),
    officialAnswer: z.string().trim().max(10).optional(),
    answerStatus: QuestionAnswerStatusSchema,
    board: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH),
    boardKey: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH).optional(),
    year: z.number().int().min(QUESTION_MIN_YEAR).max(QUESTION_MAX_YEAR),
    agency: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH),
    agencyKey: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH).optional(),
    role: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH),
    roleKey: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH).optional(),
    subjectId: uuidSchema.optional(),
    subjectKey: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH).optional(),
    topicId: uuidSchema.optional(),
    topicKey: z.string().trim().min(1).max(OFFICIAL_META_MAX_LENGTH).optional(),
    assetIds: z.array(uuidSchema).max(10),
    contentHash: z.string().regex(SHA256_HEX_REGEX),
    canonicalKey: z.string().min(1).max(200).optional(),
    origin: z.literal('real_exam'),
  })
  .strict();

export const TaxonomyAliasSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().trim().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    dimension: TaxonomyDimensionSchema,
    aliasKey: z
      .string()
      .trim()
      .min(1)
      .max(OFFICIAL_META_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'A chave do alias contém caracteres inválidos.' }),
    canonicalKey: z
      .string()
      .trim()
      .min(1)
      .max(OFFICIAL_META_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'A chave canônica contém caracteres inválidos.' }),
    displayLabel: z
      .string()
      .trim()
      .min(1)
      .max(OFFICIAL_META_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'O rótulo contém caracteres inválidos.' })
      .refine(noDangerousHtmlRefine, { message: 'O rótulo contém HTML não permitido.' }),
  })
  .strict();

export type TaxonomyAliasDto = z.infer<typeof TaxonomyAliasSchema>;

const safeBatchString = (maxLength: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `Informe ${label}.`)
    .max(maxLength, `${label} deve ter no máximo ${maxLength} caracteres.`)
    .refine(noControlCharsRefine, { message: `${label} contém caracteres inválidos.` })
    .refine(noDangerousHtmlRefine, { message: `${label} contém HTML não permitido.` });

export const QuestionBatchItemSchema = z
  .object({
    statement: safeBatchString(QUESTION_STATEMENT_MAX_LENGTH, 'o enunciado'),
    board: safeBatchString(OFFICIAL_META_MAX_LENGTH, 'a banca'),
    agency: safeBatchString(OFFICIAL_META_MAX_LENGTH, 'o órgão'),
    role: safeBatchString(OFFICIAL_META_MAX_LENGTH, 'o cargo'),
    year: z
      .number()
      .int('Informe um ano inteiro.')
      .min(QUESTION_MIN_YEAR, `O ano deve ser igual ou superior a ${QUESTION_MIN_YEAR}.`)
      .max(QUESTION_MAX_YEAR, `O ano deve ser igual ou inferior a ${QUESTION_MAX_YEAR}.`),
    subject: safeBatchString(OFFICIAL_META_MAX_LENGTH, 'a matéria').optional(),
    topic: safeBatchString(OFFICIAL_META_MAX_LENGTH, 'o tópico').optional(),
    subjectId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    topicId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    questionNumber: z.number().int().positive().max(500).optional(),
    alternatives: z
      .array(
        QuestionAlternativeSchema.extend({
          text: safeBatchString(QUESTION_ALTERNATIVE_MAX_LENGTH, 'a alternativa'),
        }),
      )
      .max(5)
      .optional(),
    officialAnswer: safeBatchString(10, 'o gabarito oficial').optional(),
    answerStatus: QuestionAnswerStatusSchema.default('valid'),
    level: BankQuestionLevelSchema.optional(),
    format: BankQuestionFormatSchema.optional(),
    title: safeBatchString(EXAM_PACKAGE_TITLE_MAX_LENGTH, 'o título do pacote').optional(),
    origin: z.literal('real_exam').optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.answerStatus !== 'annulled' && !value.officialAnswer?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['officialAnswer'],
        message: 'Informe o gabarito oficial ou marque a questão como anulada.',
      });
    }
  });

export type QuestionBatchItemDto = z.infer<typeof QuestionBatchItemSchema>;

export const ManualQuestionFormSchema = z
  .object({
    board: z
      .string()
      .trim()
      .min(2, 'Informe a banca oficial da questão.')
      .max(OFFICIAL_META_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'A banca contém caracteres inválidos.' }),
    year: z
      .number()
      .int('Informe um ano inteiro.')
      .min(QUESTION_MIN_YEAR, `O ano deve ser igual ou superior a ${QUESTION_MIN_YEAR}.`)
      .max(QUESTION_MAX_YEAR, `O ano deve ser igual ou inferior a ${QUESTION_MAX_YEAR}.`),
    agency: z
      .string()
      .trim()
      .min(2, 'Informe o órgão da prova.')
      .max(OFFICIAL_META_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'O órgão contém caracteres inválidos.' }),
    role: z
      .string()
      .trim()
      .min(2, 'Informe o cargo da prova.')
      .max(OFFICIAL_META_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'O cargo contém caracteres inválidos.' }),
    level: BankQuestionLevelSchema,
    format: BankQuestionFormatSchema,
    statement: z
      .string()
      .trim()
      .min(10, 'Informe o enunciado completo (mínimo de 10 caracteres).')
      .max(QUESTION_STATEMENT_MAX_LENGTH)
      .refine(noControlCharsRefine, { message: 'O enunciado contém caracteres inválidos.' }),
    alternatives: z.array(QuestionAlternativeSchema).max(5),
    answerStatus: QuestionAnswerStatusSchema,
    officialAnswer: z.string().trim().max(10).optional(),
    sharedPassageContent: z.string().trim().max(SHARED_PASSAGE_MAX_LENGTH).optional(),
    subjectId: z.string().trim().max(160).optional(),
    topicId: z.string().trim().max(160).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.answerStatus !== 'annulled' && !value.officialAnswer?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['officialAnswer'],
        message: 'Informe o gabarito oficial ou marque a questão como anulada.',
      });
    }
    if (value.format !== 'cebraspe_tf' && value.alternatives.length < 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['alternatives'],
        message: 'Preencha ao menos duas alternativas para múltipla escolha.',
      });
    }
  });

export type ManualQuestionFormDto = z.infer<typeof ManualQuestionFormSchema>;

export const AiQuestionItemOutputSchema = z
  .object({
    questionNumber: z.number().int().positive().max(500).optional(),
    statement: z.string().trim().min(1).max(QUESTION_STATEMENT_MAX_LENGTH),
    alternatives: z.array(QuestionAlternativeSchema).max(5).default([]),
    officialAnswer: z.string().trim().max(10).optional(),
    answerStatus: QuestionAnswerStatusSchema.default('valid'),
  })
  .strict();

export const AiQuestionExtractOutputSchema = z
  .object({
    questions: z.array(AiQuestionItemOutputSchema).min(1).max(200),
  })
  .strict();

export type AiQuestionExtractOutputDto = z.infer<typeof AiQuestionExtractOutputSchema>;

export type ParseAiQuestionsJsonResult =
  | { readonly ok: true; readonly data: AiQuestionExtractOutputDto }
  | { readonly ok: false; readonly message: string };

function stripCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1] ? match[1].trim() : trimmed;
}

export function parseAiQuestionsJson(rawText: string): ParseAiQuestionsJsonResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(stripCodeFence(rawText));
  } catch {
    return {
      ok: false,
      message: 'A resposta da IA não está em formato JSON válido.',
    };
  }
  const parsed = AiQuestionExtractOutputSchema.safeParse(decoded);
  if (!parsed.success) {
    return {
      ok: false,
      message:
        parsed.error.issues[0]?.message ??
        'A resposta da IA não seguiu o formato esperado para questões.',
    };
  }
  return { ok: true, data: parsed.data };
}

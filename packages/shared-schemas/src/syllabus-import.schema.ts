import { z } from 'zod';
import {
  SYLLABUS_MAX_SUBJECTS,
  SYLLABUS_MAX_SUBJECT_NAME_LENGTH,
  SYLLABUS_MAX_TOPICS_PER_SUBJECT,
  SYLLABUS_MAX_TOPIC_NAME_LENGTH,
  hasControlCharacters,
} from '@guara/core';
import { SYLLABUS_LEVEL_VALUES, TOPIC_WEIGHT_VALUES } from './syllabus.schema';

const noControlCharsRefine = (value: string) => !hasControlCharacters(value);

export const DraftTopicAiOutputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Informe o nome do tópico.')
      .max(
        SYLLABUS_MAX_TOPIC_NAME_LENGTH,
        `O nome do tópico deve ter no máximo ${SYLLABUS_MAX_TOPIC_NAME_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, {
        message: 'O nome do tópico contém caracteres inválidos.',
      }),
    weight: z.enum(TOPIC_WEIGHT_VALUES).optional().default('medium'),
  })
  .strict();

export type DraftTopicAiOutputDto = z.infer<typeof DraftTopicAiOutputSchema>;

export const DraftSubjectAiOutputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Informe o nome da matéria.')
      .max(
        SYLLABUS_MAX_SUBJECT_NAME_LENGTH,
        `O nome da matéria deve ter no máximo ${SYLLABUS_MAX_SUBJECT_NAME_LENGTH} caracteres.`,
      )
      .refine(noControlCharsRefine, {
        message: 'O nome da matéria contém caracteres inválidos.',
      }),
    topics: z
      .array(DraftTopicAiOutputSchema)
      .min(1, 'Cada matéria deve ter ao menos um tópico.')
      .max(
        SYLLABUS_MAX_TOPICS_PER_SUBJECT,
        `Limite de ${SYLLABUS_MAX_TOPICS_PER_SUBJECT} tópicos por matéria.`,
      ),
  })
  .strict();

export type DraftSubjectAiOutputDto = z.infer<typeof DraftSubjectAiOutputSchema>;

export const SyllabusAiOutputSchema = z
  .object({
    subjects: z
      .array(DraftSubjectAiOutputSchema)
      .min(1, 'A resposta não trouxe nenhuma matéria.')
      .max(
        SYLLABUS_MAX_SUBJECTS,
        `Limite de ${SYLLABUS_MAX_SUBJECTS} matérias por importação.`,
      ),
  })
  .strict();

export type SyllabusAiOutputDto = z.infer<typeof SyllabusAiOutputSchema>;

export type ParseAiSyllabusJsonResult =
  | { readonly ok: true; readonly data: SyllabusAiOutputDto }
  | { readonly ok: false; readonly message: string };

function stripMarkdownCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1] ? match[1].trim() : trimmed;
}

export function parseAiSyllabusJson(rawText: string): ParseAiSyllabusJsonResult {
  const unwrapped = stripMarkdownCodeFence(rawText);
  let decoded: unknown;
  try {
    decoded = JSON.parse(unwrapped);
  } catch {
    return {
      ok: false,
      message: 'A resposta da IA não está em formato JSON válido.',
    };
  }

  const parsed = SyllabusAiOutputSchema.safeParse(decoded);
  if (!parsed.success) {
    return {
      ok: false,
      message:
        parsed.error.issues[0]?.message ??
        'A resposta da IA não seguiu o formato esperado de matérias e tópicos.',
    };
  }

  return { ok: true, data: parsed.data };
}

export const RoleSearchFormSchema = z
  .object({
    role: z
      .string()
      .trim()
      .min(2, 'Informe o cargo desejado (mínimo de 2 caracteres).')
      .max(120, 'O cargo deve ter no máximo 120 caracteres.')
      .refine(noControlCharsRefine, {
        message: 'O cargo contém caracteres inválidos.',
      }),
    agency: z
      .string()
      .trim()
      .max(120, 'O órgão deve ter no máximo 120 caracteres.')
      .refine(noControlCharsRefine, {
        message: 'O órgão contém caracteres inválidos.',
      })
      .optional(),
    board: z
      .string()
      .trim()
      .max(80, 'A banca deve ter no máximo 80 caracteres.')
      .refine(noControlCharsRefine, {
        message: 'A banca contém caracteres inválidos.',
      })
      .optional(),
    level: z.enum(SYLLABUS_LEVEL_VALUES),
    area: z
      .string()
      .trim()
      .max(80, 'A área deve ter no máximo 80 caracteres.')
      .refine(noControlCharsRefine, {
        message: 'A área contém caracteres inválidos.',
      })
      .optional(),
  })
  .strict();

export type RoleSearchFormDto = z.infer<typeof RoleSearchFormSchema>;

import { z } from 'zod';
import { isValidSyllabusIsoDate } from '@guara/core';

export const TOPIC_WEIGHT_VALUES = ['high', 'medium', 'low'] as const;
export const SCORING_MODE_VALUES = ['standard', 'cebraspe'] as const;
export const SYLLABUS_LEVEL_VALUES = ['medio', 'superior'] as const;
export const SYLLABUS_STATUS_VALUES = ['active', 'archived'] as const;

export const TopicWeightSchema = z.enum(TOPIC_WEIGHT_VALUES);
export const ScoringModeSchema = z.enum(SCORING_MODE_VALUES);

export const TopicMilestonesSchema = z
  .object({
    theory: z.boolean(),
    questions: z.boolean(),
    review1: z.boolean(),
    review2: z.boolean(),
    review3: z.boolean(),
  })
  .strict();

export const IsoCalendarDateSchema = z
  .string()
  .trim()
  .refine((value) => isValidSyllabusIsoDate(value), {
    message: 'Informe uma data válida no formato AAAA-MM-DD.',
  });

export const CutoffScoreSchema = z
  .number({ message: 'Informe um número válido para a nota de corte.' })
  .finite('Informe um número válido para a nota de corte.')
  .min(0, 'A nota de corte deve estar entre 0 e 100.')
  .max(100, 'A nota de corte deve estar entre 0 e 100.');

export const SyllabusExamProfileFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Informe o nome do concurso.')
      .max(120, 'O nome do concurso deve ter no máximo 120 caracteres.'),
    board: z
      .string()
      .trim()
      .max(80, 'A banca deve ter no máximo 80 caracteres.')
      .optional(),
    examDate: IsoCalendarDateSchema.nullable().optional(),
    cutoffScore: CutoffScoreSchema.nullable().optional(),
    scoringMode: ScoringModeSchema,
    level: z.enum(SYLLABUS_LEVEL_VALUES),
    status: z.enum(SYLLABUS_STATUS_VALUES).optional(),
    category: z
      .string()
      .trim()
      .min(1, 'Informe a categoria da prova.')
      .max(60, 'A categoria deve ter no máximo 60 caracteres.')
      .optional(),
    targetExam: z
      .string()
      .trim()
      .max(140, 'O exame alvo deve ter no máximo 140 caracteres.')
      .optional(),
    aiGuidelines: z
      .string()
      .trim()
      .max(1000, 'As orientações devem ter no máximo 1000 caracteres.')
      .optional(),
    radarArea: z
      .string()
      .trim()
      .max(120, 'A área do radar deve ter no máximo 120 caracteres.')
      .optional(),
    radarKeywords: z
      .array(z.string().trim().min(1).max(60))
      .max(30, 'Informe no máximo 30 palavras-chave.')
      .optional(),
  })
  .strict();

export type SyllabusExamProfileFormDto = z.infer<typeof SyllabusExamProfileFormSchema>;

export const SubjectFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Informe o nome da matéria.')
      .max(120, 'O nome da matéria deve ter no máximo 120 caracteres.'),
    weight: TopicWeightSchema,
  })
  .strict();

export type SubjectFormDto = z.infer<typeof SubjectFormSchema>;

export const TopicFormSchema = z
  .object({
    subjectName: z
      .string()
      .trim()
      .min(1, 'Informe a matéria do tópico.')
      .max(120, 'O nome da matéria deve ter no máximo 120 caracteres.'),
    name: z
      .string()
      .trim()
      .min(1, 'Informe o nome do tópico.')
      .max(120, 'O nome do tópico deve ter no máximo 120 caracteres.'),
    weight: TopicWeightSchema,
  })
  .strict();

export type TopicFormDto = z.infer<typeof TopicFormSchema>;

export const TopicNotesSchema = z
  .object({
    notes: z
      .string()
      .max(5000, 'As anotações devem ter no máximo 5000 caracteres.'),
  })
  .strict();

export type TopicNotesDto = z.infer<typeof TopicNotesSchema>;

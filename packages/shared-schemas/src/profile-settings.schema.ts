import { z } from 'zod';
import { isValidSyllabusIsoDate } from '@guara/core';
import { isoTimestampSchema } from './primitives';

export const QUESTION_FORMAT_VALUES = ['auto', 'a-e', 'a-d', 'cebraspe', 'mixed'] as const;
export const EXAM_LEVEL_VALUES = ['medio', 'superior'] as const;
export const EXAM_PROFILE_STATUS_VALUES = ['active', 'archived'] as const;
export const EXAM_SCORING_MODE_VALUES = ['standard', 'cebraspe'] as const;

export const QuestionFormatSchema = z.enum(QUESTION_FORMAT_VALUES);
export const ExamLevelSchema = z.enum(EXAM_LEVEL_VALUES);
export const ExamProfileStatusSchema = z.enum(EXAM_PROFILE_STATUS_VALUES);
export const ExamScoringModeSchema = z.enum(EXAM_SCORING_MODE_VALUES);

export const UserProfileLocalSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, 'Informe um nome de exibição.')
      .max(80, 'O nome de exibição deve ter no máximo 80 caracteres.'),
    timezone: z
      .string()
      .trim()
      .min(1, 'Selecione um fuso horário válido.')
      .max(80, 'Fuso horário inválido.'),
    updatedAt: isoTimestampSchema,
  })
  .strict();

export type UserProfileLocalDto = z.infer<typeof UserProfileLocalSchema>;

export const ExamProfileSettingsSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Informe o nome do concurso.')
      .max(120, 'O nome do concurso deve ter no máximo 120 caracteres.'),
    category: z
      .string()
      .trim()
      .min(1, 'Informe a categoria da prova.')
      .max(60, 'A categoria deve ter no máximo 60 caracteres.'),
    questionFormat: QuestionFormatSchema,
    targetExam: z
      .string()
      .trim()
      .max(140, 'O exame alvo deve ter no máximo 140 caracteres.'),
    level: ExamLevelSchema,
    aiGuidelines: z
      .string()
      .trim()
      .max(1000, 'As orientações devem ter no máximo 1000 caracteres.'),
    radarArea: z
      .string()
      .trim()
      .max(120, 'A área do radar deve ter no máximo 120 caracteres.'),
    radarKeywords: z
      .array(z.string().trim().min(1).max(60))
      .max(30, 'Informe no máximo 30 palavras-chave.'),
    board: z.string().trim().max(80).optional(),
    examDate: z
      .string()
      .refine((value) => isValidSyllabusIsoDate(value), {
        message: 'Use o formato de data válido AAAA-MM-DD.',
      })
      .nullable()
      .optional(),
    cutoffScore: z.number().finite().min(0).max(100).nullable().optional(),
    scoringMode: ExamScoringModeSchema.optional(),
  })
  .strict();

export type ExamProfileSettingsDto = z.infer<typeof ExamProfileSettingsSchema>;

import { z } from 'zod';
import { isoTimestampSchema } from './primitives';
import {
  ExamLevelSchema,
  ExamProfileStatusSchema,
  ExamScoringModeSchema,
  QuestionFormatSchema,
  UserProfileLocalSchema,
} from './profile-settings.schema';
import { StudyBlockRecordSchema } from './study-plan.schema';
import {
  QuestionAttemptRecordSchema,
  QuestionReportRecordSchema,
} from './question-session.schema';
import { MockExamRunSchema } from './mock-exam.schema';
import { ErrorEntrySchema } from './error-notebook.schema';
import { FlashcardDeckSchema, FlashcardSchema } from './flashcards.schema';
import { GamificationCivilDateSchema, XpSourceSchema } from './gamification.schema';
import { MicroLessonSchema, TopicMasteryStateSchema } from './learning-mode.schema';
import { TaxonomyAliasSchema } from './question-bank.schema';

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

export const SUSPICIOUS_SECRET_KEY_REGEX =
  /(api[_-]?key|token|secret|password|senha|recovery[_-]?code|authorization|bearer|credential|private[_-]?key)/i;

const HEX_COLOR_SCHEMA = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const SHA256_HEX_SCHEMA = z.string().regex(/^[a-f0-9]{64}$/);
const LOCAL_ENTITY_ID_SCHEMA = z.string().min(1).max(160);

export function findSuspiciousSecretKeys(value: unknown, currentPath = ''): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const nextPath = `${currentPath}[${i}]`;
      hits.push(...findSuspiciousSecretKeys(value[i], nextPath));
    }
    return hits;
  }

  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      if (SUSPICIOUS_SECRET_KEY_REGEX.test(key)) {
        hits.push(nextPath);
      }
      hits.push(...findSuspiciousSecretKeys(nested, nextPath));
    }
  }

  return hits;
}

export const BackupExamProfileSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    name: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(60),
    questionFormat: QuestionFormatSchema,
    targetExam: z.string().trim().max(140),
    level: ExamLevelSchema,
    aiGuidelines: z.string().trim().max(1000),
    radarArea: z.string().trim().max(120),
    radarKeywords: z.array(z.string().trim().min(1).max(60)).max(30),
    board: z.string().trim().max(80).optional(),
    examDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    cutoffScore: z.number().finite().min(0).max(100).nullable().optional(),
    scoringMode: ExamScoringModeSchema.optional(),
    status: ExamProfileStatusSchema,
  })
  .strict();

const FOCUS_LOG_MODES = new Set(['pomodoro', 'free_study', 'free_work', 'manual_external']);

export const BackupSessionLogSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    startedAt: isoTimestampSchema,
    idempotencyKey: z.string().min(1).max(200),
    totalQuestions: z.number().int().nonnegative().max(10000),
    correctQuestions: z.number().int().nonnegative().max(10000),
    subjectQuery: z.string().min(1).max(200),
    subjectId: LOCAL_ENTITY_ID_SCHEMA.optional(),
    board: z.string().max(120).optional(),
    mode: z
      .enum(['standard', 'express_5min', 'pomodoro', 'free_study', 'free_work', 'manual_external'])
      .optional(),
    focusCategory: z.enum(['study', 'work']).optional(),
    durationSeconds: z.number().int().nonnegative().max(86_400).optional(),
    durationMinutes: z.number().int().nonnegative().max(1440).optional(),
  })
  .strict()
  .superRefine((row, ctx) => {
    const isFocusLog = row.mode !== undefined && FOCUS_LOG_MODES.has(row.mode);
    if (!isFocusLog && row.totalQuestions <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalQuestions'],
        message: 'Total de questões deve ser maior que zero.',
      });
    }
    if (row.correctQuestions > row.totalQuestions) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['correctQuestions'],
        message: 'Número de acertos maior que o total de questões.',
      });
    }
  });

export const BackupXpEventSchema = z
  .object({
    id: LOCAL_ENTITY_ID_SCHEMA,
    accountId: z.string().min(1).max(120),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    deletedAt: isoTimestampSchema.nullable().optional(),
    revision: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1).max(200),
    points: z.number().int().nonnegative().max(1_000_000),
    reason: z.string().min(1).max(120),
    source: XpSourceSchema.optional(),
    amount: z.number().finite().int().positive().max(1_000_000).optional(),
    civilDate: GamificationCivilDateSchema.optional(),
    referenceId: LOCAL_ENTITY_ID_SCHEMA.optional(),
  })
  .strict();

export const BackupAppearanceSchema = z
  .object({
    themeMode: z.enum(['light', 'dark', 'system']),
    presetId: z.string().min(1).max(60),
    density: z.enum(['comfortable', 'compact']),
    fontScale: z.number().min(0.85).max(1.3),
    soundEnabled: z.boolean(),
    soundVolume: z.number().min(0).max(100),
    reducedMotion: z.boolean(),
    customColors: z
      .object({
        accent: HEX_COLOR_SCHEMA.optional(),
        bg: HEX_COLOR_SCHEMA.optional(),
        surface: HEX_COLOR_SCHEMA.optional(),
        text: HEX_COLOR_SCHEMA.optional(),
      })
      .strict(),
  })
  .strict();

export const GuaraBackupDataSchema = z
  .object({
    profile: UserProfileLocalSchema.nullable(),
    examProfiles: z.array(BackupExamProfileSchema),
    sessionLogs: z.array(BackupSessionLogSchema),
    xpEvents: z.array(BackupXpEventSchema),
    studyBlocks: z.array(StudyBlockRecordSchema).optional(),
    questionAttempts: z.array(QuestionAttemptRecordSchema).optional(),
    questionReports: z.array(QuestionReportRecordSchema).optional(),
    mockExamRuns: z.array(MockExamRunSchema).optional(),
    errorEntries: z.array(ErrorEntrySchema).optional(),
    flashcardDecks: z.array(FlashcardDeckSchema).optional(),
    flashcards: z.array(FlashcardSchema).optional(),
    learningLessonCache: z.array(MicroLessonSchema).optional(),
    learningProgress: z.array(TopicMasteryStateSchema).optional(),
    taxonomy_aliases: z.array(TaxonomyAliasSchema).optional(),
    appearance: BackupAppearanceSchema.optional(),
  })
  .strict();

export const BackupEnvelopeSchema = z
  .object({
    format: z.literal('guara-backup'),
    schemaVersion: z.literal(1),
    exportedAt: isoTimestampSchema,
    accountScope: z.literal('local'),
    checksumSha256: SHA256_HEX_SCHEMA,
    data: GuaraBackupDataSchema,
  })
  .strict();

export type BackupEnvelopeDto = z.infer<typeof BackupEnvelopeSchema>;

export type ParseBackupJsonResult =
  | { readonly ok: true; readonly value: BackupEnvelopeDto }
  | { readonly ok: false; readonly error: string };

export function parseAndValidateBackupJson(
  rawText: string,
  options: { readonly maxBytes?: number } = {},
): ParseBackupJsonResult {
  const maxBytes = options.maxBytes ?? MAX_BACKUP_BYTES;
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    return {
      ok: false,
      error: 'O arquivo excede o limite máximo permitido de 10 MB.',
    };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'O arquivo selecionado não contém JSON válido ou está corrompido.',
    };
  }

  const secretHits = findSuspiciousSecretKeys(parsedUnknown);
  if (secretHits.length > 0) {
    return {
      ok: false,
      error: `Campo sensível rejeitado por segurança no backup: ${secretHits[0]}.`,
    };
  }

  const result = BackupEnvelopeSchema.safeParse(parsedUnknown);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const pathLabel = firstIssue?.path.length ? ` (${firstIssue.path.join('.')})` : '';
    const message =
      firstIssue?.code === 'unrecognized_keys'
        ? `O arquivo contém campos desconhecidos não permitidos${pathLabel}.`
        : `Estrutura de backup inválida${pathLabel}.`;
    return {
      ok: false,
      error: message,
    };
  }

  return { ok: true, value: result.data };
}

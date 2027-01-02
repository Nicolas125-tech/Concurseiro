import { z } from 'zod';
import { isoTimestampSchema, uuidSchema } from './primitives';

export { isoTimestampSchema, uuidSchema };

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1),
    details: z.unknown().optional(),
  }),
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export const entityRecordSchema = z.object({
  id: uuidSchema,
  accountId: z.string().min(1),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  deletedAt: isoTimestampSchema.nullable().optional(),
  revision: z.number().int().nonnegative(),
});

export type EntityRecordDto = z.infer<typeof entityRecordSchema>;
export * from './profile-settings.schema';
export * from './backup.schema';
export * from './ai-config.schema';
export * from './syllabus.schema';
export * from './syllabus-import.schema';
export * from './question-bank.schema';
export * from './study-plan.schema';
export * from './daily-trail.schema';
export * from './question-session.schema';
export * from './mock-exam.schema';
export * from './error-notebook.schema';
export * from './flashcards.schema';
export * from './focus-timer.schema';
export * from './gamification.schema';
export * from './learning-mode.schema';
export * from './dashboard.schema';

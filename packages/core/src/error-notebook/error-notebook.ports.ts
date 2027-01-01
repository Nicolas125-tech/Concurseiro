import type { AccountId, EntityId } from '../ports';
import type {
  DueFlashcardReviewItem,
  ErrorEntry,
  FlashcardReviewQuality,
} from './error-notebook.types';

export interface ErrorToFlashcardInput {
  readonly accountId: AccountId;
  readonly entry: ErrorEntry;
}

export type ErrorToFlashcardResult =
  | {
      readonly ok: true;
      readonly flashcardId: EntityId;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

/**
 * Porta opcional e pura para converter um item do Caderno de Erros em flashcard.
 * Mantém error-notebook livre de ciclos com o módulo flashcards.
 */
export interface ErrorToFlashcardPort {
  convertFromError(input: ErrorToFlashcardInput): Promise<ErrorToFlashcardResult>;
}

export const NOOP_ERROR_TO_FLASHCARD_PORT: ErrorToFlashcardPort = {
  convertFromError: async () => ({
    ok: false,
    message:
      'A conversão automática para flashcards ainda não está ativa neste dispositivo. Você pode criar o cartão em Baralhos de Flashcards.',
  }),
};

export interface DueFlashcardsQueueInput {
  readonly accountId: AccountId;
  readonly examProfileId?: EntityId;
  readonly civilDate: string;
}

export interface GradeFlashcardReviewInput {
  readonly accountId: AccountId;
  readonly flashcardId: EntityId;
  readonly quality: FlashcardReviewQuality;
  readonly civilDate: string;
}

/**
 * Porta opcional e pura para listar flashcards vencidos na fila unificada (T-29/T-30).
 * Mantém error-notebook livre de ciclos com o módulo flashcards.
 */
export interface DueFlashcardsQueuePort {
  listDueFlashcards(input: DueFlashcardsQueueInput): Promise<readonly DueFlashcardReviewItem[]>;
  gradeFlashcard?(input: GradeFlashcardReviewInput): Promise<void>;
}

export const EMPTY_DUE_FLASHCARDS_QUEUE_PORT: DueFlashcardsQueuePort = {
  listDueFlashcards: async () => [],
};

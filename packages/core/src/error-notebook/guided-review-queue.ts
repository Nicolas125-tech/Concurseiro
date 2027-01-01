import { isValidCivilDate } from '../study-plan/study-plan.types';
import { isErrorDueOnDate } from './error-schedule';
import type {
  DueFlashcardReviewItem,
  ErrorEntry,
  UnifiedReviewQueueItem,
} from './error-notebook.types';

export interface BuildUnifiedReviewQueueInput {
  readonly dueErrors: readonly ErrorEntry[];
  readonly dueFlashcards: readonly DueFlashcardReviewItem[];
  readonly civilDate: string;
}

/**
 * Mescla erros vencidos (1/3/7d) e flashcards vencidos (SM-2) em uma única fila determinística.
 * Erros concluídos (graduated) ou itens com data futura são ignorados.
 */
export function buildUnifiedReviewQueue(
  input: BuildUnifiedReviewQueueInput,
): readonly UnifiedReviewQueueItem[] {
  const { dueErrors, dueFlashcards, civilDate } = input;
  if (!isValidCivilDate(civilDate)) {
    return [];
  }

  const items: UnifiedReviewQueueItem[] = [];

  for (const entry of dueErrors) {
    if (isErrorDueOnDate(entry, civilDate)) {
      items.push({
        kind: 'error',
        id: entry.id,
        dueDate: entry.nextReviewDate,
        entry,
      });
    }
  }

  for (const flashcard of dueFlashcards) {
    if (!flashcard || typeof flashcard.id !== 'string' || flashcard.id.trim().length === 0) {
      continue;
    }
    if (!isValidCivilDate(flashcard.dueDate) || flashcard.dueDate > civilDate) {
      continue;
    }
    items.push({
      kind: 'flashcard',
      id: flashcard.id,
      dueDate: flashcard.dueDate,
      flashcard,
    });
  }

  items.sort((a, b) => {
    const byDate = a.dueDate.localeCompare(b.dueDate);
    if (byDate !== 0) {
      return byDate;
    }
    if (a.kind !== b.kind) {
      return a.kind === 'error' ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  return items;
}

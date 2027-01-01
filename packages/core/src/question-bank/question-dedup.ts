import type { AccountId } from '../ports/storage.port';
import { computeQuestionContentHash } from './content-hash';
import type {
  ClassifiedDraftQuestion,
  DraftQuestion,
  Question,
  QuestionDedupSummary,
} from './question-bank.types';

export interface ClassifyDraftQuestionsInput {
  readonly accountId: AccountId;
  readonly draftQuestions: readonly DraftQuestion[];
  readonly existingQuestions: readonly Question[];
}

export async function classifyDraftQuestions(
  input: ClassifyDraftQuestionsInput,
): Promise<QuestionDedupSummary> {
  const existingHashes = new Set<string>();
  for (const existing of input.existingQuestions) {
    if (existing.accountId !== input.accountId || existing.deletedAt) {
      continue;
    }
    if (typeof existing.contentHash === 'string' && existing.contentHash.length > 0) {
      existingHashes.add(existing.contentHash);
    }
  }

  const seenInDraft = new Set<string>();
  const items: ClassifiedDraftQuestion[] = [];
  let newCount = 0;
  let duplicateCount = 0;

  for (const question of input.draftQuestions) {
    const contentHash = await computeQuestionContentHash({
      statement: question.statement,
      board: question.board,
      year: question.year,
      agency: question.agency,
    });

    const isDup = existingHashes.has(contentHash) || seenInDraft.has(contentHash);
    if (isDup) {
      duplicateCount += 1;
      items.push({ question, contentHash, dedupStatus: 'duplicate' });
    } else {
      seenInDraft.add(contentHash);
      newCount += 1;
      items.push({ question, contentHash, dedupStatus: 'new' });
    }
  }

  return {
    items,
    newCount,
    duplicateCount,
  };
}

import { sha256Hex } from '../backup/backup-crypto';

export interface QuestionHashInput {
  readonly statement: string;
  readonly board: string;
  readonly year: number;
  readonly agency: string;
  readonly boardKey?: string;
  readonly agencyKey?: string;
}

export function normalizeForHash(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildQuestionHashInput(input: QuestionHashInput): string {
  const boardToken =
    input.boardKey !== undefined ? normalizeForHash(input.boardKey) : normalizeForHash(input.board);
  const agencyToken =
    input.agencyKey !== undefined
      ? normalizeForHash(input.agencyKey)
      : normalizeForHash(input.agency);
  return [
    normalizeForHash(input.statement),
    boardToken,
    String(input.year),
    agencyToken,
  ].join('|');
}

export async function computeQuestionContentHash(input: QuestionHashInput): Promise<string> {
  return sha256Hex(buildQuestionHashInput(input));
}

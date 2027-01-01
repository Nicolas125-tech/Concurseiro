import { sha256Hex } from '../backup/backup-crypto';

export interface QuestionHashInput {
  readonly statement: string;
  readonly board: string;
  readonly year: number;
  readonly agency: string;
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
  return [
    normalizeForHash(input.statement),
    normalizeForHash(input.board),
    String(input.year),
    normalizeForHash(input.agency),
  ].join('|');
}

export async function computeQuestionContentHash(input: QuestionHashInput): Promise<string> {
  return sha256Hex(buildQuestionHashInput(input));
}

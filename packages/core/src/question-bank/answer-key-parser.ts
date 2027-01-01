import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import type { PdfTextItem } from '../syllabus-import/syllabus-import.types';
import { groupSortedItemsIntoLines } from './column-layout-sorter';
import type { ParsedAnswerKeyEntry } from './question-bank.types';

const ENTRY_PATTERN =
  /(?:^|[\s;|])(?:QUEST(?:[ÃA]O|AO)\s+)?0*(\d{1,3})\s*(?:[).:\-–—]|\s)\s*(?:\(\s*(ANULADA|ALTERADA)\s*\)\s*)?(ANULADA|ALTERADA(?:\s*[:\-–—]?\s*(?:->\s*)?([A-E]))?|([A-E])(?:\s*\(\s*(ALTERADA)\s*\)|\s+(ALTERADA)|\s*\*)?)(?=$|[\s;|,])/gi;

const MAX_QUESTION_NUMBER = 250;

function normalizeAnswerEntry(
  questionNumber: number,
  rawToken: string,
  changedLetterAfter?: string,
  plainLetter?: string,
  changedSuffixParen?: string,
  changedSuffixPlain?: string,
): ParsedAnswerKeyEntry | null {
  if (!Number.isInteger(questionNumber) || questionNumber < 1 || questionNumber > MAX_QUESTION_NUMBER) {
    return null;
  }

  const upperToken = rawToken.toUpperCase();
  if (upperToken === 'ANULADA') {
    return {
      questionNumber,
      answerStatus: 'annulled',
    };
  }

  if (upperToken.startsWith('ALTERADA')) {
    const letter = changedLetterAfter?.toUpperCase();
    return {
      questionNumber,
      answerStatus: 'changed',
      ...(letter ? { officialAnswer: letter } : {}),
    };
  }

  const letter = plainLetter?.toUpperCase();
  if (!letter) {
    return null;
  }

  const isChanged =
    Boolean(changedSuffixParen) ||
    Boolean(changedSuffixPlain) ||
    rawToken.trim().endsWith('*');

  return {
    questionNumber,
    answerStatus: isChanged ? 'changed' : 'valid',
    officialAnswer: letter,
  };
}

export function parseAnswerKey(
  input: string | readonly PdfTextItem[],
): Map<number, ParsedAnswerKeyEntry> {
  const rawText =
    typeof input === 'string'
      ? input
      : groupSortedItemsIntoLines(input)
          .map((line) => line.text)
          .join('\n');

  const cleaned = stripControlChars(rawText);
  const result = new Map<number, ParsedAnswerKeyEntry>();

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }

    ENTRY_PATTERN.lastIndex = 0;
    let match = ENTRY_PATTERN.exec(line);
    while (match !== null) {
      const qNum = Number(match[1]);
      const prefixFlag = match[2]?.toUpperCase();
      const bodyToken = match[3] ?? '';
      const changedLetterAfter = match[4];
      const plainLetter = match[5];
      const changedParen = match[6];
      const changedPlain = match[7];

      const entry =
        prefixFlag === 'ANULADA'
          ? normalizeAnswerEntry(qNum, 'ANULADA')
          : prefixFlag === 'ALTERADA'
            ? normalizeAnswerEntry(qNum, 'ALTERADA', plainLetter ?? changedLetterAfter)
            : normalizeAnswerEntry(
                qNum,
                bodyToken,
                changedLetterAfter,
                plainLetter,
                changedParen,
                changedPlain,
              );

      if (entry) {
        result.set(entry.questionNumber, entry);
      }

      match = ENTRY_PATTERN.exec(line);
    }
  }

  return result;
}

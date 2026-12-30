export interface QuickLogParsed {
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly subjectQuery: string;
  readonly board?: string;
}

export type QuickLogResult =
  | { readonly ok: true; readonly value: QuickLogParsed }
  | { readonly ok: false; readonly error: string };

const INTEGER_PATTERN = /^-?\d+$/;

function parseStrictInteger(raw: string): number | null {
  if (!INTEGER_PATTERN.test(raw)) {
    return null;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    return null;
  }
  return value;
}

export function parseQuickLog(input: string): QuickLogResult {
  const normalized = input.trim().replace(/\s+/g, ' ');
  if (normalized.length === 0) {
    return {
      ok: false,
      error: 'Informe total de questões, acertos e matéria. Ex.: 30 22 adm cebraspe.',
    };
  }

  const tokens = normalized.split(' ');
  const rawTotal = tokens[0];
  const rawCorrect = tokens[1];
  const rawSubject = tokens[2];

  if (!rawTotal || !rawCorrect) {
    return {
      ok: false,
      error: 'Informe total de questões, acertos e matéria. Ex.: 30 22 adm.',
    };
  }

  const totalQuestions = parseStrictInteger(rawTotal);
  if (totalQuestions === null || totalQuestions <= 0) {
    return {
      ok: false,
      error: 'O total de questões deve ser um número inteiro maior que zero.',
    };
  }

  const correctQuestions = parseStrictInteger(rawCorrect);
  if (correctQuestions === null) {
    return {
      ok: false,
      error: 'O número de acertos deve ser um número inteiro válido.',
    };
  }

  if (correctQuestions < 0) {
    return {
      ok: false,
      error: 'O número de acertos não pode ser negativo.',
    };
  }

  if (correctQuestions > totalQuestions) {
    return {
      ok: false,
      error: 'O número de acertos não pode ser maior que o total de questões.',
    };
  }

  if (!rawSubject || rawSubject.trim().length === 0) {
    return {
      ok: false,
      error: 'Informe a matéria após o total e os acertos. Ex.: 30 22 adm.',
    };
  }

  const subjectQuery = rawSubject.trim();
  const boardParts = tokens.slice(3).filter((part) => part.length > 0);

  if (boardParts.length > 0) {
    return {
      ok: true,
      value: {
        totalQuestions,
        correctQuestions,
        subjectQuery,
        board: boardParts.join(' '),
      },
    };
  }

  return {
    ok: true,
    value: {
      totalQuestions,
      correctQuestions,
      subjectQuery,
    },
  };
}

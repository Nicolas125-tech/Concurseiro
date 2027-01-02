import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import {
  QUESTION_ALTERNATIVE_LETTERS,
  type QuestionAlternativeLetter,
  type QuestionAnswerStatus,
} from './question-bank.types';
import { containsForbiddenPrototypeKey, normalizeTaxonomyToken } from './taxonomy-normalizer';
import {
  BATCH_MAX_BYTES,
  BATCH_MAX_ITEMS,
  FORBIDDEN_PROTO_KEYS,
  type ParseQuestionBatchResult,
  type RawBatchAlternativeInput,
  type RawBatchQuestionInput,
} from './taxonomy.types';

const ALTERNATIVE_LETTER_SET: ReadonlySet<string> = new Set(QUESTION_ALTERNATIVE_LETTERS);

interface TextEncoderLike {
  encode(input: string): Uint8Array;
}

interface TextEncoderConstructorLike {
  new (): TextEncoderLike;
}

function utf8ByteLength(text: string): number {
  const Encoder = (globalThis as unknown as { readonly TextEncoder?: TextEncoderConstructorLike })
    .TextEncoder;
  if (Encoder) {
    return new Encoder().encode(text).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function makeEnvelopeError(
  code: 'INVALID_SCHEMA' | 'LIMIT_EXCEEDED' | 'XSS_REJECTED',
  field: string,
  message: string,
): ParseQuestionBatchResult {
  return {
    ok: false,
    code,
    message,
    issues: [{ rowIndex: 0, field, code, message }],
  };
}

export function parseQuestionBatchJson(rawText: string): ParseQuestionBatchResult {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return makeEnvelopeError(
      'INVALID_SCHEMA',
      'payload',
      'O arquivo JSON está vazio.',
    );
  }

  if (utf8ByteLength(rawText) > BATCH_MAX_BYTES) {
    return makeEnvelopeError(
      'LIMIT_EXCEEDED',
      'payload',
      'O arquivo excede o limite máximo de 5 MB por lote.',
    );
  }

  const withoutBom = rawText.replace(/^\uFEFF/, '');
  let protoKeyDetected = false;
  let decoded: unknown;
  try {
    decoded = JSON.parse(withoutBom, (key, value: unknown) => {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        protoKeyDetected = true;
      }
      return value;
    });
  } catch {
    return makeEnvelopeError(
      'INVALID_SCHEMA',
      'payload',
      'O conteúdo informado não é um JSON válido.',
    );
  }

  if (protoKeyDetected || containsForbiddenPrototypeKey(decoded)) {
    return makeEnvelopeError(
      'INVALID_SCHEMA',
      'payload',
      'O JSON contém chaves não permitidas por segurança.',
    );
  }

  let rawItems: unknown;
  if (Array.isArray(decoded)) {
    rawItems = decoded;
  } else if (decoded !== null && typeof decoded === 'object' && 'questions' in decoded) {
    rawItems = (decoded as Record<string, unknown>).questions;
  } else {
    return makeEnvelopeError(
      'INVALID_SCHEMA',
      'payload',
      'Estrutura JSON inválida. Envie uma lista de questões ou um objeto com a propriedade "questions".',
    );
  }

  if (!Array.isArray(rawItems)) {
    return makeEnvelopeError(
      'INVALID_SCHEMA',
      'questions',
      'O campo "questions" precisa ser uma lista.',
    );
  }

  if (rawItems.length > BATCH_MAX_ITEMS) {
    return makeEnvelopeError(
      'LIMIT_EXCEEDED',
      'questions',
      `O lote excede o limite máximo de ${BATCH_MAX_ITEMS} questões por importação.`,
    );
  }

  return {
    ok: true,
    items: rawItems as readonly RawBatchQuestionInput[],
    totalRows: rawItems.length,
  };
}

function detectCsvDelimiter(firstLine: string): ',' | ';' {
  let inQuotes = false;
  let commaCount = 0;
  let semicolonCount = 0;

  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes) {
      if (ch === ',') {
        commaCount += 1;
      } else if (ch === ';') {
        semicolonCount += 1;
      }
    }
  }

  return semicolonCount > commaCount ? ';' : ',';
}

function parseRfc4180Csv(
  text: string,
  delimiter: ',' | ';',
): { readonly ok: true; readonly rows: readonly (readonly string[])[] } | { readonly ok: false; readonly message: string } {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
      fieldStart = true;
      continue;
    }

    if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStart = true;
      continue;
    }

    currentField += ch;
    fieldStart = false;
  }

  if (inQuotes) {
    return { ok: false, message: 'O arquivo CSV possui aspas não fechadas.' };
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((row) => row.some((cell) => cell.trim().length > 0));
  return { ok: true, rows: nonEmptyRows };
}

type CanonicalCsvField =
  | 'statement'
  | 'board'
  | 'agency'
  | 'role'
  | 'year'
  | 'subject'
  | 'topic'
  | 'subjectId'
  | 'topicId'
  | 'questionNumber'
  | 'alternatives'
  | 'officialAnswer'
  | 'answerStatus'
  | 'level'
  | 'format'
  | 'title'
  | 'origin'
  | 'alt_A'
  | 'alt_B'
  | 'alt_C'
  | 'alt_D'
  | 'alt_E';

const CSV_HEADER_ALIASES: Readonly<Record<string, CanonicalCsvField>> = {
  statement: 'statement',
  enunciado: 'statement',
  pergunta: 'statement',
  board: 'board',
  banca: 'board',
  agency: 'agency',
  orgao: 'agency',
  role: 'role',
  cargo: 'role',
  year: 'year',
  ano: 'year',
  subject: 'subject',
  materia: 'subject',
  disciplina: 'subject',
  topic: 'topic',
  topico: 'topic',
  assunto: 'topic',
  subjectid: 'subjectId',
  'subject-id': 'subjectId',
  topicid: 'topicId',
  'topic-id': 'topicId',
  questionnumber: 'questionNumber',
  'question-number': 'questionNumber',
  numero: 'questionNumber',
  num: 'questionNumber',
  questao: 'questionNumber',
  alternatives: 'alternatives',
  alternativas: 'alternatives',
  officialanswer: 'officialAnswer',
  'official-answer': 'officialAnswer',
  gabarito: 'officialAnswer',
  resposta: 'officialAnswer',
  answer: 'officialAnswer',
  answerstatus: 'answerStatus',
  'answer-status': 'answerStatus',
  status: 'answerStatus',
  situacao: 'answerStatus',
  level: 'level',
  nivel: 'level',
  format: 'format',
  formato: 'format',
  title: 'title',
  titulo: 'title',
  prova: 'title',
  pacote: 'title',
  origin: 'origin',
  origem: 'origin',
  a: 'alt_A',
  'alt-a': 'alt_A',
  'alternativa-a': 'alt_A',
  b: 'alt_B',
  'alt-b': 'alt_B',
  'alternativa-b': 'alt_B',
  c: 'alt_C',
  'alt-c': 'alt_C',
  'alternativa-c': 'alt_C',
  d: 'alt_D',
  'alt-d': 'alt_D',
  'alternativa-d': 'alt_D',
  e: 'alt_E',
  'alt-e': 'alt_E',
  'alternativa-e': 'alt_E',
};

function mapCsvAnswerStatus(raw: string): QuestionAnswerStatus | string {
  const token = normalizeTaxonomyToken(raw);
  if (!token || token === 'valid' || token === 'valida' || token === 'valido') {
    return 'valid';
  }
  if (token === 'annulled' || token === 'anulada' || token === 'anulado') {
    return 'annulled';
  }
  if (token === 'changed' || token === 'alterada' || token === 'alterado') {
    return 'changed';
  }
  return raw.trim();
}

function parseAlternativesCell(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (containsForbiddenPrototypeKey(parsed)) {
        return '__PROTO_REJECTED__';
      }
      return parsed;
    } catch {
      return '__INVALID_ALTERNATIVES__';
    }
  }
  const parts = trimmed
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean);
  const parsed: RawBatchAlternativeInput[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? '';
    const match = /^([A-E]|C_TF|E_TF)\s*[).:-]\s*(.+)$/i.exec(part);
    if (match?.[1] && match[2]) {
      const letter = match[1].toUpperCase();
      if (ALTERNATIVE_LETTER_SET.has(letter)) {
        parsed.push({ letter: letter as QuestionAlternativeLetter, text: match[2].trim() });
        continue;
      }
    }
    const fallbackLetter = ['A', 'B', 'C', 'D', 'E'][i];
    if (fallbackLetter) {
      parsed.push({ letter: fallbackLetter, text: part });
    }
  }
  return parsed;
}

export function parseQuestionBatchCsv(rawText: string): ParseQuestionBatchResult {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return makeEnvelopeError('INVALID_SCHEMA', 'payload', 'O arquivo CSV está vazio.');
  }

  if (utf8ByteLength(rawText) > BATCH_MAX_BYTES) {
    return makeEnvelopeError(
      'LIMIT_EXCEEDED',
      'payload',
      'O arquivo excede o limite máximo de 5 MB por lote.',
    );
  }

  const normalizedText = stripControlChars(rawText.replace(/^\uFEFF/, ''));
  const firstNewline = normalizedText.indexOf('\n');
  const firstLine = firstNewline >= 0 ? normalizedText.slice(0, firstNewline) : normalizedText;
  const delimiter = detectCsvDelimiter(firstLine);

  const parsedCsv = parseRfc4180Csv(normalizedText, delimiter);
  if (!parsedCsv.ok) {
    return makeEnvelopeError('INVALID_SCHEMA', 'payload', parsedCsv.message);
  }

  const [headerRow, ...dataRows] = parsedCsv.rows;
  if (!headerRow || headerRow.length === 0) {
    return makeEnvelopeError('INVALID_SCHEMA', 'header', 'O arquivo CSV não contém cabeçalho.');
  }

  const mappedHeaders: (CanonicalCsvField | null)[] = [];
  for (const rawHeader of headerRow) {
    const cleanRaw = rawHeader.trim().toLowerCase();
    if (FORBIDDEN_PROTO_KEYS.has(cleanRaw)) {
      return makeEnvelopeError(
        'INVALID_SCHEMA',
        'header',
        'O cabeçalho do CSV contém coluna não permitida por segurança.',
      );
    }
    const token = normalizeTaxonomyToken(rawHeader);
    mappedHeaders.push(CSV_HEADER_ALIASES[token] ?? null);
  }

  if (dataRows.length > BATCH_MAX_ITEMS) {
    return makeEnvelopeError(
      'LIMIT_EXCEEDED',
      'rows',
      `O lote excede o limite máximo de ${BATCH_MAX_ITEMS} questões por importação.`,
    );
  }

  const items: RawBatchQuestionInput[] = dataRows.map((cells) => {
    const draft: Record<string, unknown> = {};
    const altMap: Partial<Record<QuestionAlternativeLetter, string>> = {};

    for (let col = 0; col < mappedHeaders.length; col += 1) {
      const field = mappedHeaders[col];
      if (!field) {
        continue;
      }
      const value = (cells[col] ?? '').trim();
      if (field === 'alt_A' || field === 'alt_B' || field === 'alt_C' || field === 'alt_D' || field === 'alt_E') {
        if (value.length > 0) {
          const letter = field.slice(4) as QuestionAlternativeLetter;
          altMap[letter] = value;
        }
        continue;
      }
      if (value.length === 0) {
        continue;
      }
      if (field === 'year' || field === 'questionNumber') {
        const numeric = Number(value);
        draft[field] = Number.isFinite(numeric) ? numeric : value;
      } else if (field === 'answerStatus') {
        draft[field] = mapCsvAnswerStatus(value);
      } else if (field === 'alternatives') {
        draft[field] = parseAlternativesCell(value);
      } else {
        draft[field] = value;
      }
    }

    const individualAlts: RawBatchAlternativeInput[] = [];
    for (const letter of ['A', 'B', 'C', 'D', 'E'] as const) {
      const altText = altMap[letter];
      if (altText) {
        individualAlts.push({ letter, text: altText });
      }
    }
    if (individualAlts.length > 0 && draft.alternatives === undefined) {
      draft.alternatives = individualAlts;
    }

    return draft as RawBatchQuestionInput;
  });

  return {
    ok: true,
    items,
    totalRows: items.length,
  };
}

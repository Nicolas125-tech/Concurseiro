import { sanitizeCsvCell } from '../backup/csv-export';
import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import type { Subject, Topic } from '../syllabus/syllabus.types';
import {
  STUDY_PLAN_MAX_IMPORT_BYTES,
  STUDY_PLAN_MAX_IMPORT_ROWS,
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MAX_NOTES_LENGTH,
  STUDY_PLAN_MAX_TITLE_LENGTH,
  STUDY_PLAN_MIN_MINUTES,
  hasCsvFormulaPrefix,
  isValidCivilDate,
  neutralizeFormulaDisplay,
  normalizePlanKey,
  sanitizeBlockTitle,
  type ImportPlanRow,
  type PlanImportParseResult,
  type StudyBlock,
  type StudyBlockWeight,
} from './study-plan.types';

export interface ParsePlanImportOptions {
  readonly maxBytes?: number;
  readonly maxRows?: number;
}

const HEADER_TOKENS = new Set([
  'data',
  'date',
  'planneddate',
  'materia',
  'disciplina',
  'subject',
  'topico',
  'assunto',
  'topic',
  'minutos',
  'duracao',
  'minutes',
  'tempo',
  'peso',
  'weight',
  'nota',
  'notas',
  'observacao',
  'notes',
]);

function detectDelimiter(line: string): string {
  const counts = {
    ',': 0,
    ';': 0,
    '\t': 0,
  };
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes) {
      if (ch === ',') counts[','] += 1;
      else if (ch === ';') counts[';'] += 1;
      else if (ch === '\t') counts['\t'] += 1;
    }
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) {
    return ';';
  }
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) {
    return '\t';
  }
  return ',';
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && ch === delimiter) {
      cells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells;
}

function isHeaderRow(cells: readonly string[]): boolean {
  if (cells.length < 3) {
    return false;
  }
  const first = normalizePlanKey(cells[0] ?? '').replace(/\s+/g, '');
  if (isValidCivilDate(cells[0]?.trim() ?? '')) {
    return false;
  }
  let matches = 0;
  for (const cell of cells) {
    const key = normalizePlanKey(cell).replace(/\s+/g, '');
    if (HEADER_TOKENS.has(key)) {
      matches += 1;
    }
  }
  return matches >= 2 || HEADER_TOKENS.has(first);
}

function parseWeightToken(raw: string | undefined, fallback: StudyBlockWeight): StudyBlockWeight {
  if (!raw) return fallback;
  const key = normalizePlanKey(raw);
  if (key === 'alta' || key === 'high' || key === '3') return 'high';
  if (key === 'baixa' || key === 'low' || key === '1') return 'low';
  if (key === 'media' || key === 'medium' || key === '2') return 'medium';
  return fallback;
}

function checkFormulaCell(raw: string): {
  readonly value: string;
  readonly flagged: boolean;
} {
  const cleaned = stripControlChars(raw).trim();
  if (hasCsvFormulaPrefix(cleaned)) {
    return {
      value: neutralizeFormulaDisplay(cleaned),
      flagged: true,
    };
  }
  return {
    value: cleaned,
    flagged: false,
  };
}

function utf8ByteLength(text: string): number {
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

export function parsePlanImport(
  rawText: string,
  subjects: readonly Pick<Subject, 'id' | 'name' | 'weight'>[],
  topics: readonly Pick<Topic, 'id' | 'subjectId' | 'name' | 'weight'>[],
  options: ParsePlanImportOptions = {},
): PlanImportParseResult {
  const maxBytes = options.maxBytes ?? STUDY_PLAN_MAX_IMPORT_BYTES;
  const maxRows = options.maxRows ?? STUDY_PLAN_MAX_IMPORT_ROWS;

  const byteLength = utf8ByteLength(rawText);
  if (byteLength > maxBytes) {
    return {
      ok: false,
      rows: [],
      validCount: 0,
      errorCount: 0,
      globalError: 'O conteúdo excede o limite máximo permitido de 1 MB.',
    };
  }

  const normalizedText = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalizedText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    return {
      ok: false,
      rows: [],
      validCount: 0,
      errorCount: 0,
      globalError: 'Cole ou envie ao menos uma linha válida no formato data, matéria, tópico, minutos.',
    };
  }

  const delimiter = detectDelimiter(rawLines[0] ?? ',');
  const firstCells = splitDelimitedLine(rawLines[0] ?? '', delimiter);
  const startIndex = isHeaderRow(firstCells) ? 1 : 0;
  const dataLines = rawLines.slice(startIndex);

  if (dataLines.length === 0) {
    return {
      ok: false,
      rows: [],
      validCount: 0,
      errorCount: 0,
      globalError: 'Nenhuma linha de estudo encontrada após o cabeçalho.',
    };
  }

  if (dataLines.length > maxRows) {
    return {
      ok: false,
      rows: [],
      validCount: 0,
      errorCount: 0,
      globalError: `O limite máximo é de ${maxRows} linhas por importação (encontradas ${dataLines.length}).`,
    };
  }

  const subjectByKey = new Map<string, Pick<Subject, 'id' | 'name' | 'weight'>>();
  for (const subject of subjects) {
    subjectByKey.set(normalizePlanKey(subject.name), subject);
  }

  const topicsBySubject = new Map<string, Map<string, Pick<Topic, 'id' | 'subjectId' | 'name' | 'weight'>>>();
  for (const topic of topics) {
    let map = topicsBySubject.get(topic.subjectId);
    if (!map) {
      map = new Map();
      topicsBySubject.set(topic.subjectId, map);
    }
    map.set(normalizePlanKey(topic.name), topic);
  }

  const rows: ImportPlanRow[] = [];
  let validCount = 0;
  let errorCount = 0;

  for (let i = 0; i < dataLines.length; i += 1) {
    const rawLine = dataLines[i] ?? '';
    const cells = splitDelimitedLine(rawLine, delimiter);
    const errors: string[] = [];

    if (cells.length < 3) {
      errorCount += 1;
      rows.push({
        rowNumber: i + 1,
        rawLine,
        plannedDate: stripControlChars(cells[0] ?? '').trim(),
        subjectName: stripControlChars(cells[1] ?? '').trim(),
        weight: 'medium',
        plannedMinutes: 60,
        title: '',
        matchedSubject: false,
        matchedTopic: false,
        formulaNeutralized: hasCsvFormulaPrefix(rawLine.trim()),
        errors: ['Use ao menos 3 colunas: data, matéria e minutos (ou data, matéria, tópico, minutos).'],
      });
      continue;
    }

    const rawDate = stripControlChars(cells[0] ?? '').trim();
    const subjectCell = checkFormulaCell(cells[1] ?? '');

    let topicRaw = '';
    let minutesRaw = '';
    let weightRaw: string | undefined;
    let notesRaw: string | undefined;

    if (cells.length === 3) {
      minutesRaw = (cells[2] ?? '').trim();
    } else {
      topicRaw = cells[2] ?? '';
      minutesRaw = (cells[3] ?? '').trim();
      weightRaw = cells[4];
      notesRaw = cells[5];
    }

    const topicCell = checkFormulaCell(topicRaw);
    const notesCell = notesRaw !== undefined ? checkFormulaCell(notesRaw) : { value: '', flagged: false };
    const formulaNeutralized = subjectCell.flagged || topicCell.flagged || notesCell.flagged;

    if (formulaNeutralized) {
      errors.push('Célula com prefixo de fórmula bloqueada por segurança (=, +, -, @).');
    }

    if (!isValidCivilDate(rawDate)) {
      errors.push('Data inválida. Use o formato AAAA-MM-DD.');
    }

    const subjectName = subjectCell.value.slice(0, STUDY_PLAN_MAX_TITLE_LENGTH);
    if (subjectName.length === 0) {
      errors.push('Informe o nome da matéria.');
    }

    const topicName = topicCell.value.slice(0, STUDY_PLAN_MAX_TITLE_LENGTH);
    const notes = notesCell.value.slice(0, STUDY_PLAN_MAX_NOTES_LENGTH);

    const parsedMinutes = /^\d+$/.test(minutesRaw) ? Number.parseInt(minutesRaw, 10) : Number.NaN;
    if (
      !Number.isInteger(parsedMinutes) ||
      parsedMinutes < STUDY_PLAN_MIN_MINUTES ||
      parsedMinutes > STUDY_PLAN_MAX_MINUTES
    ) {
      errors.push(`Duração inválida. Use um inteiro entre ${STUDY_PLAN_MIN_MINUTES} e ${STUDY_PLAN_MAX_MINUTES} min.`);
    }

    const normalizedSubject = normalizePlanKey(subjectCell.value);
    const matchedSubjectObj = subjectCell.flagged ? undefined : subjectByKey.get(normalizedSubject);
    const matchedTopicObj =
      matchedSubjectObj && topicName.length > 0 && !topicCell.flagged
        ? topicsBySubject.get(matchedSubjectObj.id)?.get(normalizePlanKey(topicName))
        : undefined;

    if (!matchedSubjectObj && subjectName.length > 0 && !subjectCell.flagged) {
      errors.push('Matéria não encontrada no edital. Selecione uma matéria na prévia.');
    }

    const defaultWeight: StudyBlockWeight =
      matchedTopicObj?.weight ?? matchedSubjectObj?.weight ?? 'medium';
    const weight = parseWeightToken(weightRaw, defaultWeight);

    const displayTitle = sanitizeBlockTitle(
      topicName.length > 0 ? `${subjectName}: ${topicName}` : subjectName,
    );

    if (errors.length === 0) {
      validCount += 1;
    } else {
      errorCount += 1;
    }

    rows.push({
      rowNumber: i + 1,
      rawLine,
      plannedDate: rawDate,
      subjectName,
      ...(topicName.length > 0 ? { topicName } : {}),
      ...(matchedSubjectObj ? { subjectId: matchedSubjectObj.id } : {}),
      ...(matchedTopicObj ? { topicId: matchedTopicObj.id } : {}),
      weight,
      plannedMinutes: Number.isInteger(parsedMinutes) ? parsedMinutes : 60,
      title: displayTitle,
      matchedSubject: Boolean(matchedSubjectObj),
      matchedTopic: Boolean(matchedTopicObj),
      formulaNeutralized,
      ...(notes.length > 0 ? { notes } : {}),
      errors,
    });
  }

  return {
    ok: errorCount === 0 && validCount > 0,
    rows,
    validCount,
    errorCount,
  };
}

export function exportPlanBlocksCsv(
  blocks: readonly StudyBlock[],
  subjectNames: ReadonlyMap<string, string> = new Map(),
): string {
  const headers = ['Data', 'Matéria', 'Título', 'Minutos', 'Peso', 'Status', 'Notas'];
  const lines: string[] = [headers.map((header) => sanitizeCsvCell(header)).join(',')];

  const sorted = [...blocks]
    .filter((block) => !block.deletedAt)
    .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || a.orderIndex - b.orderIndex);

  for (const block of sorted) {
    const cells = [
      block.plannedDate,
      subjectNames.get(block.subjectId) ?? block.subjectId,
      block.title,
      block.plannedMinutes,
      block.weight,
      block.status,
      block.notes ?? '',
    ];
    lines.push(cells.map((cell) => sanitizeCsvCell(cell)).join(','));
  }

  return lines.join('\r\n');
}

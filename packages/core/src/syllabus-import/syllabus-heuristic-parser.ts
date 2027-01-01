import { normalizeKey } from './normalize-key';
import { stripControlChars } from './sanitize-untrusted-text';
import {
  SYLLABUS_MAX_SUBJECTS,
  SYLLABUS_MAX_SUBJECT_NAME_LENGTH,
  SYLLABUS_MAX_TOPICS_PER_SUBJECT,
  SYLLABUS_MAX_TOPIC_NAME_LENGTH,
  type PdfTextItem,
  type SyllabusParseResult,
  type SyllabusParseSubject,
  type SyllabusParseTopic,
} from './syllabus-import.types';

const SMALL_PT_WORDS = new Set([
  'a',
  'as',
  'com',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'em',
  'na',
  'nas',
  'no',
  'nos',
  'o',
  'os',
  'ou',
  'para',
  'por',
  'sobre',
]);

const ACRONYMS = new Set([
  'AFO',
  'CC',
  'CDC',
  'CF',
  'CLT',
  'CP',
  'CPC',
  'CPP',
  'CTB',
  'ECA',
  'ICMS',
  'II',
  'III',
  'INSS',
  'IPVA',
  'IRPF',
  'ISS',
  'IV',
  'IX',
  'LDB',
  'LGPD',
  'PF',
  'PRF',
  'RLM',
  'STF',
  'STJ',
  'SUS',
  'TI',
  'TRF',
  'TSE',
  'VI',
  'VII',
  'VIII',
  'XI',
  'XII',
]);

const BOILERPLATE_PATTERNS: readonly RegExp[] = [
  /^anexo\b/i,
  /^conte[uú]do\s+program[aá]tico\b/i,
  /^conhecimentos\s+(b[aá]sicos|gerais|espec[ií]ficos|complementares)\b/i,
  /^prova\s+(objetiva|discursiva)\b/i,
  /^p[aá]gina\s+\d+/i,
  /^\d+\s*$/,
];

const SUBJECT_PREFIX_REGEX = /^(mat[eé]ria|disciplina)\s*:\s*(.+)$/i;
const LEADING_INDEX_REGEX = /^(?:[IVXLC]+\s*[-–.]\s*|\d+(?:\.\d+)*\s*[-–.)]?\s*|[-–•●*]\s*)/;

function formatSubjectDisplayName(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim().replace(/[:;.\-–]+$/, '').trim();
  const truncated = cleaned.slice(0, SYLLABUS_MAX_SUBJECT_NAME_LENGTH).trim();
  if (!truncated) {
    return '';
  }

  const letters = truncated.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const isMostlyUpper =
    letters.length >= 3 && letters === letters.toLocaleUpperCase('pt-BR');
  if (!isMostlyUpper) {
    return truncated;
  }

  return truncated
    .split(' ')
    .map((word, index) => {
      const bare = word.replace(/[^A-Za-zÀ-ÿ]/g, '');
      const upperBare = bare.toLocaleUpperCase('pt-BR');
      if (ACRONYMS.has(upperBare)) {
        return word.toLocaleUpperCase('pt-BR');
      }
      const lower = word.toLocaleLowerCase('pt-BR');
      if (index > 0 && SMALL_PT_WORDS.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
    })
    .join(' ');
}

function cleanTopicLabel(raw: string): string {
  return raw
    .replace(LEADING_INDEX_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[;.\s]+$/, '')
    .trim()
    .slice(0, SYLLABUS_MAX_TOPIC_NAME_LENGTH)
    .trim();
}

function isBoilerplateLine(line: string): boolean {
  return BOILERPLATE_PATTERNS.some((pattern) => pattern.test(line));
}

function isLikelySubjectHeading(line: string): boolean {
  if (SUBJECT_PREFIX_REGEX.test(line)) {
    return true;
  }
  const withoutIndex = line.replace(LEADING_INDEX_REGEX, '').replace(/:$/, '').trim();
  if (withoutIndex.length < 3 || withoutIndex.length > SYLLABUS_MAX_SUBJECT_NAME_LENGTH) {
    return false;
  }
  if (/[;]$/.test(line) || /\.$/.test(line)) {
    return false;
  }
  const letters = withoutIndex.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letters.length < 3) {
    return false;
  }
  const isAllUpper = letters === letters.toLocaleUpperCase('pt-BR');
  if (isAllUpper && withoutIndex.split(/\s+/).length <= 10) {
    return true;
  }
  return line.endsWith(':') && withoutIndex.split(/\s+/).length <= 8;
}

function reconstructLinesFromItems(items: readonly PdfTextItem[]): string[] {
  const byPage = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    const clean = stripControlChars(item.str).trim();
    if (!clean) {
      continue;
    }
    const list = byPage.get(item.pageNumber) ?? [];
    list.push({ ...item, str: clean });
    byPage.set(item.pageNumber, list);
  }

  const lines: string[] = [];
  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);

  for (const pageNumber of sortedPages) {
    const pageItems = byPage.get(pageNumber) ?? [];
    pageItems.sort((a, b) => {
      const yDiff = b.y - a.y;
      if (Math.abs(yDiff) > 3) {
        return yDiff;
      }
      return a.x - b.x;
    });

    const groupedRows: { y: number; items: PdfTextItem[] }[] = [];
    for (const item of pageItems) {
      const last = groupedRows[groupedRows.length - 1];
      if (last && Math.abs(last.y - item.y) <= 3) {
        last.items.push(item);
      } else {
        groupedRows.push({ y: item.y, items: [item] });
      }
    }

    for (const row of groupedRows) {
      row.items.sort((a, b) => a.x - b.x);
      const joined = row.items.map((part) => part.str).join(' ').replace(/\s+/g, ' ').trim();
      if (joined) {
        lines.push(joined);
      }
    }
  }

  return lines;
}

function splitTopicsSegment(segment: string): string[] {
  const normalized = segment.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  const parts = normalized.includes(';') || /[•●]/.test(normalized)
    ? normalized.split(/[;•●]+/)
    : normalized.split(/\s+(?=\d+(?:\.\d+)*\s+[A-ZÀ-Ý])/);

  return parts.map(cleanTopicLabel).filter((topic) => topic.length >= 2);
}

export function parseSyllabusHeuristically(
  input: string | readonly PdfTextItem[],
): SyllabusParseResult {
  const rawLines =
    typeof input === 'string'
      ? stripControlChars(input)
          .split('\n')
          .map((line) => line.replace(/\s+/g, ' ').trim())
          .filter((line) => line.length > 0)
      : reconstructLinesFromItems(input);

  const subjectMap = new Map<
    string,
    { name: string; topics: SyllabusParseTopic[]; seenTopicKeys: Set<string> }
  >();
  let currentKey: string | null = null;

  const ensureSubject = (rawName: string): string | null => {
    const formatted = formatSubjectDisplayName(rawName);
    const key = normalizeKey(formatted);
    if (!key) {
      return null;
    }
    if (!subjectMap.has(key)) {
      if (subjectMap.size >= SYLLABUS_MAX_SUBJECTS) {
        return null;
      }
      subjectMap.set(key, { name: formatted, topics: [], seenTopicKeys: new Set() });
    }
    currentKey = key;
    return key;
  };

  const addTopicsToCurrent = (candidates: readonly string[]) => {
    if (!currentKey) {
      ensureSubject('Conteúdo Geral');
    }
    if (!currentKey) {
      return;
    }
    const bucket = subjectMap.get(currentKey);
    if (!bucket) {
      return;
    }
    for (const candidate of candidates) {
      if (bucket.topics.length >= SYLLABUS_MAX_TOPICS_PER_SUBJECT) {
        break;
      }
      const topicKey = normalizeKey(candidate);
      if (!topicKey || bucket.seenTopicKeys.has(topicKey)) {
        continue;
      }
      bucket.seenTopicKeys.add(topicKey);
      bucket.topics.push({ name: candidate, weight: 'medium' });
    }
  };

  for (const line of rawLines) {
    if (isBoilerplateLine(line)) {
      continue;
    }

    const prefixMatch = SUBJECT_PREFIX_REGEX.exec(line);
    if (prefixMatch && prefixMatch[2]) {
      ensureSubject(prefixMatch[2]);
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx > 2 && colonIdx <= SYLLABUS_MAX_SUBJECT_NAME_LENGTH) {
      const left = line.slice(0, colonIdx).trim();
      const right = line.slice(colonIdx + 1).trim();
      if (right.length > 0 && isLikelySubjectHeading(`${left}:`)) {
        const key = ensureSubject(left.replace(LEADING_INDEX_REGEX, ''));
        if (key) {
          addTopicsToCurrent(splitTopicsSegment(right));
        }
        continue;
      }
    }

    if (isLikelySubjectHeading(line)) {
      ensureSubject(line.replace(LEADING_INDEX_REGEX, '').replace(/:$/, ''));
      continue;
    }

    addTopicsToCurrent(splitTopicsSegment(line));
  }

  const subjects: SyllabusParseSubject[] = [];
  for (const bucket of subjectMap.values()) {
    if (bucket.topics.length > 0) {
      subjects.push({ name: bucket.name, topics: bucket.topics });
    }
  }

  const warnings: string[] = [];
  if (subjects.length === 0) {
    warnings.push(
      'Não foi possível identificar matérias e tópicos automaticamente. Cole o conteúdo programático ou adicione os itens manualmente na revisão.',
    );
  }

  return {
    subjects,
    source: 'pdf_heuristic',
    warnings,
  };
}

import type { ClockPort, EntityId, EntityRecord, IsoTimestamp } from '../ports';
import type { TopicWeight } from '../syllabus/syllabus.types';

export const STUDY_PLAN_MIN_MINUTES = 15;
export const STUDY_PLAN_MAX_MINUTES = 240;
export const STUDY_PLAN_DEFAULT_DAILY_MINUTES = 120;
export const STUDY_PLAN_DEFAULT_STUDY_DAYS: readonly number[] = [1, 2, 3, 4, 5];
export const STUDY_PLAN_MAX_IMPORT_BYTES = 1024 * 1024;
export const STUDY_PLAN_MAX_IMPORT_ROWS = 200;
export const STUDY_PLAN_MAX_TITLE_LENGTH = 120;
export const STUDY_PLAN_MAX_NOTES_LENGTH = 500;

export const STUDY_BLOCK_STATUSES = ['pending', 'completed', 'postponed'] as const;
export type StudyBlockStatus = (typeof STUDY_BLOCK_STATUSES)[number];

export const STUDY_BLOCK_SOURCES = [
  'generated_auto',
  'generated_ai',
  'imported',
  'manual',
] as const;
export type StudyBlockSource = (typeof STUDY_BLOCK_SOURCES)[number];

export const STUDY_BLOCK_WEIGHTS = ['high', 'medium', 'low'] as const;
export type StudyBlockWeight = TopicWeight;

export const STUDY_DAY_SHORT_LABELS: Readonly<Record<number, string>> = {
  0: 'Dom',
  1: 'Seg',
  2: 'Ter',
  3: 'Qua',
  4: 'Qui',
  5: 'Sex',
  6: 'Sáb',
};

export const STUDY_DAY_LONG_LABELS: Readonly<Record<number, string>> = {
  0: 'Domingo',
  1: 'Segunda-feira',
  2: 'Terça-feira',
  3: 'Quarta-feira',
  4: 'Quinta-feira',
  5: 'Sexta-feira',
  6: 'Sábado',
};

export const STUDY_BLOCK_WEIGHT_LABELS: Readonly<Record<StudyBlockWeight, string>> = {
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
};

export const STUDY_BLOCK_STATUS_LABELS: Readonly<Record<StudyBlockStatus, string>> = {
  pending: 'Pendente',
  completed: 'Concluído',
  postponed: 'Adiado',
};

export interface StudyBlock extends EntityRecord {
  readonly examProfileId: EntityId;
  readonly subjectId: EntityId;
  readonly topicId?: EntityId;
  readonly title: string;
  readonly plannedDate: string;
  readonly plannedMinutes: number;
  readonly weight: StudyBlockWeight;
  readonly status: StudyBlockStatus;
  readonly source: StudyBlockSource;
  readonly orderIndex: number;
  readonly notes?: string;
  readonly completedAt?: IsoTimestamp;
  readonly postponedFromDate?: string;
}

export interface WeeklyPlanSummary {
  readonly weekStartDate: string;
  readonly totalPlannedMinutes: number;
  readonly completedMinutes: number;
  readonly pendingBlocks: number;
  readonly completedBlocks: number;
  readonly postponedBlocks: number;
  readonly completionPercent: number;
}

export interface ImportPlanRow {
  readonly rowNumber: number;
  readonly rawLine: string;
  readonly plannedDate: string;
  readonly subjectName: string;
  readonly topicName?: string;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly weight: StudyBlockWeight;
  readonly plannedMinutes: number;
  readonly title: string;
  readonly matchedSubject: boolean;
  readonly matchedTopic: boolean;
  readonly formulaNeutralized: boolean;
  readonly notes?: string;
  readonly errors: readonly string[];
}

export interface PlanImportParseResult {
  readonly ok: boolean;
  readonly rows: readonly ImportPlanRow[];
  readonly validCount: number;
  readonly errorCount: number;
  readonly globalError?: string;
}

const CIVIL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const WEEKDAY_PREFIX_REGEX =
  /^\s*(?:segunda|ter[cç]a|quarta|quinta|sexta)(?:-feira)?\s*[:\-–—]?\s+|^\s*(?:s[aá]bado|domingo)\s*[:\-–—]?\s+/gi;
const WEEKDAY_TOKEN_REGEX =
  /\b(?:segunda|ter[cç]a|quarta|quinta|sexta)-feira\b|\b(?:s[aá]bado|domingo)\b/gi;
const STANDALONE_WEEKDAY_DETECT_REGEX =
  /\b(?:segunda|ter[cç]a|quarta|quinta|sexta)-feira\b|\b(?:s[aá]bado|domingo)\b|^\s*(?:segunda|ter[cç]a|quarta|quinta|sexta)(?:\s*[:\-–—]|$)/i;

export function isValidCivilDate(value: string): boolean {
  const match = CIVIL_DATE_REGEX.exec(value.trim());
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function parseCivilDateUtc(dateIso: string): Date {
  const match = CIVIL_DATE_REGEX.exec(dateIso.trim());
  if (!match || !isValidCivilDate(dateIso)) {
    throw new Error(`Data civil inválida: "${dateIso}".`);
  }
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function formatCivilDateUtc(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToCivilDate(dateIso: string, deltaDays: number): string {
  const base = parseCivilDateUtc(dateIso);
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return formatCivilDateUtc(base);
}

export function getCivilDayOfWeek(dateIso: string): number {
  return parseCivilDateUtc(dateIso).getUTCDay();
}

export function getWeekStartDate(dateIso: string): string {
  const dayOfWeek = getCivilDayOfWeek(dateIso);
  const deltaToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDaysToCivilDate(dateIso, deltaToMonday);
}

export function getTodayCivilDate(clock: ClockPort): string {
  return clock.nowIso().slice(0, 10);
}

export function formatShortCivilDatePtBr(dateIso: string): string {
  if (!isValidCivilDate(dateIso)) {
    return dateIso;
  }
  const [, month, day] = dateIso.split('-');
  return `${day}/${month}`;
}

export function containsWeekdayLabel(text: string): boolean {
  return STANDALONE_WEEKDAY_DETECT_REGEX.test(text);
}

export function stripWeekdayLabels(text: string): string {
  const cleaned = text
    .replace(WEEKDAY_TOKEN_REGEX, '')
    .replace(WEEKDAY_PREFIX_REGEX, '')
    .replace(/^[\s:\-–—·]+/, '')
    .replace(/[\s:\-–—·]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/:\s*[:\-–—]\s*/g, ': ')
    .trim();
  return cleaned;
}

export function sanitizeBlockTitle(raw: string): string {
  const withoutWeekdays = stripWeekdayLabels(raw);
  const candidate = withoutWeekdays.length > 0 ? withoutWeekdays : raw.trim();
  return candidate.slice(0, STUDY_PLAN_MAX_TITLE_LENGTH).trim();
}

export function hasCsvFormulaPrefix(value: string): boolean {
  return FORMULA_PREFIX_REGEX.test(value);
}

export function neutralizeFormulaDisplay(value: string): string {
  return hasCsvFormulaPrefix(value) ? `'${value}` : value;
}

export function normalizePlanKey(value: string): string {
  return value
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

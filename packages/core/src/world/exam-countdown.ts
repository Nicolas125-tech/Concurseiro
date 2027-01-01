import type { ExamProfileStatus } from '../settings/local-settings.types';

export type ExamCountdownKind =
  | 'upcoming'
  | 'final_sprint'
  | 'today'
  | 'past'
  | 'undated'
  | 'archived';

export interface ExamCountdownResult {
  readonly kind: ExamCountdownKind;
  readonly daysRemaining: number | null;
  readonly label: string;
}

export interface ExamCountdownSortable {
  readonly id: string;
  readonly name: string;
  readonly examDate?: string | null;
  readonly status: ExamProfileStatus;
}

export interface RankedExam<T extends ExamCountdownSortable> {
  readonly exam: T;
  readonly countdown: ExamCountdownResult;
}

interface CivilDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly utcMs: number;
}

const MS_PER_DAY = 86_400_000;
const CIVIL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const FINAL_SPRINT_MAX_DAYS = 15;

function parseCivilDate(value: string | null | undefined): CivilDateParts | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  const match = CIVIL_DATE_REGEX.exec(trimmed);
  if (!match || !match[1] || !match[2] || !match[3]) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day, utcMs };
}

export function classifyExamCountdown(
  examDate: string | null | undefined,
  todayIso: string,
  status: ExamProfileStatus,
): ExamCountdownResult {
  if (status === 'archived') {
    return { kind: 'archived', daysRemaining: null, label: 'Arquivada' };
  }

  const target = parseCivilDate(examDate);
  const today = parseCivilDate(todayIso.trim().slice(0, 10));
  if (!target || !today) {
    return { kind: 'undated', daysRemaining: null, label: 'Sem data' };
  }

  const daysRemaining = Math.round((target.utcMs - today.utcMs) / MS_PER_DAY);

  if (daysRemaining === 0) {
    return { kind: 'today', daysRemaining: 0, label: 'Hoje' };
  }
  if (daysRemaining < 0) {
    return { kind: 'past', daysRemaining, label: 'Encerrada' };
  }
  if (daysRemaining <= FINAL_SPRINT_MAX_DAYS) {
    return {
      kind: 'final_sprint',
      daysRemaining,
      label: daysRemaining === 1 ? '1 dia' : `${daysRemaining} dias`,
    };
  }
  return {
    kind: 'upcoming',
    daysRemaining,
    label: `${daysRemaining} dias`,
  };
}

export function formatExamDatePtBr(examDate: string | null | undefined): string {
  const parts = parseCivilDate(examDate);
  if (!parts) {
    return 'Data a definir';
  }
  const day = String(parts.day).padStart(2, '0');
  const month = String(parts.month).padStart(2, '0');
  return `${day}/${month}/${parts.year}`;
}

export function getExamStatusLabel(kind: ExamCountdownKind): string {
  switch (kind) {
    case 'upcoming':
      return 'Ativa';
    case 'final_sprint':
    case 'today':
      return 'Reta final';
    case 'past':
      return 'Realizada';
    case 'undated':
      return 'Sem data';
    case 'archived':
      return 'Arquivada';
  }
}

function getSortRank(kind: ExamCountdownKind): number {
  switch (kind) {
    case 'final_sprint':
    case 'upcoming':
      return 0;
    case 'today':
      return 1;
    case 'undated':
      return 2;
    case 'past':
      return 3;
    case 'archived':
      return 4;
  }
}

export function classifyAndSortExams<T extends ExamCountdownSortable>(
  exams: readonly T[],
  todayIso: string,
): RankedExam<T>[] {
  const ranked = exams.map((exam) => ({
    exam,
    countdown: classifyExamCountdown(exam.examDate, todayIso, exam.status),
  }));

  return ranked.sort((a, b) => {
    const rankDiff = getSortRank(a.countdown.kind) - getSortRank(b.countdown.kind);
    if (rankDiff !== 0) {
      return rankDiff;
    }

    const aDays = a.countdown.daysRemaining;
    const bDays = b.countdown.daysRemaining;
    if (aDays !== null && bDays !== null) {
      if (a.countdown.kind === 'past' && b.countdown.kind === 'past') {
        const recentFirst = bDays - aDays;
        if (recentFirst !== 0) {
          return recentFirst;
        }
      } else {
        const closestFirst = aDays - bDays;
        if (closestFirst !== 0) {
          return closestFirst;
        }
      }
    }

    const nameDiff = a.exam.name.localeCompare(b.exam.name, 'pt-BR');
    if (nameDiff !== 0) {
      return nameDiff;
    }

    return a.exam.id.localeCompare(b.exam.id);
  });
}

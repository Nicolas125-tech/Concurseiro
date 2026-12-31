import type { EntityId, IsoTimestamp } from '../ports/storage.port';
import { findStarterTemplateById } from './starter-catalog.data';

export const ONBOARDING_STATUS_SETTING_KEY = 'onboarding_status';
export const STUDY_ROUTINE_SETTING_KEY = 'study_routine';
export const MIN_DAILY_MINUTES = 30;
export const MAX_DAILY_MINUTES = 720;
export const DAILY_MINUTE_PRESETS = [60, 120, 240] as const;
export const MAX_CUSTOM_EXAM_NAME_LENGTH = 100;
export const MAX_BOARD_NAME_LENGTH = 80;
export const MIN_CUTOFF_SCORE = 0;
export const MAX_CUTOFF_SCORE = 100;
export const ALL_STUDY_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const WEEKDAY_STUDY_DAYS = [1, 2, 3, 4, 5] as const;

export interface OnboardingDraft {
  readonly mode: 'template' | 'custom';
  readonly templateId?: string | undefined;
  readonly customName?: string | undefined;
  readonly board?: string | undefined;
  readonly examDate?: string | undefined;
  readonly includePublicSample: boolean;
  readonly dailyMinutes: number;
  readonly studyDays: readonly number[];
  readonly cutoffScore?: number | undefined;
}

export interface OnboardingStatusSetting {
  readonly completed: boolean;
  readonly skipped: boolean;
  readonly completedAt?: IsoTimestamp | undefined;
  readonly activeExamProfileId?: EntityId | undefined;
  readonly includePublicSample?: boolean | undefined;
  readonly publicPackId?: string | null | undefined;
  readonly preferredMode?: 'local' | 'ai' | undefined;
  readonly templateExamIds?: Readonly<Record<string, EntityId>> | undefined;
}

export interface StudyRoutineSetting {
  readonly dailyMinutes: number;
  readonly studyDays: readonly number[];
  readonly cutoffScore?: number | undefined;
  readonly updatedAt: IsoTimestamp;
}

export type OnboardingFieldKey =
  | 'templateId'
  | 'customName'
  | 'board'
  | 'examDate'
  | 'dailyMinutes'
  | 'studyDays'
  | 'cutoffScore';

export interface OnboardingValidationError {
  readonly field: OnboardingFieldKey;
  readonly message: string;
}

export type OnboardingValidationResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly errors: readonly OnboardingValidationError[] };

export interface NormalizedExamStep {
  readonly mode: 'template' | 'custom';
  readonly templateId?: string | undefined;
  readonly customName?: string | undefined;
  readonly board?: string | undefined;
  readonly examDate?: string | undefined;
}

export interface NormalizedRoutineStep {
  readonly dailyMinutes: number;
  readonly studyDays: readonly number[];
  readonly cutoffScore?: number | undefined;
}

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoCalendarDate(value: string): boolean {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function createDefaultOnboardingDraft(): OnboardingDraft {
  return {
    mode: 'template',
    templateId: 'starter-tribunais',
    customName: '',
    board: '',
    examDate: '',
    includePublicSample: true,
    dailyMinutes: 120,
    studyDays: [...WEEKDAY_STUDY_DAYS],
    cutoffScore: undefined,
  };
}

export function validateExamStep(
  draft: Pick<OnboardingDraft, 'mode' | 'templateId' | 'customName' | 'board' | 'examDate'>,
): OnboardingValidationResult<NormalizedExamStep> {
  const errors: OnboardingValidationError[] = [];

  if (draft.mode === 'template') {
    const templateId = draft.templateId?.trim() ?? '';
    if (!templateId || !findStarterTemplateById(templateId)) {
      errors.push({
        field: 'templateId',
        message: 'Selecione um dos 5 editais-modelo disponíveis ou crie seu próprio concurso.',
      });
    }
    if (errors.length > 0) {
      return { ok: false, errors };
    }
    return {
      ok: true,
      data: {
        mode: 'template',
        templateId,
      },
    };
  }

  const trimmedName = draft.customName?.trim() ?? '';
  if (trimmedName.length === 0) {
    errors.push({
      field: 'customName',
      message: 'Informe o nome do concurso para continuar.',
    });
  } else if (trimmedName.length > MAX_CUSTOM_EXAM_NAME_LENGTH) {
    errors.push({
      field: 'customName',
      message: `O nome do concurso deve ter no máximo ${MAX_CUSTOM_EXAM_NAME_LENGTH} caracteres.`,
    });
  }

  const trimmedBoard = draft.board?.trim() ?? '';
  if (trimmedBoard.length > MAX_BOARD_NAME_LENGTH) {
    errors.push({
      field: 'board',
      message: `A banca deve ter no máximo ${MAX_BOARD_NAME_LENGTH} caracteres.`,
    });
  }

  const trimmedDate = draft.examDate?.trim() ?? '';
  if (trimmedDate.length > 0 && !isValidIsoCalendarDate(trimmedDate)) {
    errors.push({
      field: 'examDate',
      message: 'Informe uma data válida no formato AAAA-MM-DD.',
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      mode: 'custom',
      customName: trimmedName,
      ...(trimmedBoard.length > 0 ? { board: trimmedBoard } : {}),
      ...(trimmedDate.length > 0 ? { examDate: trimmedDate } : {}),
    },
  };
}

export function validateRoutineStep(
  draft: Pick<OnboardingDraft, 'dailyMinutes' | 'studyDays' | 'cutoffScore'>,
): OnboardingValidationResult<NormalizedRoutineStep> {
  const errors: OnboardingValidationError[] = [];

  if (
    !Number.isFinite(draft.dailyMinutes) ||
    !Number.isInteger(draft.dailyMinutes) ||
    draft.dailyMinutes < MIN_DAILY_MINUTES ||
    draft.dailyMinutes > MAX_DAILY_MINUTES
  ) {
    errors.push({
      field: 'dailyMinutes',
      message: `A meta diária deve estar entre ${MIN_DAILY_MINUTES} e ${MAX_DAILY_MINUTES} minutos.`,
    });
  }

  const uniqueDays = Array.from(new Set(draft.studyDays)).filter(
    (day) => Number.isInteger(day) && day >= 0 && day <= 6,
  );
  uniqueDays.sort((a, b) => a - b);

  if (uniqueDays.length === 0) {
    errors.push({
      field: 'studyDays',
      message: 'Escolha pelo menos um dia da semana para estudar.',
    });
  }

  if (draft.cutoffScore !== undefined) {
    if (
      !Number.isFinite(draft.cutoffScore) ||
      draft.cutoffScore < MIN_CUTOFF_SCORE ||
      draft.cutoffScore > MAX_CUTOFF_SCORE
    ) {
      errors.push({
        field: 'cutoffScore',
        message: `A nota de corte deve estar entre ${MIN_CUTOFF_SCORE} e ${MAX_CUTOFF_SCORE}.`,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      dailyMinutes: draft.dailyMinutes,
      studyDays: uniqueDays,
      ...(draft.cutoffScore !== undefined ? { cutoffScore: draft.cutoffScore } : {}),
    },
  };
}

export function validateOnboardingDraft(
  draft: OnboardingDraft,
): OnboardingValidationResult<OnboardingDraft> {
  const examResult = validateExamStep(draft);
  const routineResult = validateRoutineStep(draft);
  const errors: OnboardingValidationError[] = [
    ...(examResult.ok ? [] : examResult.errors),
    ...(routineResult.ok ? [] : routineResult.errors),
  ];

  if (errors.length > 0 || !examResult.ok || !routineResult.ok) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      mode: examResult.data.mode,
      ...(examResult.data.templateId !== undefined ? { templateId: examResult.data.templateId } : {}),
      ...(examResult.data.customName !== undefined ? { customName: examResult.data.customName } : {}),
      ...(examResult.data.board !== undefined ? { board: examResult.data.board } : {}),
      ...(examResult.data.examDate !== undefined ? { examDate: examResult.data.examDate } : {}),
      includePublicSample: Boolean(draft.includePublicSample),
      dailyMinutes: routineResult.data.dailyMinutes,
      studyDays: routineResult.data.studyDays,
      ...(routineResult.data.cutoffScore !== undefined
        ? { cutoffScore: routineResult.data.cutoffScore }
        : {}),
    },
  };
}

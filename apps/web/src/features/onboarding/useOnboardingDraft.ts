import { create } from 'zustand';
import {
  createDefaultOnboardingDraft,
  type OnboardingDraft,
} from '@guara/core';

interface OnboardingDraftState {
  readonly draft: OnboardingDraft;
  readonly dailyMinutesRaw: string;
  readonly cutoffScoreRaw: string;
  setMode: (mode: 'template' | 'custom') => void;
  setTemplate: (templateId: string) => void;
  setCustomName: (customName: string) => void;
  setBoard: (board: string) => void;
  setExamDate: (examDate: string) => void;
  setIncludePublicSample: (include: boolean) => void;
  setDailyMinutes: (minutes: number) => void;
  setDailyMinutesRaw: (raw: string) => void;
  setStudyDays: (days: readonly number[]) => void;
  toggleStudyDay: (day: number) => void;
  setCutoffScore: (raw: string) => void;
  resetDraft: () => void;
}

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim().replace(',', '.');
  if (trimmed.length === 0) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : Number.NaN;
}

function parseRequiredNumber(raw: string): number {
  const trimmed = raw.trim().replace(',', '.');
  if (trimmed.length === 0) {
    return Number.NaN;
  }
  return Number(trimmed);
}

const INITIAL_DRAFT = createDefaultOnboardingDraft();

export const useOnboardingDraft = create<OnboardingDraftState>((set) => ({
  draft: INITIAL_DRAFT,
  dailyMinutesRaw: String(INITIAL_DRAFT.dailyMinutes),
  cutoffScoreRaw: '',

  setMode: (mode) =>
    set((state) => ({
      draft: { ...state.draft, mode },
    })),

  setTemplate: (templateId) =>
    set((state) => ({
      draft: { ...state.draft, mode: 'template', templateId },
    })),

  setCustomName: (customName) =>
    set((state) => ({
      draft: { ...state.draft, mode: 'custom', customName },
    })),

  setBoard: (board) =>
    set((state) => ({
      draft: { ...state.draft, board },
    })),

  setExamDate: (examDate) =>
    set((state) => ({
      draft: { ...state.draft, examDate },
    })),

  setIncludePublicSample: (includePublicSample) =>
    set((state) => ({
      draft: { ...state.draft, includePublicSample },
    })),

  setDailyMinutes: (dailyMinutes) =>
    set((state) => ({
      dailyMinutesRaw: String(dailyMinutes),
      draft: { ...state.draft, dailyMinutes },
    })),

  setDailyMinutesRaw: (raw) =>
    set((state) => ({
      dailyMinutesRaw: raw,
      draft: { ...state.draft, dailyMinutes: parseRequiredNumber(raw) },
    })),

  setStudyDays: (studyDays) =>
    set((state) => ({
      draft: {
        ...state.draft,
        studyDays: [...new Set(studyDays)].sort((a, b) => a - b),
      },
    })),

  toggleStudyDay: (day) =>
    set((state) => {
      const exists = state.draft.studyDays.includes(day);
      const next = exists
        ? state.draft.studyDays.filter((item) => item !== day)
        : [...state.draft.studyDays, day].sort((a, b) => a - b);
      return {
        draft: { ...state.draft, studyDays: next },
      };
    }),

  setCutoffScore: (raw) =>
    set((state) => ({
      cutoffScoreRaw: raw,
      draft: { ...state.draft, cutoffScore: parseOptionalNumber(raw) },
    })),

  resetDraft: () => {
    const fresh = createDefaultOnboardingDraft();
    set({
      draft: fresh,
      dailyMinutesRaw: String(fresh.dailyMinutes),
      cutoffScoreRaw: '',
    });
  },
}));

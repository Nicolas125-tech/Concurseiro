import { create } from 'zustand';

interface ZenSessionUiState {
  readonly progressRatio: number | null;
  readonly hasMaterialControl: boolean;
  readonly materialOpen: boolean;
  configureZenSession: (config: {
    readonly hasMaterialControl: boolean;
    readonly progressRatio: number | null;
  }) => void;
  setProgressRatio: (ratio: number | null) => void;
  setMaterialOpen: (open: boolean) => void;
  toggleMaterial: () => void;
  resetZenSession: () => void;
}

function clampRatio(ratio: number | null): number | null {
  if (ratio === null || !Number.isFinite(ratio)) {
    return null;
  }
  return Math.min(1, Math.max(0, ratio));
}

export const useZenSessionStore = create<ZenSessionUiState>((set) => ({
  progressRatio: null,
  hasMaterialControl: false,
  materialOpen: false,

  configureZenSession: ({ hasMaterialControl, progressRatio }) =>
    set({
      hasMaterialControl,
      progressRatio: clampRatio(progressRatio),
    }),

  setProgressRatio: (ratio) => set({ progressRatio: clampRatio(ratio) }),

  setMaterialOpen: (open) => set({ materialOpen: open }),

  toggleMaterial: () => set((state) => ({ materialOpen: !state.materialOpen })),

  resetZenSession: () =>
    set({
      progressRatio: null,
      hasMaterialControl: false,
      materialOpen: false,
    }),
}));

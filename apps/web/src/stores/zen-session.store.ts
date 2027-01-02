import { create } from 'zustand';
import type { CountdownTimerState } from '@guara/core';

interface ZenCountdownConfig {
  readonly countdown: CountdownTimerState | null;
  readonly countdownLabel: string | null;
  readonly onToggleCountdown: (() => void) | null;
  readonly onCountdownExpire: (() => void) | null;
  readonly hidePauseButton?: boolean;
  readonly pacingAlertLabel?: string | null;
  readonly exitGuardActive: boolean;
  readonly onRequestExit: (() => void) | null;
}

interface ZenSessionUiState extends ZenCountdownConfig {
  readonly progressRatio: number | null;
  readonly comboCount: number | null;
  readonly hasMaterialControl: boolean;
  readonly materialOpen: boolean;
  readonly hasMapControl: boolean;
  readonly mapLabel: string | null;
  readonly onOpenMap: (() => void) | null;
  configureZenSession: (config: {
    readonly hasMaterialControl: boolean;
    readonly progressRatio: number | null;
  }) => void;
  setCountdownConfig: (config: ZenCountdownConfig) => void;
  setMapConfig: (config: {
    readonly hasMapControl: boolean;
    readonly mapLabel: string | null;
    readonly onOpenMap: (() => void) | null;
  }) => void;
  setProgressRatio: (ratio: number | null) => void;
  setComboCount: (count: number | null) => void;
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

const EMPTY_COUNTDOWN_CONFIG: ZenCountdownConfig = {
  countdown: null,
  countdownLabel: null,
  onToggleCountdown: null,
  onCountdownExpire: null,
  hidePauseButton: false,
  pacingAlertLabel: null,
  exitGuardActive: false,
  onRequestExit: null,
};

export const useZenSessionStore = create<ZenSessionUiState>((set) => ({
  progressRatio: null,
  comboCount: null,
  hasMaterialControl: false,
  materialOpen: false,
  hasMapControl: false,
  mapLabel: null,
  onOpenMap: null,
  ...EMPTY_COUNTDOWN_CONFIG,

  configureZenSession: ({ hasMaterialControl, progressRatio }) =>
    set({
      hasMaterialControl,
      progressRatio: clampRatio(progressRatio),
    }),

  setCountdownConfig: (config) => set(config),

  setMapConfig: (config) => set(config),

  setProgressRatio: (ratio) => set({ progressRatio: clampRatio(ratio) }),

  setComboCount: (count) =>
    set({
      comboCount:
        count === null || !Number.isFinite(count) ? null : Math.max(0, Math.floor(count)),
    }),

  setMaterialOpen: (open) => set({ materialOpen: open }),

  toggleMaterial: () => set((state) => ({ materialOpen: !state.materialOpen })),

  resetZenSession: () =>
    set({
      progressRatio: null,
      comboCount: null,
      hasMaterialControl: false,
      materialOpen: false,
      hasMapControl: false,
      mapLabel: null,
      onOpenMap: null,
      ...EMPTY_COUNTDOWN_CONFIG,
    }),
}));

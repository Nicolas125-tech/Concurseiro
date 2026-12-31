import type { ResolvedTheme } from '@guara/core';
import { useAppearanceStore } from '../stores/appearance.store';

export type ThemeMode = ResolvedTheme;

export function readInitialTheme(): ThemeMode {
  return useAppearanceStore.getState().resolvedTheme;
}

export function applyThemeWithSuppression(theme: ThemeMode): void {
  useAppearanceStore.getState().updatePreferences(
    { themeMode: theme },
    { suppressTransitions: true },
  );
}

export function formatElapsedClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'guara_visual_theme';

export function readInitialTheme(): ThemeMode {
  try {
    const stored = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      return stored;
    }
  } catch {
    // Armazenamento visual opcional indisponível.
  }
  if (
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function applyThemeWithSuppression(theme: ThemeMode): void {
  const root = document.documentElement;
  root.classList.add('guara-disable-transitions');
  root.dataset.theme = theme;
  void root.offsetHeight;

  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Preferência visual não sensível falhou ao persistir.
  }

  globalThis.requestAnimationFrame(() => {
    root.classList.remove('guara-disable-transitions');
  });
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

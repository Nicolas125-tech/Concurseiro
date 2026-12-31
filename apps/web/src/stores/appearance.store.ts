import { create } from 'zustand';
import {
  APPEARANCE_SETTING_KEY,
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  applyColorOverride,
  buildThemeCssOverrides,
  mergeAppearancePreferences,
  parseAppearanceJson,
  resetAppearanceColors,
  resolveThemeMode,
  serializeAppearancePreferences,
  type AppearancePreferences,
  type ColorOverrideResult,
  type ResolvedTheme,
  type ThemeColorRole,
} from '@guara/core';
import { applyAppearance } from '@guara/design-system';
import { syncAudioPreferences } from '../lib/audio-client';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  getAppSetting,
  registerAccountResetListener,
  setAppSetting,
  storageAdapter,
} from '../lib/storage-client';

export const LEGACY_THEME_STORAGE_KEY = 'guara_visual_theme';

function detectSystemPrefersDark(): boolean {
  try {
    return (
      typeof globalThis.matchMedia === 'function' &&
      globalThis.matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

function detectSystemPrefersReducedMotion(): boolean {
  try {
    return (
      typeof globalThis.matchMedia === 'function' &&
      globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

export function readBootAppearancePreferences(): AppearancePreferences {
  try {
    const raw = globalThis.localStorage?.getItem(APPEARANCE_STORAGE_KEY);
    if (raw !== null && raw !== undefined) {
      return parseAppearanceJson(raw);
    }
    const legacyTheme = globalThis.localStorage?.getItem(LEGACY_THEME_STORAGE_KEY);
    if (legacyTheme === 'dark' || legacyTheme === 'light') {
      return mergeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, {
        themeMode: legacyTheme,
      });
    }
  } catch {
    // Cache visual opcional indisponível.
  }
  return { ...DEFAULT_APPEARANCE_PREFERENCES, customColors: {} };
}

function writeBootAppearancePreferences(
  prefs: AppearancePreferences,
  resolvedTheme: ResolvedTheme,
): void {
  try {
    globalThis.localStorage?.setItem(
      APPEARANCE_STORAGE_KEY,
      serializeAppearancePreferences(prefs),
    );
    globalThis.localStorage?.setItem(LEGACY_THEME_STORAGE_KEY, resolvedTheme);
  } catch {
    // Cache visual não sensível indisponível neste ambiente.
  }
}

function applyAppearanceToEnvironment(
  prefs: AppearancePreferences,
  resolvedTheme: ResolvedTheme,
  systemPrefersReducedMotion: boolean,
  suppressTransitions: boolean,
): void {
  applyAppearance({
    resolvedTheme,
    density: prefs.density,
    fontScale: prefs.fontScale,
    reducedMotion: prefs.reducedMotion || systemPrefersReducedMotion,
    cssOverrides: buildThemeCssOverrides(prefs, resolvedTheme),
    suppressTransitions,
  });
  syncAudioPreferences(prefs.soundEnabled, prefs.soundVolume);
}

function persistAppearanceToStorage(accountId: string, prefs: AppearancePreferences): void {
  void setAppSetting(
    storageAdapter,
    accountId,
    APPEARANCE_SETTING_KEY,
    serializeAppearancePreferences(prefs),
  ).catch(() => {
    // Preferência já aplicada em memória e no cache rápido de boot.
  });
}

interface AppearanceState {
  readonly preferences: AppearancePreferences;
  readonly resolvedTheme: ResolvedTheme;
  readonly systemPrefersDark: boolean;
  readonly systemPrefersReducedMotion: boolean;
  readonly hydratedAccountId: string;
  hydrateFromBoot: () => void;
  hydrateFromStorage: (accountId: string) => Promise<void>;
  syncSystemPreferences: () => void;
  updatePreferences: (
    patch: Partial<AppearancePreferences>,
    options?: { readonly suppressTransitions?: boolean; readonly persistStorage?: boolean },
  ) => void;
  toggleResolvedTheme: () => void;
  setColorOverride: (role: ThemeColorRole, rawValue: string) => ColorOverrideResult;
  restoreDefaults: () => void;
  resetAfterWipe: () => void;
}

const initialSystemDark = detectSystemPrefersDark();
const initialSystemReduced = detectSystemPrefersReducedMotion();

export const useAppearanceStore = create<AppearanceState>((set, get) => ({
  preferences: { ...DEFAULT_APPEARANCE_PREFERENCES, customColors: {} },
  resolvedTheme: resolveThemeMode(DEFAULT_APPEARANCE_PREFERENCES.themeMode, initialSystemDark),
  systemPrefersDark: initialSystemDark,
  systemPrefersReducedMotion: initialSystemReduced,
  hydratedAccountId: DEFAULT_LOCAL_ACCOUNT_ID,

  hydrateFromBoot: () => {
    const systemPrefersDark = detectSystemPrefersDark();
    const systemPrefersReducedMotion = detectSystemPrefersReducedMotion();
    const preferences = readBootAppearancePreferences();
    const resolvedTheme = resolveThemeMode(preferences.themeMode, systemPrefersDark);

    applyAppearanceToEnvironment(preferences, resolvedTheme, systemPrefersReducedMotion, false);
    set({
      preferences,
      resolvedTheme,
      systemPrefersDark,
      systemPrefersReducedMotion,
    });
  },

  hydrateFromStorage: async (accountId) => {
    try {
      const saved = await getAppSetting(storageAdapter, accountId, APPEARANCE_SETTING_KEY);
      if (!saved) {
        set({ hydratedAccountId: accountId });
        return;
      }
      const preferences = parseAppearanceJson(saved);
      const { systemPrefersDark, systemPrefersReducedMotion } = get();
      const resolvedTheme = resolveThemeMode(preferences.themeMode, systemPrefersDark);
      applyAppearanceToEnvironment(preferences, resolvedTheme, systemPrefersReducedMotion, false);
      writeBootAppearancePreferences(preferences, resolvedTheme);
      set({
        preferences,
        resolvedTheme,
        hydratedAccountId: accountId,
      });
    } catch {
      set({ hydratedAccountId: accountId });
    }
  },

  syncSystemPreferences: () => {
    const systemPrefersDark = detectSystemPrefersDark();
    const systemPrefersReducedMotion = detectSystemPrefersReducedMotion();
    const { preferences, resolvedTheme: previousResolved } = get();
    const nextResolved = resolveThemeMode(preferences.themeMode, systemPrefersDark);
    const themeChanged = nextResolved !== previousResolved;

    applyAppearanceToEnvironment(
      preferences,
      nextResolved,
      systemPrefersReducedMotion,
      themeChanged,
    );
    set({
      systemPrefersDark,
      systemPrefersReducedMotion,
      resolvedTheme: nextResolved,
    });
  },

  updatePreferences: (patch, options) => {
    const {
      preferences: current,
      resolvedTheme: previousResolved,
      systemPrefersDark,
      systemPrefersReducedMotion,
      hydratedAccountId,
    } = get();
    const next = mergeAppearancePreferences(current, patch);
    const nextResolved = resolveThemeMode(next.themeMode, systemPrefersDark);
    const shouldSuppress =
      options?.suppressTransitions ??
      (nextResolved !== previousResolved || next.presetId !== current.presetId);

    applyAppearanceToEnvironment(next, nextResolved, systemPrefersReducedMotion, shouldSuppress);
    writeBootAppearancePreferences(next, nextResolved);
    if (options?.persistStorage !== false) {
      persistAppearanceToStorage(hydratedAccountId, next);
    }

    set({
      preferences: next,
      resolvedTheme: nextResolved,
    });
  },

  toggleResolvedTheme: () => {
    const { resolvedTheme, updatePreferences } = get();
    updatePreferences(
      { themeMode: resolvedTheme === 'light' ? 'dark' : 'light' },
      { suppressTransitions: true },
    );
  },

  setColorOverride: (role, rawValue) => {
    const { preferences, updatePreferences } = get();
    const result = applyColorOverride(preferences.customColors, role, rawValue);
    if (!result.ok) {
      return result;
    }
    updatePreferences({ customColors: result.value }, { suppressTransitions: false });
    return result;
  },

  restoreDefaults: () => {
    const { preferences, updatePreferences } = get();
    const next = resetAppearanceColors(preferences);
    updatePreferences(
      { presetId: next.presetId, customColors: next.customColors },
      { suppressTransitions: true },
    );
  },

  resetAfterWipe: () => {
    try {
      globalThis.localStorage?.removeItem(APPEARANCE_STORAGE_KEY);
      globalThis.localStorage?.removeItem(LEGACY_THEME_STORAGE_KEY);
    } catch {
      // Cache visual opcional indisponível.
    }
    const systemPrefersDark = detectSystemPrefersDark();
    const systemPrefersReducedMotion = detectSystemPrefersReducedMotion();
    const defaults: AppearancePreferences = {
      ...DEFAULT_APPEARANCE_PREFERENCES,
      customColors: {},
    };
    const resolvedTheme = resolveThemeMode(defaults.themeMode, systemPrefersDark);
    applyAppearanceToEnvironment(defaults, resolvedTheme, systemPrefersReducedMotion, true);
    set({
      preferences: defaults,
      resolvedTheme,
      systemPrefersDark,
      systemPrefersReducedMotion,
    });
  },
}));

registerAccountResetListener((accountId) => {
  void useAppearanceStore.getState().hydrateFromStorage(accountId);
});

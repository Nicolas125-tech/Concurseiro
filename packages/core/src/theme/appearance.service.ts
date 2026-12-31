import {
  DEFAULT_APPEARANCE_PREFERENCES,
  DEFAULT_PRESET_ID,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  SOUND_VOLUME_MAX,
  SOUND_VOLUME_MIN,
  THEME_COLOR_ROLES,
  THEME_PRESETS,
  type AppearancePreferences,
  type DensityMode,
  type ResolvedTheme,
  type ThemeColorOverrides,
  type ThemeColorRole,
  type ThemeMode,
  type ThemePalette,
  type ThemePreset,
} from './appearance.schema';
import {
  evaluateWcagAA,
  mixHexColors,
  normalizeHex,
  pickReadableForeground,
  type ContrastCheckResult,
  type ContrastLevel,
} from './contrast';

const VALID_THEME_MODES: ReadonlySet<string> = new Set(['light', 'dark', 'system']);
const VALID_DENSITY_MODES: ReadonlySet<string> = new Set(['comfortable', 'compact']);

const LIGHT_INK = '#fdfcfa';
const DARK_INK = '#14110f';

export type HexValidationResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: string };

export type ColorOverrideResult =
  | { readonly ok: true; readonly value: ThemeColorOverrides }
  | { readonly ok: false; readonly error: string };

export interface ContrastPairReport {
  readonly id: 'textOnBg' | 'textOnSurface' | 'accentFgOnAccent' | 'accentOnSurface';
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly minRatio: 4.5 | 3;
  readonly passes: boolean;
  readonly check: ContrastCheckResult;
}

export interface AppearanceContrastReport {
  readonly status: ContrastLevel;
  readonly passesAll: boolean;
  readonly pairs: readonly ContrastPairReport[];
  readonly issues: readonly ContrastPairReport[];
}

export function sanitizeFontScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_APPEARANCE_PREFERENCES.fontScale;
  }
  const clamped = Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, value));
  const stepped = Math.round(clamped / FONT_SCALE_STEP) * FONT_SCALE_STEP;
  return Math.round(stepped * 100) / 100;
}

export function sanitizeSoundVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_APPEARANCE_PREFERENCES.soundVolume;
  }
  return Math.round(Math.max(SOUND_VOLUME_MIN, Math.min(SOUND_VOLUME_MAX, value)));
}

export function validateHexColor(rawValue: string): HexValidationResult {
  const normalized = normalizeHex(rawValue);
  if (!normalized) {
    return {
      ok: false,
      error: 'Use uma cor hexadecimal válida no formato #RRGGBB.',
    };
  }
  return { ok: true, value: normalized };
}

function buildOverridesWithout(
  current: ThemeColorOverrides,
  roleToRemove: ThemeColorRole,
): ThemeColorOverrides {
  const next: { accent?: string; bg?: string; surface?: string; text?: string } = {};
  for (const role of THEME_COLOR_ROLES) {
    if (role === roleToRemove) {
      continue;
    }
    const existing = current[role];
    if (existing !== undefined) {
      next[role] = existing;
    }
  }
  return next;
}

export function applyColorOverride(
  current: ThemeColorOverrides,
  role: ThemeColorRole,
  rawValue: string,
): ColorOverrideResult {
  if (rawValue.trim() === '') {
    return { ok: true, value: buildOverridesWithout(current, role) };
  }
  const checked = validateHexColor(rawValue);
  if (!checked.ok) {
    return checked;
  }
  return {
    ok: true,
    value: {
      ...current,
      [role]: checked.value,
    },
  };
}

function sanitizeColorOverrides(raw: unknown): ThemeColorOverrides {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  const source = raw as Record<string, unknown>;
  const cleaned: { accent?: string; bg?: string; surface?: string; text?: string } = {};
  for (const role of THEME_COLOR_ROLES) {
    const candidate = source[role];
    if (typeof candidate !== 'string') {
      continue;
    }
    const normalized = normalizeHex(candidate);
    if (normalized) {
      cleaned[role] = normalized;
    }
  }
  return cleaned;
}

export function getThemePresetById(presetId: string): ThemePreset {
  const found = THEME_PRESETS.find((preset) => preset.id === presetId);
  if (found) {
    return found;
  }
  const fallback = THEME_PRESETS[0];
  if (!fallback) {
    throw new Error('Nenhum preset de tema registrado.');
  }
  return fallback;
}

export function resolveThemeMode(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  return systemPrefersDark ? 'dark' : 'light';
}

export function resolveEffectivePalette(
  prefs: AppearancePreferences,
  resolvedTheme: ResolvedTheme,
): ThemePalette {
  const preset = getThemePresetById(prefs.presetId);
  const base = resolvedTheme === 'dark' ? preset.dark : preset.light;
  const customAccent = prefs.customColors.accent ? normalizeHex(prefs.customColors.accent) : null;
  const customBg = prefs.customColors.bg ? normalizeHex(prefs.customColors.bg) : null;
  const customSurface = prefs.customColors.surface ? normalizeHex(prefs.customColors.surface) : null;
  const customText = prefs.customColors.text ? normalizeHex(prefs.customColors.text) : null;

  const accent = customAccent ?? base.accent;
  const bg = customBg ?? base.bg;
  const surface = customSurface ?? base.surface;
  const text = customText ?? base.text;

  if (!customAccent) {
    return {
      ...base,
      bg,
      surface,
      text,
    };
  }

  const accentFg = pickReadableForeground(accent, LIGHT_INK, DARK_INK);
  const accentHover =
    resolvedTheme === 'dark'
      ? mixHexColors(accent, LIGHT_INK, 0.14)
      : mixHexColors(accent, DARK_INK, 0.14);
  const accentEdge =
    resolvedTheme === 'dark'
      ? mixHexColors(accent, DARK_INK, 0.25)
      : mixHexColors(accent, DARK_INK, 0.32);
  const accentSoft = mixHexColors(surface, accent, resolvedTheme === 'dark' ? 0.18 : 0.12);
  const accentSoftFg =
    resolvedTheme === 'dark'
      ? mixHexColors(accent, LIGHT_INK, 0.38)
      : mixHexColors(accent, DARK_INK, 0.24);

  return {
    accent,
    accentHover,
    accentEdge,
    accentFg,
    accentSoft,
    accentSoftFg,
    bg,
    surface,
    text,
  };
}

export function buildThemeCssOverrides(
  prefs: AppearancePreferences,
  resolvedTheme: ResolvedTheme,
): Readonly<Record<string, string>> {
  const hasCustomColors = Object.keys(prefs.customColors).length > 0;
  if (prefs.presetId === DEFAULT_PRESET_ID && !hasCustomColors) {
    return {};
  }
  const palette = resolveEffectivePalette(prefs, resolvedTheme);
  return {
    '--accent': palette.accent,
    '--accent-hover': palette.accentHover,
    '--accent-edge': palette.accentEdge,
    '--accent-fg': palette.accentFg,
    '--accent-soft': palette.accentSoft,
    '--accent-soft-fg': palette.accentSoftFg,
    '--bg': palette.bg,
    '--surface': palette.surface,
    '--text': palette.text,
    '--focus': palette.accent,
  };
}

function buildPairReport(
  id: ContrastPairReport['id'],
  label: string,
  foreground: string,
  background: string,
  minRatio: 4.5 | 3,
): ContrastPairReport {
  const check = evaluateWcagAA(foreground, background) ?? {
    ratio: 0,
    passesNormalText: false,
    passesLargeOrUi: false,
    level: 'FAIL',
  };
  return {
    id,
    label,
    foreground,
    background,
    minRatio,
    passes: check.ratio >= minRatio,
    check,
  };
}

export function evaluateAppearanceContrast(
  prefs: AppearancePreferences,
  resolvedTheme: ResolvedTheme,
): AppearanceContrastReport {
  const palette = resolveEffectivePalette(prefs, resolvedTheme);
  const pairs: readonly ContrastPairReport[] = [
    buildPairReport('textOnBg', 'Texto sobre fundo', palette.text, palette.bg, 4.5),
    buildPairReport('textOnSurface', 'Texto sobre cartão', palette.text, palette.surface, 4.5),
    buildPairReport(
      'accentFgOnAccent',
      'Texto do botão sobre destaque',
      palette.accentFg,
      palette.accent,
      4.5,
    ),
    buildPairReport(
      'accentOnSurface',
      'Destaque sobre cartão (UI)',
      palette.accent,
      palette.surface,
      3,
    ),
  ];

  const issues = pairs.filter((pair) => !pair.passes);
  const hasHardFail = issues.some((pair) => pair.check.ratio < 3);
  const status: ContrastLevel = issues.length === 0 ? 'AA' : hasHardFail ? 'FAIL' : 'AA_LARGE';

  return {
    status,
    passesAll: issues.length === 0,
    pairs,
    issues,
  };
}

export function parseAppearancePreferences(raw: unknown): AppearancePreferences {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_APPEARANCE_PREFERENCES, customColors: {} };
  }
  const source = raw as Record<string, unknown>;
  const themeMode: ThemeMode =
    typeof source.themeMode === 'string' && VALID_THEME_MODES.has(source.themeMode)
      ? (source.themeMode as ThemeMode)
      : DEFAULT_APPEARANCE_PREFERENCES.themeMode;
  const presetId =
    typeof source.presetId === 'string' && THEME_PRESETS.some((p) => p.id === source.presetId)
      ? source.presetId
      : DEFAULT_APPEARANCE_PREFERENCES.presetId;
  const density: DensityMode =
    typeof source.density === 'string' && VALID_DENSITY_MODES.has(source.density)
      ? (source.density as DensityMode)
      : DEFAULT_APPEARANCE_PREFERENCES.density;
  const fontScale = sanitizeFontScale(source.fontScale);
  const soundEnabled =
    typeof source.soundEnabled === 'boolean'
      ? source.soundEnabled
      : DEFAULT_APPEARANCE_PREFERENCES.soundEnabled;
  const soundVolume = sanitizeSoundVolume(source.soundVolume);
  const reducedMotion =
    typeof source.reducedMotion === 'boolean'
      ? source.reducedMotion
      : DEFAULT_APPEARANCE_PREFERENCES.reducedMotion;
  const customColors = sanitizeColorOverrides(source.customColors);

  return {
    themeMode,
    presetId,
    density,
    fontScale,
    soundEnabled,
    soundVolume,
    reducedMotion,
    customColors,
  };
}

export function parseAppearanceJson(rawJson: string | null | undefined): AppearancePreferences {
  if (!rawJson) {
    return { ...DEFAULT_APPEARANCE_PREFERENCES, customColors: {} };
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return parseAppearancePreferences(parsed);
  } catch {
    return { ...DEFAULT_APPEARANCE_PREFERENCES, customColors: {} };
  }
}

export function serializeAppearancePreferences(prefs: AppearancePreferences): string {
  return JSON.stringify(parseAppearancePreferences(prefs));
}

export function mergeAppearancePreferences(
  current: AppearancePreferences,
  patch: Partial<AppearancePreferences>,
): AppearancePreferences {
  return parseAppearancePreferences({
    ...current,
    ...patch,
    customColors: patch.customColors ?? current.customColors,
  });
}

export function resetAppearanceColors(current: AppearancePreferences): AppearancePreferences {
  return {
    ...current,
    presetId: DEFAULT_PRESET_ID,
    customColors: {},
  };
}

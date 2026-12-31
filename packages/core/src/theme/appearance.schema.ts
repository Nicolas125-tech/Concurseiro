export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type DensityMode = 'comfortable' | 'compact';
export type ThemeColorRole = 'accent' | 'bg' | 'surface' | 'text';

export interface ThemeColorOverrides {
  readonly accent?: string;
  readonly bg?: string;
  readonly surface?: string;
  readonly text?: string;
}

export interface AppearancePreferences {
  readonly themeMode: ThemeMode;
  readonly presetId: string;
  readonly density: DensityMode;
  readonly fontScale: number;
  readonly soundEnabled: boolean;
  readonly soundVolume: number;
  readonly reducedMotion: boolean;
  readonly customColors: ThemeColorOverrides;
}

export interface ThemePalette {
  readonly accent: string;
  readonly accentHover: string;
  readonly accentEdge: string;
  readonly accentFg: string;
  readonly accentSoft: string;
  readonly accentSoftFg: string;
  readonly bg: string;
  readonly surface: string;
  readonly text: string;
}

export interface ThemePreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly light: ThemePalette;
  readonly dark: ThemePalette;
}

export const APPEARANCE_STORAGE_KEY = 'guara:appearance:v1';
export const APPEARANCE_SETTING_KEY = 'appearance_preferences';
export const DEFAULT_PRESET_ID = 'cerrado-mineral';

export const FONT_SCALE_MIN = 0.85;
export const FONT_SCALE_MAX = 1.3;
export const FONT_SCALE_STEP = 0.05;

export const SOUND_VOLUME_MIN = 0;
export const SOUND_VOLUME_MAX = 100;

export const THEME_COLOR_ROLES: readonly ThemeColorRole[] = ['accent', 'bg', 'surface', 'text'];

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: 'cerrado-mineral',
    name: 'Cerrado Mineral',
    description: 'Pedra quente neutra com destaque cobre-guará.',
    light: {
      accent: '#b84418',
      accentHover: '#9e3812',
      accentEdge: '#7a2a0b',
      accentFg: '#fdfcfa',
      accentSoft: '#fbece4',
      accentSoftFg: '#8f310e',
      bg: '#f7f5f2',
      surface: '#fdfcfa',
      text: '#1e1a17',
    },
    dark: {
      accent: '#e87e52',
      accentHover: '#f09269',
      accentEdge: '#b35832',
      accentFg: '#14110f',
      accentSoft: '#342018',
      accentSoftFg: '#f4b08e',
      bg: '#14110f',
      surface: '#1d1916',
      text: '#f4f0ea',
    },
  },
  {
    id: 'eucalipto-serra',
    name: 'Eucalipto da Serra',
    description: 'Base mineral esverdeada com destaque eucalipto.',
    light: {
      accent: '#1f6e4a',
      accentHover: '#1a5c3e',
      accentEdge: '#154d34',
      accentFg: '#fdfcfa',
      accentSoft: '#eaf4ee',
      accentSoftFg: '#154d34',
      bg: '#f4f7f5',
      surface: '#fbfdfb',
      text: '#18201b',
    },
    dark: {
      accent: '#63c794',
      accentHover: '#77d1a3',
      accentEdge: '#3e996b',
      accentFg: '#101512',
      accentSoft: '#182b22',
      accentSoftFg: '#8ddab2',
      bg: '#101512',
      surface: '#171e1a',
      text: '#eef4f0',
    },
  },
  {
    id: 'ardosia-noturna',
    name: 'Ardósia Mineral',
    description: 'Neutros frios equilibrados com destaque petróleo.',
    light: {
      accent: '#23577a',
      accentHover: '#1b4764',
      accentEdge: '#14374e',
      accentFg: '#fdfcfa',
      accentSoft: '#e7f0f6',
      accentSoftFg: '#19415c',
      bg: '#f4f6f8',
      surface: '#fbfcfd',
      text: '#182026',
    },
    dark: {
      accent: '#7fb8e0',
      accentHover: '#96c6e8',
      accentEdge: '#4c88b2',
      accentFg: '#101418',
      accentSoft: '#16242f',
      accentSoftFg: '#a8d1ec',
      bg: '#101418',
      surface: '#171d23',
      text: '#eef2f5',
    },
  },
  {
    id: 'ocre-chapada',
    name: 'Ocre da Chapada',
    description: 'Papel quente suave com destaque ocre de alto contraste.',
    light: {
      accent: '#7c4d08',
      accentHover: '#663f06',
      accentEdge: '#523204',
      accentFg: '#fdfcfa',
      accentSoft: '#faf1df',
      accentSoftFg: '#633c05',
      bg: '#f8f5ef',
      surface: '#fdfbf7',
      text: '#201a11',
    },
    dark: {
      accent: '#e8b55b',
      accentHover: '#eec376',
      accentEdge: '#a97b2b',
      accentFg: '#16120c',
      accentSoft: '#2b2214',
      accentSoftFg: '#f0cc8b',
      bg: '#16120c',
      surface: '#1f1911',
      text: '#f5efe5',
    },
  },
];

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  themeMode: 'system',
  presetId: DEFAULT_PRESET_ID,
  density: 'comfortable',
  fontScale: 1,
  soundEnabled: true,
  soundVolume: 70,
  reducedMotion: false,
  customColors: {},
};

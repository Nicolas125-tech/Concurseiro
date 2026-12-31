import { disableTransitions } from './disable-transitions';

export const ALLOWED_APPEARANCE_CSS_VARS = [
  '--accent',
  '--accent-hover',
  '--accent-edge',
  '--accent-fg',
  '--accent-soft',
  '--accent-soft-fg',
  '--bg',
  '--surface',
  '--text',
  '--focus',
] as const;

const ALLOWED_VAR_SET: ReadonlySet<string> = new Set(ALLOWED_APPEARANCE_CSS_VARS);
const STRICT_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

export interface AppearanceDomInput {
  readonly resolvedTheme: 'light' | 'dark';
  readonly density: 'comfortable' | 'compact';
  readonly fontScale: number;
  readonly reducedMotion: boolean;
  readonly cssOverrides: Readonly<Record<string, string>>;
  readonly suppressTransitions?: boolean;
}

function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  const clamped = Math.max(0.85, Math.min(1.3, value));
  return Math.round(clamped * 100) / 100;
}

export function applyAppearance(
  input: AppearanceDomInput,
  doc: Document | undefined = globalThis.document,
): void {
  if (!doc) {
    return;
  }
  const root = doc.documentElement;
  if (input.suppressTransitions) {
    disableTransitions(doc);
  }

  root.dataset.theme = input.resolvedTheme === 'dark' ? 'dark' : 'light';
  root.dataset.density = input.density === 'compact' ? 'compact' : 'comfortable';
  root.dataset.reducedMotion = input.reducedMotion ? 'true' : 'false';
  root.style.setProperty('--font-scale', String(clampFontScale(input.fontScale)));

  for (const cssVar of ALLOWED_APPEARANCE_CSS_VARS) {
    root.style.removeProperty(cssVar);
  }

  for (const [cssVar, rawValue] of Object.entries(input.cssOverrides)) {
    if (!ALLOWED_VAR_SET.has(cssVar)) {
      continue;
    }
    const trimmed = rawValue.trim();
    if (!STRICT_HEX_REGEX.test(trimmed)) {
      continue;
    }
    root.style.setProperty(cssVar, trimmed.toLowerCase());
  }
}

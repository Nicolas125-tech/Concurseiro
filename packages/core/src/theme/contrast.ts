export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type ContrastLevel = 'AA' | 'AA_LARGE' | 'FAIL';

export interface ContrastCheckResult {
  readonly ratio: number;
  readonly passesNormalText: boolean;
  readonly passesLargeOrUi: boolean;
  readonly level: ContrastLevel;
}

export function normalizeHex(value: string): string | null {
  const trimmed = value.trim();
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

export function parseHex(value: string): RgbColor | null {
  const normalized = normalizeHex(value);
  if (!normalized) {
    return null;
  }
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return null;
  }
  return { r, g, b };
}

function channelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number | null {
  const rgb = parseHex(hex);
  if (!rgb) {
    return null;
  }
  const r = channelToLinear(rgb.r);
  const g = channelToLinear(rgb.g);
  const b = channelToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number | null {
  const lumA = relativeLuminance(foregroundHex);
  const lumB = relativeLuminance(backgroundHex);
  if (lumA === null || lumB === null) {
    return null;
  }
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  const raw = (lighter + 0.05) / (darker + 0.05);
  return Math.round(raw * 100) / 100;
}

export function evaluateWcagAA(
  foregroundHex: string,
  backgroundHex: string,
): ContrastCheckResult | null {
  const ratio = contrastRatio(foregroundHex, backgroundHex);
  if (ratio === null) {
    return null;
  }
  const passesNormalText = ratio >= 4.5;
  const passesLargeOrUi = ratio >= 3;
  const level: ContrastLevel = passesNormalText ? 'AA' : passesLargeOrUi ? 'AA_LARGE' : 'FAIL';
  return {
    ratio,
    passesNormalText,
    passesLargeOrUi,
    level,
  };
}

export function pickReadableForeground(
  backgroundHex: string,
  lightCandidateHex: string,
  darkCandidateHex: string,
): string {
  const lightRatio = contrastRatio(lightCandidateHex, backgroundHex) ?? 0;
  const darkRatio = contrastRatio(darkCandidateHex, backgroundHex) ?? 0;
  return lightRatio >= darkRatio ? lightCandidateHex : darkCandidateHex;
}

function toHexByte(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(value)));
  return clamped.toString(16).padStart(2, '0');
}

export function mixHexColors(baseHex: string, targetHex: string, targetWeight: number): string {
  const base = parseHex(baseHex);
  const target = parseHex(targetHex);
  if (!base || !target) {
    return baseHex;
  }
  const weight = Math.max(0, Math.min(1, targetWeight));
  const keep = 1 - weight;
  return `#${toHexByte(base.r * keep + target.r * weight)}${toHexByte(
    base.g * keep + target.g * weight,
  )}${toHexByte(base.b * keep + target.b * weight)}`;
}

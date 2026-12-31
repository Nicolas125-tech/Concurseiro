import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  THEME_PRESETS,
  applyColorOverride,
  buildThemeCssOverrides,
  contrastRatio,
  evaluateAppearanceContrast,
  evaluateWcagAA,
  mergeAppearancePreferences,
  parseAppearanceJson,
  parseHex,
  resetAppearanceColors,
  resolveEffectivePalette,
  resolveThemeMode,
  sanitizeFontScale,
  sanitizeSoundVolume,
  serializeAppearancePreferences,
  validateHexColor,
} from './index';

describe('WCAG 2.2 AA contrast helpers', () => {
  it('parseHex valida apenas strings #RRGGBB estritas', () => {
    expect(parseHex('#1e1a17')).toEqual({ r: 30, g: 26, b: 23 });
    expect(parseHex('#FDFCFA')).toEqual({ r: 253, g: 252, b: 250 });
    expect(parseHex('#fff')).toBeNull();
    expect(parseHex('1e1a17')).toBeNull();
    expect(parseHex('red; background:url(x)')).toBeNull();
    expect(parseHex('#zzzzzz')).toBeNull();
  });

  it('contrastRatio mede pares conhecidos com precisão de 2 casas', () => {
    expect(contrastRatio('#1e1a17', '#f7f5f2')).toBeCloseTo(15.88, 1);
    const accentLight = contrastRatio('#b84418', '#fdfcfa');
    expect(accentLight).not.toBeNull();
    expect(accentLight ?? 0).toBeGreaterThanOrEqual(4.5);

    const lowContrast = evaluateWcagAA('#999999', '#aaaaaa');
    expect(lowContrast?.level).toBe('FAIL');
    expect(lowContrast?.passesNormalText).toBe(false);
    expect(lowContrast?.passesLargeOrUi).toBe(false);
  });

  it('diferencia AA, AA_LARGE e FAIL corretamente', () => {
    expect(evaluateWcagAA('#1e1a17', '#f7f5f2')?.level).toBe('AA');
    // ~3.45:1 -> passa grande/UI (>= 3.0), mas falha texto normal (< 4.5).
    const largeOnly = evaluateWcagAA('#858585', '#f7f5f2');
    expect(largeOnly?.passesLargeOrUi).toBe(true);
    expect(largeOnly?.passesNormalText).toBe(false);
    expect(largeOnly?.level).toBe('AA_LARGE');
  });

  it('todos os presets curados passam WCAG 2.2 AA em claro e escuro', () => {
    expect(THEME_PRESETS.length).toBeGreaterThanOrEqual(3);
    for (const preset of THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const prefs = mergeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, {
          presetId: preset.id,
          themeMode: mode,
        });
        const report = evaluateAppearanceContrast(prefs, mode);
        expect(report.passesAll, `${preset.id} (${mode}): ${JSON.stringify(report.issues)}`).toBe(
          true,
        );
        expect(report.status).toBe('AA');
      }
    }
  });
});

describe('Appearance schema and validation', () => {
  it('sanitizeFontScale aplica clamp estrito em 0.85..1.30 com step 0.05', () => {
    expect(sanitizeFontScale(0.5)).toBe(0.85);
    expect(sanitizeFontScale(2)).toBe(1.3);
    expect(sanitizeFontScale(1.13)).toBe(1.15);
    expect(sanitizeFontScale(Number.NaN)).toBe(1);
    expect(sanitizeFontScale('1.2')).toBe(1);
  });

  it('sanitizeSoundVolume aplica clamp inteiro em 0..100', () => {
    expect(sanitizeSoundVolume(-10)).toBe(0);
    expect(sanitizeSoundVolume(150)).toBe(100);
    expect(sanitizeSoundVolume(42.6)).toBe(43);
    expect(sanitizeSoundVolume(Number.NaN)).toBe(70);
  });

  it('validateHexColor e applyColorOverride rejeitam injeção CSS sem mutar', () => {
    const base = { accent: '#b84418' };
    expect(validateHexColor('red; background:url(javascript:alert(1))').ok).toBe(false);
    expect(validateHexColor('#zzzzzz').ok).toBe(false);
    const rejected = applyColorOverride(base, 'bg', 'red; background:url(x)');
    expect(rejected.ok).toBe(false);

    const accepted = applyColorOverride(base, 'bg', '#F7F5F2');
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.value).toEqual({ accent: '#b84418', bg: '#f7f5f2' });
      expect(base).toEqual({ accent: '#b84418' });
    }
  });

  it('parseAppearanceJson recupera com segurança de JSON corrompido ou fora de faixa', () => {
    expect(parseAppearanceJson('{quebrado')).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    expect(
      parseAppearanceJson(
        JSON.stringify({
          themeMode: 'neon',
          presetId: 'inexistente',
          density: 'gigante',
          fontScale: 99,
          soundVolume: -50,
          soundEnabled: 'sim',
          reducedMotion: 1,
          customColors: {
            accent: 'red; background:url(x)',
            bg: '#fdfcfa',
            evil: '#000000',
          },
        }),
      ),
    ).toEqual({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      fontScale: 1.3,
      soundVolume: 0,
      customColors: {
        bg: '#fdfcfa',
      },
    });
  });

  it('round-trip de serialização preserva preferências válidas', () => {
    const prefs = mergeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, {
      themeMode: 'dark',
      presetId: 'eucalipto-serra',
      density: 'compact',
      fontScale: 1.15,
      soundEnabled: false,
      soundVolume: 35,
      reducedMotion: true,
      customColors: { accent: '#63c794' },
    });
    expect(parseAppearanceJson(serializeAppearancePreferences(prefs))).toEqual(prefs);
  });

  it('resolveThemeMode respeita system e escolhas explícitas', () => {
    expect(resolveThemeMode('light', true)).toBe('light');
    expect(resolveThemeMode('dark', false)).toBe('dark');
    expect(resolveThemeMode('system', true)).toBe('dark');
    expect(resolveThemeMode('system', false)).toBe('light');
  });

  it('buildThemeCssOverrides fica vazio no Cerrado Mineral padrão e expõe overrides allowlisted', () => {
    expect(buildThemeCssOverrides(DEFAULT_APPEARANCE_PREFERENCES, 'light')).toEqual({});
    const custom = mergeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, {
      customColors: { accent: '#23577a', bg: '#f7f5f2' },
    });
    const overrides = buildThemeCssOverrides(custom, 'light');
    expect(overrides['--accent']).toBe('#23577a');
    expect(overrides['--focus']).toBe('#23577a');
    expect(overrides['--bg']).toBe('#f7f5f2');
    expect(overrides['--accent-fg']).toBeDefined();
  });

  it('evaluateAppearanceContrast detecta contraste insuficiente e resetAppearanceColors restaura AA', () => {
    const failing = mergeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, {
      customColors: { text: '#999999', bg: '#aaaaaa' },
    });
    const failReport = evaluateAppearanceContrast(failing, 'light');
    expect(failReport.passesAll).toBe(false);
    expect(failReport.status).toBe('FAIL');
    expect(failReport.issues.length).toBeGreaterThanOrEqual(1);

    const restored = resetAppearanceColors(failing);
    expect(restored.customColors).toEqual({});
    expect(restored.presetId).toBe(DEFAULT_APPEARANCE_PREFERENCES.presetId);
    const restoredReport = evaluateAppearanceContrast(restored, 'light');
    expect(restoredReport.passesAll).toBe(true);
    expect(restoredReport.status).toBe('AA');
    expect(resolveEffectivePalette(restored, 'light').accent).toBe('#b84418');
  });
});

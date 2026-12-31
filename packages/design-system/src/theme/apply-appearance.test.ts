import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAppearance, disableTransitions } from '../index';

const toHex = (digits: string) => `#${digits}`;

describe('applyAppearance and disableTransitions', () => {
  afterEach(() => {
    const root = document.documentElement;
    root.removeAttribute('data-theme');
    root.removeAttribute('data-density');
    root.removeAttribute('data-reduced-motion');
    root.classList.remove('guara-disable-transitions');
    root.removeAttribute('style');
  });

  it('aplica data-theme, data-density, --font-scale e data-reduced-motion', () => {
    applyAppearance({
      resolvedTheme: 'dark',
      density: 'compact',
      fontScale: 1.15,
      reducedMotion: true,
      cssOverrides: {},
    });

    const root = document.documentElement;
    expect(root.dataset.theme).toBe('dark');
    expect(root.dataset.density).toBe('compact');
    expect(root.dataset.reducedMotion).toBe('true');
    expect(root.style.getPropertyValue('--font-scale')).toBe('1.15');
  });

  it('aplica clamp de fontScale e permite apenas CSS vars e valores hex válidos na allowlist', () => {
    const validAccent = toHex('23577a');
    applyAppearance({
      resolvedTheme: 'light',
      density: 'comfortable',
      fontScale: 5,
      reducedMotion: false,
      cssOverrides: {
        '--accent': validAccent,
        '--bg': 'red; background:url(x)',
        '--malicious': toHex('000000'),
      },
    });

    const root = document.documentElement;
    expect(root.style.getPropertyValue('--font-scale')).toBe('1.3');
    expect(root.style.getPropertyValue('--accent')).toBe(validAccent);
    expect(root.style.getPropertyValue('--bg')).toBe('');
    expect(root.style.getPropertyValue('--malicious')).toBe('');
  });

  it('remove overrides anteriores quando recebe cssOverrides vazio', () => {
    const validAccent = toHex('23577a');
    applyAppearance({
      resolvedTheme: 'light',
      density: 'comfortable',
      fontScale: 1,
      reducedMotion: false,
      cssOverrides: { '--accent': validAccent },
    });
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(validAccent);

    applyAppearance({
      resolvedTheme: 'light',
      density: 'comfortable',
      fontScale: 1,
      reducedMotion: false,
      cssOverrides: {},
    });
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('');
  });

  it('disableTransitions suprime transições por 1 frame de requestAnimationFrame', () => {
    const callbacks: FrameRequestCallback[] = [];
    const originalRaf = window.requestAnimationFrame;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      callbacks.push(cb);
      return callbacks.length;
    });

    disableTransitions();
    expect(document.documentElement.classList.contains('guara-disable-transitions')).toBe(true);

    const first = callbacks[0];
    expect(first).toBeDefined();
    first?.(16);
    expect(document.documentElement.classList.contains('guara-disable-transitions')).toBe(false);

    window.requestAnimationFrame = originalRaf;
  });
});

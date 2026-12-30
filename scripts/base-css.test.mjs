import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const baseCssPath = resolve(here, '../packages/design-system/src/base.css');

function extractLayerBase(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const marker = '@layer base';
  const startIdx = withoutComments.indexOf(marker);
  if (startIdx === -1) {
    return { layerBody: '', outside: withoutComments };
  }

  const openBrace = withoutComments.indexOf('{', startIdx + marker.length);
  if (openBrace === -1) {
    return { layerBody: '', outside: withoutComments };
  }

  let depth = 0;
  let closeBrace = -1;
  for (let i = openBrace; i < withoutComments.length; i += 1) {
    if (withoutComments[i] === '{') depth += 1;
    if (withoutComments[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        closeBrace = i;
        break;
      }
    }
  }

  if (closeBrace === -1) {
    return { layerBody: '', outside: withoutComments };
  }

  return {
    layerBody: withoutComments.slice(openBrace + 1, closeBrace),
    outside: `${withoutComments.slice(0, startIdx)}\n${withoutComments.slice(closeBrace + 1)}`,
  };
}

function listTopLevelSelectors(css) {
  const selectors = [];
  let depth = 0;
  let buffer = '';

  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      if (depth === 0) {
        const selector = buffer.trim();
        if (selector && !selector.startsWith('@')) {
          selectors.push(selector);
        }
      }
      buffer = '';
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      buffer = '';
    } else if (depth === 0) {
      buffer += ch;
    }
  }

  return selectors;
}

describe('packages/design-system/src/base.css', () => {
  const css = readFileSync(baseCssPath, 'utf8');
  const { layerBody, outside } = extractLayerBase(css);

  it('encapsula regras de elemento e reset em @layer base para preservar utilitários Tailwind v4', () => {
    expect(layerBody).not.toBe('');

    const layerSelectors = listTopLevelSelectors(layerBody).join('\n');
    expect(layerSelectors).toMatch(/\*/);
    expect(layerSelectors).toMatch(/\bhtml\b/);
    expect(layerSelectors).toMatch(/\bbody\b/);
    expect(layerSelectors).toMatch(/::selection/);
    expect(layerSelectors).toMatch(/\bh1\b/);
    expect(layerSelectors).toMatch(/\bh2\b/);
    expect(layerSelectors).toMatch(/\bh3\b/);
    expect(layerSelectors).toMatch(/\bh4\b/);
    expect(layerSelectors).toMatch(/\bp\b/);
    expect(layerSelectors).toMatch(/\bbutton\b/);
    expect(layerSelectors).toMatch(/\binput\b/);
    expect(layerSelectors).toMatch(/\bselect\b/);
    expect(layerSelectors).toMatch(/\btextarea\b/);
    expect(layerSelectors).toMatch(/:focus-visible/);
  });

  it('não deixa regras de elemento ou foco fora de @layer base sobrescreverem @layer utilities', () => {
    const outsideSelectors = listTopLevelSelectors(outside);
    const forbiddenOutside = outsideSelectors.filter(
      (sel) => !sel.includes('data-reduced-motion'),
    );

    for (const selector of forbiddenOutside) {
      expect(selector).not.toMatch(
        /(?:^|,)\s*(?:\*|html|body|h[1-4]|p|button|input|select|textarea|::selection|:focus-visible)(?:\s|,|$)/,
      );
    }
  });

  it('mantém utilitários de relevo tátil, foco, números tabulares e reduced-motion sem transition: all', () => {
    expect(css).toContain('outline: var(--border-strong) solid var(--focus)');
    expect(css).toContain('font-variant-numeric: tabular-nums');
    expect(css).toContain('.guara-tactile-primary');
    expect(css).toContain('.guara-tactile-outline');
    expect(css).toContain('.guara-surface-ink');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain("[data-reduced-motion='true']");
    expect(css).not.toMatch(/transition\s*:\s*all\b/i);
  });
});

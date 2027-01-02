import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_LAYOUT_PREFS } from '@guara/core';
import {
  HomeLayoutPrefsSchema,
  parseHomeLayoutPrefsJson,
  validateHomeLayoutPrefs,
} from './dashboard.schema';

describe('dashboard.schema (Zod estrito)', () => {
  it('aceita HomeLayoutPrefs padrão válido', () => {
    const parsed = HomeLayoutPrefsSchema.safeParse(DEFAULT_HOME_LAYOUT_PREFS);
    expect(parsed.success).toBe(true);
    expect(validateHomeLayoutPrefs(DEFAULT_HOME_LAYOUT_PREFS)).toEqual({
      ok: true,
      data: DEFAULT_HOME_LAYOUT_PREFS,
    });
  });

  it('rejeita campos extras, chaves desconhecidas, duplicatas e ordens inválidas', () => {
    expect(
      HomeLayoutPrefsSchema.safeParse({
        ...DEFAULT_HOME_LAYOUT_PREFS,
        extra: true,
      }).success,
    ).toBe(false);

    expect(
      HomeLayoutPrefsSchema.safeParse({
        blocks: [{ key: 'hack', visible: true, order: 99 }],
      }).success,
    ).toBe(false);

    expect(
      HomeLayoutPrefsSchema.safeParse({
        blocks: [
          { key: 'consistency_28d', visible: true, order: 0 },
          { key: 'consistency_28d', visible: false, order: 1 },
          { key: 'weekly_goals', visible: true, order: 2 },
          { key: 'exam_countdown', visible: true, order: 3 },
        ],
      }).success,
    ).toBe(false);

    expect(
      HomeLayoutPrefsSchema.safeParse({
        blocks: [
          { key: 'consistency_28d', visible: true, order: 0 },
          { key: 'weekly_goals', visible: true, order: 0 },
          { key: 'exam_countdown', visible: true, order: 2 },
          { key: 'subject_accuracy', visible: true, order: 3 },
        ],
      }).success,
    ).toBe(false);
  });

  it('recupera JSON malformado ou parcial via normalizeHomeLayoutPrefs()', () => {
    expect(parseHomeLayoutPrefsJson(null)).toEqual(DEFAULT_HOME_LAYOUT_PREFS);
    expect(parseHomeLayoutPrefsJson('{quebrado')).toEqual(DEFAULT_HOME_LAYOUT_PREFS);
    expect(
      parseHomeLayoutPrefsJson(JSON.stringify({ blocks: [{ key: 'hack', order: 99 }] })),
    ).toEqual(DEFAULT_HOME_LAYOUT_PREFS);

    const partial = parseHomeLayoutPrefsJson(
      JSON.stringify({
        blocks: [{ key: 'subject_accuracy', visible: false, order: 0 }],
      }),
    );
    expect(partial.blocks).toHaveLength(4);
    expect(partial.blocks[0]).toEqual({ key: 'subject_accuracy', visible: false, order: 0 });
    expect(partial.blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);
  });
});

import { z } from 'zod';
import {
  HOME_BLOCK_KEYS,
  normalizeHomeLayoutPrefs,
  type HomeLayoutPrefs,
} from '@guara/core';

export const HomeBlockKeySchema = z.enum(HOME_BLOCK_KEYS);

export const HomeBlockConfigSchema = z
  .object({
    key: HomeBlockKeySchema,
    visible: z.boolean(),
    order: z
      .number()
      .int()
      .min(0)
      .max(HOME_BLOCK_KEYS.length - 1),
  })
  .strict();

export const HomeLayoutPrefsSchema = z
  .object({
    blocks: z.array(HomeBlockConfigSchema).length(HOME_BLOCK_KEYS.length),
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = new Set<string>();
    const orders = new Set<number>();
    for (let i = 0; i < value.blocks.length; i += 1) {
      const block = value.blocks[i]!;
      if (keys.has(block.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['blocks', i, 'key'],
          message: `Bloco duplicado: ${block.key}.`,
        });
      }
      keys.add(block.key);

      if (orders.has(block.order)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['blocks', i, 'order'],
          message: `Ordem duplicada: ${block.order}.`,
        });
      }
      orders.add(block.order);
    }
  });

export function validateHomeLayoutPrefs(
  raw: unknown,
):
  | { readonly ok: true; readonly data: HomeLayoutPrefs }
  | { readonly ok: false; readonly error: string } {
  const parsed = HomeLayoutPrefsSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message ??
        'Preferências de blocos da tela Hoje inválidas.',
    };
  }
  return { ok: true, data: normalizeHomeLayoutPrefs(parsed.data) };
}

export function parseHomeLayoutPrefsJson(raw: string | null): HomeLayoutPrefs {
  if (!raw) {
    return normalizeHomeLayoutPrefs(null);
  }
  try {
    const decoded: unknown = JSON.parse(raw);
    const parsed = HomeLayoutPrefsSchema.safeParse(decoded);
    return parsed.success
      ? normalizeHomeLayoutPrefs(parsed.data)
      : normalizeHomeLayoutPrefs(decoded);
  } catch {
    return normalizeHomeLayoutPrefs(null);
  }
}

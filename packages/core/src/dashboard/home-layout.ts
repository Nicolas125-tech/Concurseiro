import {
  HOME_BLOCK_KEYS,
  isHomeBlockKey,
  type HomeBlockConfig,
  type HomeBlockKey,
  type HomeLayoutPrefs,
} from './dashboard.types';

export const DEFAULT_HOME_LAYOUT_PREFS: HomeLayoutPrefs = {
  blocks: HOME_BLOCK_KEYS.map((key, index) => ({
    key,
    visible: true,
    order: index,
  })),
};

function reindexBlocks(
  blocks: readonly { readonly key: HomeBlockKey; readonly visible: boolean }[],
): readonly HomeBlockConfig[] {
  return blocks.map((block, index) => ({
    key: block.key,
    visible: block.visible,
    order: index,
  }));
}

export function resetHomeLayoutPrefs(): HomeLayoutPrefs {
  return {
    blocks: DEFAULT_HOME_LAYOUT_PREFS.blocks.map((block) => ({ ...block })),
  };
}

/**
 * Normaliza qualquer payload (parcial, duplicado, fora de ordem ou corrompido)
 * para o invariante estrito de 4 blocos únicos com ordem sequencial 0..3.
 */
export function normalizeHomeLayoutPrefs(raw: unknown): HomeLayoutPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return resetHomeLayoutPrefs();
  }

  const candidateBlocks = (raw as { readonly blocks?: unknown }).blocks;
  if (!Array.isArray(candidateBlocks)) {
    return resetHomeLayoutPrefs();
  }

  const deduped: {
    readonly key: HomeBlockKey;
    readonly visible: boolean;
    readonly sortOrder: number;
    readonly inputIndex: number;
  }[] = [];
  const seen = new Set<HomeBlockKey>();

  for (let i = 0; i < candidateBlocks.length; i += 1) {
    const item = candidateBlocks[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    if (!isHomeBlockKey(obj.key) || seen.has(obj.key)) {
      continue;
    }
    seen.add(obj.key);
    const visible = typeof obj.visible === 'boolean' ? obj.visible : true;
    const rawOrder = obj.order;
    const sortOrder =
      typeof rawOrder === 'number' && Number.isFinite(rawOrder)
        ? rawOrder
        : HOME_BLOCK_KEYS.length + i;

    deduped.push({
      key: obj.key,
      visible,
      sortOrder,
      inputIndex: i,
    });
  }

  deduped.sort((a, b) => {
    const diff = a.sortOrder - b.sortOrder;
    return diff !== 0 ? diff : a.inputIndex - b.inputIndex;
  });

  const ordered: { readonly key: HomeBlockKey; readonly visible: boolean }[] =
    deduped.map((entry) => ({
      key: entry.key,
      visible: entry.visible,
    }));

  for (const key of HOME_BLOCK_KEYS) {
    if (!seen.has(key)) {
      ordered.push({ key, visible: true });
    }
  }

  return { blocks: reindexBlocks(ordered) };
}

export function getOrderedHomeBlocks(
  prefs: HomeLayoutPrefs,
): readonly HomeBlockConfig[] {
  return normalizeHomeLayoutPrefs(prefs).blocks;
}

export function toggleHomeBlock(
  prefs: HomeLayoutPrefs,
  key: HomeBlockKey,
  visible?: boolean,
): HomeLayoutPrefs {
  const normalized = normalizeHomeLayoutPrefs(prefs);
  return {
    blocks: reindexBlocks(
      normalized.blocks.map((block) =>
        block.key === key
          ? { key: block.key, visible: visible ?? !block.visible }
          : block,
      ),
    ),
  };
}

export function moveHomeBlock(
  prefs: HomeLayoutPrefs,
  key: HomeBlockKey,
  direction: 'up' | 'down',
): HomeLayoutPrefs {
  const items = normalizeHomeLayoutPrefs(prefs).blocks.map((block) => ({
    key: block.key,
    visible: block.visible,
  }));
  const index = items.findIndex((item) => item.key === key);
  if (index === -1) {
    return { blocks: reindexBlocks(items) };
  }

  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= items.length) {
    return { blocks: reindexBlocks(items) };
  }

  const current = items[index]!;
  const swap = items[targetIndex]!;
  items[index] = swap;
  items[targetIndex] = current;

  return { blocks: reindexBlocks(items) };
}

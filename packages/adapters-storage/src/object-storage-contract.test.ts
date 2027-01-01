import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ObjectStoragePort } from '@guara/core/ports';
import { InMemoryBlobAdapter, IndexedDbBlobAdapter } from './index';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const SAMPLE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46,
  0x18, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x4c,
]);

function runObjectStorageContractSuite(
  adapterName: string,
  createAdapter: () => { readonly adapter: ObjectStoragePort; readonly cleanup: () => Promise<void> },
) {
  describe(`ObjectStoragePort contract (${adapterName})`, () => {
    const cleanups: Array<() => Promise<void>> = [];

    afterEach(async () => {
      vi.restoreAllMocks();
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        if (fn) {
          await fn();
        }
      }
    });

    function setup() {
      const created = createAdapter();
      cleanups.push(created.cleanup);
      return created.adapter;
    }

    it('executa put/head/get/delete content-addressed (<sha256>.webp) sem tocar em localStorage', async () => {
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      const store = setup();
      const sha256 = await sha256Hex(SAMPLE_WEBP);
      const key = `${sha256}.webp`;

      const meta = await store.put({
        key,
        contentType: 'image/webp',
        data: SAMPLE_WEBP,
        sha256,
      });

      expect(meta.key).toBe(key);
      expect(meta.contentType).toBe('image/webp');
      expect(meta.sizeBytes).toBe(SAMPLE_WEBP.byteLength);
      expect(meta.sha256).toBe(sha256);

      const head = await store.head(key);
      expect(head).toEqual(meta);

      const loaded = await store.get(key);
      expect(loaded).not.toBeNull();
      expect(loaded?.metadata.key).toBe(key);
      expect(Array.from(loaded?.data ?? [])).toEqual(Array.from(SAMPLE_WEBP));

      await store.delete(key);
      expect(await store.head(key)).toBeNull();
      expect(await store.get(key)).toBeNull();
      expect(setItemSpy).not.toHaveBeenCalled();
    });

    it('rejeita mimeType diferente de image/webp, chave inválida e blob acima de 2 MB', async () => {
      const store = setup();
      const sha256 = await sha256Hex(SAMPLE_WEBP);

      await expect(
        store.put({
          key: `${sha256}.png`,
          contentType: 'image/png',
          data: SAMPLE_WEBP,
          sha256,
        }),
      ).rejects.toThrow(/webp/i);

      await expect(
        store.put({
          key: 'nao-e-sha256.webp',
          contentType: 'image/webp',
          data: SAMPLE_WEBP,
          sha256,
        }),
      ).rejects.toThrow(/chave|sha256/i);

      const oversized = new Uint8Array(2 * 1024 * 1024 + 1);
      const bigSha = await sha256Hex(oversized);
      await expect(
        store.put({
          key: `${bigSha}.webp`,
          contentType: 'image/webp',
          data: oversized,
          sha256: bigSha,
        }),
      ).rejects.toThrow(/2\s*MB|limite/i);
    });
  });
}

runObjectStorageContractSuite('InMemoryBlobAdapter', () => {
  const adapter = new InMemoryBlobAdapter();
  return {
    adapter,
    cleanup: async () => undefined,
  };
});

let blobDbCounter = 0;

runObjectStorageContractSuite('IndexedDbBlobAdapter (fake-indexeddb)', () => {
  blobDbCounter += 1;
  const adapter = new IndexedDbBlobAdapter({
    dbName: `guara_blob_test_${blobDbCounter}_${Date.now()}`,
    indexedDB,
    IDBKeyRange,
  });
  return {
    adapter,
    cleanup: async () => {
      await adapter.close();
      await adapter.deleteDatabase();
    },
  };
});

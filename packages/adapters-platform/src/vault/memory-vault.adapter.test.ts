import { describe, expect, it } from 'vitest';
import { MemoryVaultAdapter } from './memory-vault.adapter';

describe('MemoryVaultAdapter', () => {
  it('executa set/get/has/delete/listKeys apenas em memoria por padrao', async () => {
    const fakeSession = new Map<string, string>();
    const vault = new MemoryVaultAdapter({
      sessionStorage: {
        getItem: (k) => fakeSession.get(k) ?? null,
        setItem: (k, v) => {
          fakeSession.set(k, v);
        },
        removeItem: (k) => {
          fakeSession.delete(k);
        },
        key: (i) => Array.from(fakeSession.keys())[i] ?? null,
        get length() {
          return fakeSession.size;
        },
      },
    });

    await vault.set('ai:provider:p1:apiKey', 'sk-memory-only-1234');
    expect(await vault.has('ai:provider:p1:apiKey')).toBe(true);
    expect(await vault.get('ai:provider:p1:apiKey')).toBe('sk-memory-only-1234');
    expect(await vault.listKeys()).toEqual(['ai:provider:p1:apiKey']);
    expect(fakeSession.size).toBe(0);

    await vault.delete('ai:provider:p1:apiKey');
    expect(await vault.has('ai:provider:p1:apiKey')).toBe(false);
    expect(await vault.get('ai:provider:p1:apiKey')).toBeNull();
  });

  it('suporta opt-in explicito em sessionStorage e limpa tudo em clear()', async () => {
    const fakeSession = new Map<string, string>();
    const sessionAdapter = {
      getItem: (k: string) => fakeSession.get(k) ?? null,
      setItem: (k: string, v: string) => {
        fakeSession.set(k, v);
      },
      removeItem: (k: string) => {
        fakeSession.delete(k);
      },
      key: (i: number) => Array.from(fakeSession.keys())[i] ?? null,
      get length() {
        return fakeSession.size;
      },
    };

    const first = new MemoryVaultAdapter({ sessionStorage: sessionAdapter });
    await first.setWithPersistence('ai:provider:p2:apiKey', 'sk-opt-in-5678', true);
    expect(fakeSession.size).toBe(1);

    const afterReload = new MemoryVaultAdapter({ sessionStorage: sessionAdapter });
    expect(await afterReload.get('ai:provider:p2:apiKey')).toBe('sk-opt-in-5678');

    await afterReload.clear();
    expect(await afterReload.listKeys()).toEqual([]);
    expect(fakeSession.size).toBe(0);
  });
});

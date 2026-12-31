import { describe, expect, it, vi } from 'vitest';
import type { StoragePort } from '@guara/core/ports';
import { wipeLocalDataUseCase } from './wipe-local-data.use-case';

function createMockStorage() {
  const clearAccountData = vi.fn(async () => undefined);
  const storage = {
    clearAccountData,
  } as unknown as StoragePort;
  return { storage, clearAccountData };
}

describe('wipeLocalDataUseCase', () => {
  it('rejeita confirmação diferente de EXCLUIR (case-sensitive) sem chamar clearAccountData', async () => {
    const { storage, clearAccountData } = createMockStorage();
    const clearVisualCaches = vi.fn();
    const resetClientState = vi.fn();

    for (const invalidText of ['', 'excluir', 'Excluir', 'EXCLU', 'EXCLUIR ', ' EXCLUIR']) {
      await expect(
        wipeLocalDataUseCase({
          confirmationText: invalidText,
          accountId: 'local',
          storage,
          clearVisualCaches,
          resetClientState,
        }),
      ).rejects.toThrow(/EXCLUIR/);
    }

    expect(clearAccountData).not.toHaveBeenCalled();
    expect(clearVisualCaches).not.toHaveBeenCalled();
    expect(resetClientState).not.toHaveBeenCalled();
  });

  it('limpa storage, caches visuais e estado cliente quando confirmationText é exatamente EXCLUIR', async () => {
    const { storage, clearAccountData } = createMockStorage();
    const clearVisualCaches = vi.fn();
    const resetClientState = vi.fn();

    const result = await wipeLocalDataUseCase({
      confirmationText: 'EXCLUIR',
      accountId: 'local',
      storage,
      clearVisualCaches,
      resetClientState,
    });

    expect(result).toEqual({ wiped: true, accountId: 'local' });
    expect(clearAccountData).toHaveBeenCalledTimes(1);
    expect(clearAccountData).toHaveBeenCalledWith('local');
    expect(clearVisualCaches).toHaveBeenCalledTimes(1);
    expect(resetClientState).toHaveBeenCalledTimes(1);
  });
});

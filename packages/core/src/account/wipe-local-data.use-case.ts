import type { AccountId, StoragePort } from '../ports/storage.port';

export const WIPE_CONFIRMATION_WORD = 'EXCLUIR';

export interface WipeLocalDataInput {
  readonly confirmationText: string;
  readonly accountId: AccountId;
  readonly storage: StoragePort;
  readonly clearVisualCaches?: () => void | Promise<void>;
  readonly resetClientState?: () => void | Promise<void>;
}

export interface WipeLocalDataResult {
  readonly wiped: true;
  readonly accountId: AccountId;
}

export async function wipeLocalDataUseCase(
  input: WipeLocalDataInput,
): Promise<WipeLocalDataResult> {
  if (input.confirmationText !== WIPE_CONFIRMATION_WORD) {
    throw new Error(
      `Digite exatamente ${WIPE_CONFIRMATION_WORD} em letras maiúsculas para confirmar a exclusão.`,
    );
  }

  await input.storage.clearAccountData(input.accountId);
  await input.clearVisualCaches?.();
  await input.resetClientState?.();

  return {
    wiped: true,
    accountId: input.accountId,
  };
}

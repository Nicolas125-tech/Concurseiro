import type { SecretVaultPort } from '@guara/core/ports';

const SESSION_VAULT_PREFIX = 'guara:vault:session:';

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface MemoryVaultOptions {
  readonly sessionStorage?: KeyValueStorageLike | null;
}

function resolveDefaultSessionStorage(): KeyValueStorageLike | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Cofre em memória por padrão no Web local-only (nunca grava em localStorage nem Dexie).
 * Permite opt-in explícito em sessionStorage (apagado ao fechar a aba ou limpar dados locais).
 */
export class MemoryVaultAdapter implements SecretVaultPort {
  private readonly secrets = new Map<string, string>();
  private readonly sessionStore: KeyValueStorageLike | null;

  constructor(options: MemoryVaultOptions = {}) {
    this.sessionStore =
      options.sessionStorage === undefined
        ? resolveDefaultSessionStorage()
        : options.sessionStorage;
  }

  private sessionKey(key: string): string {
    return `${SESSION_VAULT_PREFIX}${key}`;
  }

  private readSession(key: string): string | null {
    if (!this.sessionStore) {
      return null;
    }
    try {
      return this.sessionStore.getItem(this.sessionKey(key));
    } catch {
      return null;
    }
  }

  private writeSession(key: string, value: string): void {
    if (!this.sessionStore) {
      return;
    }
    try {
      this.sessionStore.setItem(this.sessionKey(key), value);
    } catch {
      // Armazenamento de sessão indisponível; permanece apenas em memória.
    }
  }

  private removeSession(key: string): void {
    if (!this.sessionStore) {
      return;
    }
    try {
      this.sessionStore.removeItem(this.sessionKey(key));
    } catch {
      // Ignora erro ao remover item inexistente.
    }
  }

  private listSessionKeys(): string[] {
    if (!this.sessionStore) {
      return [];
    }
    const keys: string[] = [];
    try {
      for (let i = 0; i < this.sessionStore.length; i += 1) {
        const rawKey = this.sessionStore.key(i);
        if (rawKey && rawKey.startsWith(SESSION_VAULT_PREFIX)) {
          keys.push(rawKey.slice(SESSION_VAULT_PREFIX.length));
        }
      }
    } catch {
      return [];
    }
    return keys;
  }

  async get(key: string): Promise<string | null> {
    const inMemory = this.secrets.get(key);
    if (inMemory !== undefined) {
      return inMemory;
    }
    const fromSession = this.readSession(key);
    if (fromSession !== null) {
      this.secrets.set(key, fromSession);
      return fromSession;
    }
    return null;
  }

  async set(key: string, value: string): Promise<void> {
    this.secrets.set(key, value);
    this.removeSession(key);
  }

  async setWithPersistence(
    key: string,
    value: string,
    persistInSessionOptIn: boolean,
  ): Promise<void> {
    this.secrets.set(key, value);
    if (persistInSessionOptIn) {
      this.writeSession(key, value);
    } else {
      this.removeSession(key);
    }
  }

  async delete(key: string): Promise<void> {
    this.secrets.delete(key);
    this.removeSession(key);
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async listKeys(): Promise<readonly string[]> {
    const all = new Set<string>([...this.secrets.keys(), ...this.listSessionKeys()]);
    return Array.from(all);
  }

  async clear(): Promise<void> {
    this.secrets.clear();
    for (const key of this.listSessionKeys()) {
      this.removeSession(key);
    }
  }
}

import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IsoTimestamp,
  MigrationRecord,
  OutboxEntry,
  OutboxStatus,
  StoragePort,
  StorageQueryOptions,
} from '@guara/core/ports';
import {
  assertNoSecretsInProviderConfig,
  createMigrationRecord,
  extractAliasKey,
  extractCacheKey,
  extractCanonicalKey,
  extractContentHash,
  extractIdempotencyKey,
  extractObjectKey,
  extractSettingKey,
  extractTaskKey,
  extractTaxonomyDimension,
  extractTopicId,
} from './migrations';
import {
  APPEND_ONLY_COLLECTIONS,
  CANONICAL_KEY_COLLECTIONS,
  DOMAIN_COLLECTIONS,
  STORAGE_SCHEMA_VERSION,
  assertDomainCollection,
  type DomainCollectionName,
} from './schema';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

function compareByUpdatedAt(a: EntityRecord, b: EntityRecord): number {
  const byTime = a.updatedAt.localeCompare(b.updatedAt);
  return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
}

export class InMemoryStorageAdapter implements StoragePort {
  private readonly collections = new Map<DomainCollectionName, Map<EntityId, EntityRecord>>();
  private readonly outbox = new Map<EntityId, OutboxEntry>();
  private readonly migrations: MigrationRecord[];

  constructor(options: { readonly clock?: ClockPort } = {}) {
    const clock = options.clock ?? SYSTEM_CLOCK;
    for (const name of DOMAIN_COLLECTIONS) {
      this.collections.set(name, new Map());
    }
    this.migrations = Array.from({ length: STORAGE_SCHEMA_VERSION }, (_, index) =>
      createMigrationRecord(index + 1, clock.nowIso()),
    );
  }

  private getTable(collection: string): Map<EntityId, EntityRecord> {
    const name = assertDomainCollection(collection);
    const table = this.collections.get(name);
    if (!table) {
      throw new Error(`Tabela não inicializada: "${name}".`);
    }
    return table;
  }

  async getById<T extends EntityRecord>(
    collection: string,
    accountId: AccountId,
    id: EntityId,
  ): Promise<T | null> {
    const table = this.getTable(collection);
    const record = table.get(id);
    if (!record || record.accountId !== accountId || record.deletedAt) {
      return null;
    }
    return { ...record } as T;
  }

  async list<T extends EntityRecord>(
    collection: string,
    options: StorageQueryOptions,
  ): Promise<readonly T[]> {
    const table = this.getTable(collection);
    const includeDeleted = options.includeDeleted === true;
    const filtered: EntityRecord[] = [];

    for (const record of table.values()) {
      if (record.accountId !== options.accountId) {
        continue;
      }
      if (!includeDeleted && record.deletedAt) {
        continue;
      }
      filtered.push({ ...record });
    }

    filtered.sort(compareByUpdatedAt);
    const start = options.offset ?? 0;
    const sliced =
      options.limit !== undefined
        ? filtered.slice(start, start + options.limit)
        : filtered.slice(start);
    return sliced as T[];
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const name = assertDomainCollection(collection);
    const table = this.getTable(name);

    if (APPEND_ONLY_COLLECTIONS.has(name)) {
      const idemKey = extractIdempotencyKey(record);
      if (idemKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractIdempotencyKey(existing) === idemKey
          ) {
            return { ...existing } as T;
          }
        }
      }
      const existingById = table.get(record.id);
      if (existingById) {
        if (existingById.accountId !== record.accountId) {
          throw new Error('Operação negada: registro pertence a outra conta.');
        }
        return { ...existingById } as T;
      }
      const copy = { ...record };
      table.set(copy.id, copy);
      return { ...copy } as T;
    }

    if (name === 'ai_provider_configs') {
      assertNoSecretsInProviderConfig(record);
    }

    if (name === 'ai_task_routes') {
      const taskKey = extractTaskKey(record);
      if (taskKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractTaskKey(existing) === taskKey
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged };
          }
        }
      }
    }

    if (name === 'questions') {
      const contentHash = extractContentHash(record);
      if (contentHash) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractContentHash(existing) === contentHash
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    if (name === 'question_assets') {
      const objectKey = extractObjectKey(record);
      if (objectKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractObjectKey(existing) === objectKey
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    if (CANONICAL_KEY_COLLECTIONS.has(name)) {
      const canonicalKey = extractCanonicalKey(record);
      if (canonicalKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractCanonicalKey(existing) === canonicalKey
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    if (name === 'mock_exam_runs' || name === 'error_entries' || name === 'flashcards') {
      const idemKey = extractIdempotencyKey(record);
      if (idemKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractIdempotencyKey(existing) === idemKey &&
            existing.id !== record.id
          ) {
            return { ...existing } as T;
          }
        }
      }
    }

    if (name === 'app_settings') {
      const settingKey = extractSettingKey(record);
      if (settingKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractSettingKey(existing) === settingKey
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    if (name === 'learning_lesson_cache') {
      const cacheKey = extractCacheKey(record);
      if (cacheKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractCacheKey(existing) === cacheKey
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    if (name === 'learning_progress') {
      const topicId = extractTopicId(record);
      if (topicId) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractTopicId(existing) === topicId
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    if (name === 'taxonomy_aliases') {
      const dimension = extractTaxonomyDimension(record);
      const aliasKey = extractAliasKey(record);
      if (dimension && aliasKey) {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            extractTaxonomyDimension(existing) === dimension &&
            extractAliasKey(existing) === aliasKey
          ) {
            const merged = { ...record, id: existing.id };
            table.set(existing.id, merged);
            return { ...merged } as T;
          }
        }
      }
    }

    const existing = table.get(record.id);
    if (existing && existing.accountId !== record.accountId) {
      throw new Error('Operação negada: registro pertence a outra conta.');
    }

    const copy = { ...record };
    table.set(copy.id, copy);
    return { ...copy } as T;
  }

  async putMany<T extends EntityRecord>(
    collection: string,
    records: readonly T[],
  ): Promise<readonly T[]> {
    const saved: T[] = [];
    for (const record of records) {
      saved.push(await this.put(collection, record));
    }
    return saved;
  }

  async softDelete(
    collection: string,
    accountId: AccountId,
    id: EntityId,
    deletedAt: IsoTimestamp,
  ): Promise<void> {
    const table = this.getTable(collection);
    const existing = table.get(id);
    if (!existing || existing.accountId !== accountId) {
      return;
    }
    table.set(id, {
      ...existing,
      deletedAt,
      updatedAt: deletedAt,
      revision: existing.revision + 1,
    });
  }

  async enqueueOutbox(entry: OutboxEntry): Promise<void> {
    for (const existing of this.outbox.values()) {
      if (
        existing.accountId === entry.accountId &&
        existing.idempotencyKey === entry.idempotencyKey
      ) {
        return;
      }
    }
    this.outbox.set(entry.id, { ...entry });
  }

  async listPendingOutbox(accountId: AccountId, limit?: number): Promise<readonly OutboxEntry[]> {
    const pending: OutboxEntry[] = [];
    for (const entry of this.outbox.values()) {
      if (entry.accountId === accountId && entry.status === 'pending') {
        pending.push({ ...entry });
      }
    }
    pending.sort((a, b) => {
      const byTime = a.createdAt.localeCompare(b.createdAt);
      return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
    });
    return limit !== undefined ? pending.slice(0, limit) : pending;
  }

  async markOutboxStatus(
    id: EntityId,
    status: OutboxStatus,
    updatedAt: IsoTimestamp,
  ): Promise<void> {
    const existing = this.outbox.get(id);
    if (!existing) {
      return;
    }
    this.outbox.set(id, {
      ...existing,
      status,
      updatedAt,
    });
  }

  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> {
    return this.migrations.map((record) => ({ ...record }));
  }

  async clearAccountData(accountId: AccountId): Promise<void> {
    for (const table of this.collections.values()) {
      for (const [id, record] of table.entries()) {
        if (record.accountId === accountId) {
          table.delete(id);
        }
      }
    }
    for (const [id, entry] of this.outbox.entries()) {
      if (entry.accountId === accountId) {
        this.outbox.delete(id);
      }
    }
  }

  async close(): Promise<void> {
    // Nenhuma conexão externa aberta em memória.
  }
}

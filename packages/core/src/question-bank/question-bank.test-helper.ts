import type {
  AccountId,
  EntityId,
  EntityRecord,
  IsoTimestamp,
  MigrationRecord,
  OutboxEntry,
  OutboxStatus,
  StoragePort,
  StorageQueryOptions,
} from '../ports';

export class InMemoryQuestionBankStorage implements StoragePort {
  private readonly tables = new Map<string, Map<EntityId, EntityRecord>>();
  private readonly outbox: OutboxEntry[] = [];

  private table(collection: string): Map<EntityId, EntityRecord> {
    let map = this.tables.get(collection);
    if (!map) {
      map = new Map();
      this.tables.set(collection, map);
    }
    return map;
  }

  async getById<T extends EntityRecord>(
    collection: string,
    accountId: AccountId,
    id: EntityId,
  ): Promise<T | null> {
    const rec = this.table(collection).get(id);
    if (!rec || rec.accountId !== accountId || rec.deletedAt) {
      return null;
    }
    return { ...rec } as T;
  }

  async list<T extends EntityRecord>(
    collection: string,
    options: StorageQueryOptions,
  ): Promise<readonly T[]> {
    const includeDeleted = options.includeDeleted === true;
    const rows: T[] = [];
    for (const rec of this.table(collection).values()) {
      if (rec.accountId !== options.accountId) {
        continue;
      }
      if (!includeDeleted && rec.deletedAt) {
        continue;
      }
      rows.push({ ...rec } as T);
    }
    rows.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
    const start = options.offset ?? 0;
    const end = options.limit !== undefined ? start + options.limit : undefined;
    return rows.slice(start, end);
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const map = this.table(collection);
    if (collection === 'questions' && 'contentHash' in record && typeof record.contentHash === 'string') {
      for (const existing of map.values()) {
        if (
          existing.accountId === record.accountId &&
          'contentHash' in existing &&
          existing.contentHash === record.contentHash
        ) {
          const merged = { ...record, id: existing.id };
          map.set(existing.id, merged);
          return { ...merged } as T;
        }
      }
    }
    if (collection === 'question_assets' && 'objectKey' in record && typeof record.objectKey === 'string') {
      for (const existing of map.values()) {
        if (
          existing.accountId === record.accountId &&
          'objectKey' in existing &&
          existing.objectKey === record.objectKey
        ) {
          const merged = { ...record, id: existing.id };
          map.set(existing.id, merged);
          return { ...merged } as T;
        }
      }
    }
    const existing = map.get(record.id);
    if (existing && existing.accountId !== record.accountId) {
      throw new Error('Operação negada: registro pertence a outra conta.');
    }
    map.set(record.id, { ...record });
    return { ...record };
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
    const map = this.table(collection);
    const existing = map.get(id);
    if (!existing || existing.accountId !== accountId) {
      return;
    }
    map.set(id, {
      ...existing,
      deletedAt,
      updatedAt: deletedAt,
      revision: existing.revision + 1,
    });
  }

  async enqueueOutbox(entry: OutboxEntry): Promise<void> {
    this.outbox.push({ ...entry });
  }

  async listPendingOutbox(accountId: AccountId, limit?: number): Promise<readonly OutboxEntry[]> {
    const rows = this.outbox.filter(
      (entry) => entry.accountId === accountId && entry.status === 'pending',
    );
    return limit !== undefined ? rows.slice(0, limit) : rows;
  }

  async markOutboxStatus(
    id: EntityId,
    status: OutboxStatus,
    updatedAt: IsoTimestamp,
  ): Promise<void> {
    const idx = this.outbox.findIndex((entry) => entry.id === id);
    if (idx >= 0) {
      const current = this.outbox[idx];
      if (current) {
        this.outbox[idx] = { ...current, status, updatedAt };
      }
    }
  }

  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> {
    return [];
  }

  async clearAccountData(accountId: AccountId): Promise<void> {
    for (const map of this.tables.values()) {
      for (const [id, rec] of map.entries()) {
        if (rec.accountId === accountId) {
          map.delete(id);
        }
      }
    }
  }

  async close(): Promise<void> {
    // no-op
  }
}

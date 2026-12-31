import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  IsoTimestamp,
  MigrationRecord,
  OutboxEntry,
  StoragePort,
  StorageQueryOptions,
} from '../ports';

class FakeSyllabusStorage implements StoragePort {
  private readonly tables = new Map<string, Map<EntityId, EntityRecord>>();

  private getTable(collection: string): Map<EntityId, EntityRecord> {
    let table = this.tables.get(collection);
    if (!table) {
      table = new Map();
      this.tables.set(collection, table);
    }
    return table;
  }

  async getById<T extends EntityRecord>(
    collection: string,
    accountId: AccountId,
    id: EntityId,
  ): Promise<T | null> {
    const record = this.getTable(collection).get(id);
    if (!record || record.accountId !== accountId || record.deletedAt) {
      return null;
    }
    return { ...record } as T;
  }

  async list<T extends EntityRecord>(
    collection: string,
    options: StorageQueryOptions,
  ): Promise<readonly T[]> {
    const includeDeleted = options.includeDeleted === true;
    const rows: EntityRecord[] = [];
    for (const record of this.getTable(collection).values()) {
      if (record.accountId !== options.accountId) {
        continue;
      }
      if (!includeDeleted && record.deletedAt) {
        continue;
      }
      rows.push({ ...record });
    }
    rows.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
    const offset = options.offset ?? 0;
    const sliced =
      options.limit !== undefined ? rows.slice(offset, offset + options.limit) : rows.slice(offset);
    return sliced as T[];
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const table = this.getTable(collection);
    if (collection === 'app_settings' && 'key' in record && typeof record.key === 'string') {
      for (const existing of table.values()) {
        if (
          existing.accountId === record.accountId &&
          'key' in existing &&
          existing.key === record.key
        ) {
          const merged = { ...record, id: existing.id };
          table.set(existing.id, merged);
          return { ...merged };
        }
      }
    }
    if (
      (collection === 'subjects' || collection === 'topics' || collection === 'exam_topic_links') &&
      'canonicalKey' in record &&
      typeof record.canonicalKey === 'string' &&
      record.canonicalKey.length > 0
    ) {
      for (const existing of table.values()) {
        if (
          existing.accountId === record.accountId &&
          'canonicalKey' in existing &&
          existing.canonicalKey === record.canonicalKey
        ) {
          const merged = { ...record, id: existing.id };
          table.set(existing.id, merged);
          return { ...merged };
        }
      }
    }
    const existing = table.get(record.id);
    if (existing && existing.accountId !== record.accountId) {
      throw new Error('Operação negada: registro pertence a outra conta.');
    }
    table.set(record.id, { ...record });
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

  async enqueueOutbox(): Promise<void> {
    // Não utilizado nestes testes unitários de domínio.
  }

  async listPendingOutbox(): Promise<readonly OutboxEntry[]> {
    return [];
  }

  async markOutboxStatus(): Promise<void> {
    // Não utilizado nestes testes unitários de domínio.
  }

  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> {
    return [];
  }

  async clearAccountData(accountId: AccountId): Promise<void> {
    for (const table of this.tables.values()) {
      for (const [id, record] of table.entries()) {
        if (record.accountId === accountId) {
          table.delete(id);
        }
      }
    }
  }

  async close(): Promise<void> {
    // Sem conexões externas.
  }
}

export function createSyllabusTestDeps(prefix = 'id') {
  let seq = 0;
  let now = 1_767_200_000_000;
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
  };
  const clock: ClockPort = {
    nowMs: () => {
      now += 1000;
      return now;
    },
    nowIso: () => {
      now += 1000;
      return new Date(now).toISOString();
    },
  };
  return {
    storage: new FakeSyllabusStorage(),
    clock,
    idGenerator,
  };
}

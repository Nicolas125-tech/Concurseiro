import Dexie, { type DexieOptions, type Table } from 'dexie';
import { resolveTaxonomyKeys } from '@guara/core';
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
  writePreMigrationSnapshot,
  type IndexedDbGlobals,
} from './migrations';
import {
  APPEND_ONLY_COLLECTIONS,
  CANONICAL_KEY_COLLECTIONS,
  DEFAULT_STORAGE_DB_NAME,
  DOMAIN_COLLECTIONS,
  STORAGE_SCHEMA_VERSION,
  assertDomainCollection,
  getStoreDefinitionsForVersion,
  type DomainCollectionName,
} from './schema';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

export interface DexieStorageOptions extends IndexedDbGlobals {
  readonly dbName?: string;
  readonly clock?: ClockPort;
  readonly targetVersion?: number;
}

function buildDexieOptions(globals: IndexedDbGlobals): DexieOptions {
  const options: DexieOptions = {};
  if (globals.indexedDB) {
    options.indexedDB = globals.indexedDB;
  }
  if (globals.IDBKeyRange) {
    options.IDBKeyRange = globals.IDBKeyRange;
  }
  return options;
}

function resolveIdbFactory(globals: IndexedDbGlobals): IDBFactory | undefined {
  return globals.indexedDB ?? globalThis.indexedDB;
}

async function checkDatabaseExists(
  dbName: string,
  globals: IndexedDbGlobals,
): Promise<boolean> {
  const factory = resolveIdbFactory(globals);
  if (!factory) {
    return false;
  }

  if (typeof factory.databases === 'function') {
    const list = await factory.databases();
    return list.some((info) => info.name === dbName);
  }

  return new Promise<boolean>((resolve) => {
    let existed = true;
    const req = factory.open(dbName);
    req.onupgradeneeded = () => {
      existed = false;
      req.transaction?.abort();
    };
    req.onsuccess = () => {
      req.result.close();
      resolve(existed);
    };
    req.onerror = () => {
      resolve(existed);
    };
  });
}

async function deleteIndexedDatabase(
  dbName: string,
  globals: IndexedDbGlobals,
): Promise<void> {
  const factory = resolveIdbFactory(globals);
  if (!factory) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error ?? new Error(`Falha ao remover banco "${dbName}".`));
    req.onblocked = () => resolve();
  });
}

function compareByUpdatedAt(a: EntityRecord, b: EntityRecord): number {
  const byTime = a.updatedAt.localeCompare(b.updatedAt);
  return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
}

function backfillQuestionTaxonomyKeys(row: Record<string, unknown>): void {
  const rawBoard = typeof row.board === 'string' ? row.board : '';
  const rawAgency = typeof row.agency === 'string' ? row.agency : '';
  const rawRole = typeof row.role === 'string' ? row.role : '';
  const rawYear = typeof row.year === 'number' && Number.isInteger(row.year) ? row.year : 2025;
  if (!rawBoard.trim() && !rawAgency.trim() && !rawRole.trim()) {
    return;
  }
  const rawSubject = typeof row.subject === 'string' ? row.subject : undefined;
  const rawTopic = typeof row.topic === 'string' ? row.topic : undefined;
  const taxonomy = resolveTaxonomyKeys({
    board: rawBoard,
    agency: rawAgency,
    role: rawRole,
    year: rawYear,
    ...(rawSubject ? { subject: rawSubject } : {}),
    ...(rawTopic ? { topic: rawTopic } : {}),
  });
  if (typeof row.boardKey !== 'string' || !row.boardKey.trim()) {
    if (taxonomy.boardKey) {
      row.boardKey = taxonomy.boardKey;
    }
  }
  if (typeof row.agencyKey !== 'string' || !row.agencyKey.trim()) {
    if (taxonomy.agencyKey) {
      row.agencyKey = taxonomy.agencyKey;
    }
  }
  if (typeof row.roleKey !== 'string' || !row.roleKey.trim()) {
    if (taxonomy.roleKey) {
      row.roleKey = taxonomy.roleKey;
    }
  }
  if ((typeof row.subjectKey !== 'string' || !row.subjectKey.trim()) && taxonomy.subjectKey) {
    row.subjectKey = taxonomy.subjectKey;
  }
  if ((typeof row.topicKey !== 'string' || !row.topicKey.trim()) && taxonomy.topicKey) {
    row.topicKey = taxonomy.topicKey;
  }
}

function createGuaraDexieDatabase(
  dbName: string,
  targetVersion: number,
  options: DexieOptions,
): Dexie {
  const db = new Dexie(dbName, options);
  for (let version = 1; version <= targetVersion; version += 1) {
    const versionDef = db.version(version).stores({ ...getStoreDefinitionsForVersion(version) });
    if (version === 14) {
      versionDef.upgrade((tx) => {
        return tx
          .table<Record<string, unknown>, EntityId>('questions')
          .toCollection()
          .modify((row) => {
            backfillQuestionTaxonomyKeys(row);
          });
      });
    }
  }
  return db;
}

export class DexieIndexedDbAdapter implements StoragePort {
  private readonly dbName: string;
  private readonly clock: ClockPort;
  private readonly targetVersion: number;
  private readonly globals: IndexedDbGlobals;
  private readonly dexieOptions: DexieOptions;
  private db: Dexie | null = null;
  private readyPromise: Promise<Dexie> | null = null;

  constructor(options: DexieStorageOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_STORAGE_DB_NAME;
    this.clock = options.clock ?? SYSTEM_CLOCK;
    this.targetVersion = options.targetVersion ?? STORAGE_SCHEMA_VERSION;
    if (!Number.isInteger(this.targetVersion) || this.targetVersion < 1) {
      throw new Error(`Versão alvo do banco inválida: ${this.targetVersion}.`);
    }
    this.globals = {
      ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
      ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
    };
    this.dexieOptions = buildDexieOptions(this.globals);
  }

  private async snapshotIfUpgrading(): Promise<void> {
    const exists = await checkDatabaseExists(this.dbName, this.globals);
    if (!exists) {
      return;
    }

    const inspector = new Dexie(this.dbName, this.dexieOptions);
    try {
      await inspector.open();
      if (inspector.verno >= this.targetVersion) {
        return;
      }

      const dumpedTables: Record<string, readonly unknown[]> = {};
      for (const table of inspector.tables) {
        dumpedTables[table.name] = await table.toArray();
      }

      await writePreMigrationSnapshot(
        this.targetVersion,
        inspector.verno,
        dumpedTables,
        this.clock.nowIso(),
        this.globals,
      );
    } finally {
      inspector.close();
    }
  }

  private async initialize(): Promise<Dexie> {
    await this.snapshotIfUpgrading();
    const db = createGuaraDexieDatabase(this.dbName, this.targetVersion, this.dexieOptions);
    await db.open();

    const migrationsTable = db.table<MigrationRecord, number>('schema_migrations');
    await db.transaction('rw', migrationsTable, async () => {
      for (let version = 1; version <= this.targetVersion; version += 1) {
        const existing = await migrationsTable.get(version);
        if (!existing) {
          await migrationsTable.put(createMigrationRecord(version, this.clock.nowIso()));
        }
      }
    });

    this.db = db;
    return db;
  }

  private ensureDb(): Promise<Dexie> {
    if (!this.readyPromise) {
      this.readyPromise = this.initialize().catch((error: unknown) => {
        this.readyPromise = null;
        throw error;
      });
    }
    return this.readyPromise;
  }

  private getDomainTable(
    db: Dexie,
    collection: DomainCollectionName,
  ): Table<EntityRecord, EntityId> {
    return db.table<EntityRecord, EntityId>(collection);
  }

  async getById<T extends EntityRecord>(
    collection: string,
    accountId: AccountId,
    id: EntityId,
  ): Promise<T | null> {
    const name = assertDomainCollection(collection);
    const db = await this.ensureDb();
    const record = await this.getDomainTable(db, name).get(id);
    if (!record || record.accountId !== accountId || record.deletedAt) {
      return null;
    }
    return { ...record } as T;
  }

  async list<T extends EntityRecord>(
    collection: string,
    options: StorageQueryOptions,
  ): Promise<readonly T[]> {
    const name = assertDomainCollection(collection);
    const db = await this.ensureDb();
    const includeDeleted = options.includeDeleted === true;
    const rows = await this.getDomainTable(db, name)
      .where('accountId')
      .equals(options.accountId)
      .toArray();

    const filtered = includeDeleted ? rows : rows.filter((row) => !row.deletedAt);
    filtered.sort(compareByUpdatedAt);

    const start = options.offset ?? 0;
    const sliced =
      options.limit !== undefined
        ? filtered.slice(start, start + options.limit)
        : filtered.slice(start);
    return sliced.map((row) => ({ ...row }) as T);
  }

  private async putInsideTx<T extends EntityRecord>(
    name: DomainCollectionName,
    table: Table<EntityRecord, EntityId>,
    record: T,
  ): Promise<T> {
    if (APPEND_ONLY_COLLECTIONS.has(name)) {
      const idemKey = extractIdempotencyKey(record);
      if (idemKey) {
        const existingByKey = await table
          .where('[accountId+idempotencyKey]')
          .equals([record.accountId, idemKey])
          .first();
        if (existingByKey) {
          return { ...existingByKey } as T;
        }
      }
      const existingById = await table.get(record.id);
      if (existingById) {
        if (existingById.accountId !== record.accountId) {
          throw new Error('Operação negada: registro pertence a outra conta.');
        }
        return { ...existingById } as T;
      }
      await table.add({ ...record });
      return { ...record };
    }

    if (name === 'ai_provider_configs') {
      assertNoSecretsInProviderConfig(record);
    }

    if (name === 'ai_task_routes') {
      const taskKey = extractTaskKey(record);
      if (taskKey) {
        const existingRoute = await table
          .where('[accountId+taskKey]')
          .equals([record.accountId, taskKey])
          .first();
        if (existingRoute) {
          const merged = { ...record, id: existingRoute.id };
          await table.put(merged);
          return { ...merged };
        }
      }
    }

    if (name === 'questions') {
      const contentHash = extractContentHash(record);
      if (contentHash && table.schema.idxByName['[accountId+contentHash]']) {
        const existingByHash = await table
          .where('[accountId+contentHash]')
          .equals([record.accountId, contentHash])
          .first();
        if (existingByHash) {
          const merged = { ...record, id: existingByHash.id };
          await table.put(merged);
          return { ...merged };
        }
      }
    }

    if (name === 'question_assets') {
      const objectKey = extractObjectKey(record);
      if (objectKey && table.schema.idxByName['[accountId+objectKey]']) {
        const existingByObjectKey = await table
          .where('[accountId+objectKey]')
          .equals([record.accountId, objectKey])
          .first();
        if (existingByObjectKey) {
          const merged = { ...record, id: existingByObjectKey.id };
          await table.put(merged);
          return { ...merged };
        }
      }
    }

    if (CANONICAL_KEY_COLLECTIONS.has(name)) {
      const canonicalKey = extractCanonicalKey(record);
      if (canonicalKey && table.schema.idxByName['[accountId+canonicalKey]']) {
        const existingByCanonical = await table
          .where('[accountId+canonicalKey]')
          .equals([record.accountId, canonicalKey])
          .first();
        if (existingByCanonical) {
          const merged = { ...record, id: existingByCanonical.id };
          await table.put(merged);
          return { ...merged };
        }
      }
    }

    if (name === 'mock_exam_runs' || name === 'error_entries' || name === 'flashcards') {
      const idemKey = extractIdempotencyKey(record);
      if (idemKey && table.schema.idxByName['[accountId+idempotencyKey]']) {
        const existingByKey = await table
          .where('[accountId+idempotencyKey]')
          .equals([record.accountId, idemKey])
          .first();
        if (existingByKey && existingByKey.id !== record.id) {
          return { ...existingByKey } as T;
        }
      }
    }

    if (name === 'app_settings') {
      const settingKey = extractSettingKey(record);
      if (settingKey) {
        const existingSetting = await table
          .where('[accountId+key]')
          .equals([record.accountId, settingKey])
          .first();
        if (existingSetting) {
          const merged = { ...record, id: existingSetting.id };
          await table.put(merged);
          return { ...merged };
        }
      }
    }

    if (name === 'learning_lesson_cache') {
      const cacheKey = extractCacheKey(record);
      if (cacheKey && table.schema.idxByName['[accountId+cacheKey]']) {
        const existingByCache = await table
          .where('[accountId+cacheKey]')
          .equals([record.accountId, cacheKey])
          .first();
        if (existingByCache) {
          const merged = { ...record, id: existingByCache.id };
          await table.put(merged);
          return { ...merged } as T;
        }
      }
    }

    if (name === 'learning_progress') {
      const topicId = extractTopicId(record);
      if (topicId && table.schema.idxByName['[accountId+topicId]']) {
        const existingByTopic = await table
          .where('[accountId+topicId]')
          .equals([record.accountId, topicId])
          .first();
        if (existingByTopic) {
          const merged = { ...record, id: existingByTopic.id };
          await table.put(merged);
          return { ...merged } as T;
        }
      }
    }

    if (name === 'taxonomy_aliases') {
      const dimension = extractTaxonomyDimension(record);
      const aliasKey = extractAliasKey(record);
      if (dimension && aliasKey && table.schema.idxByName['[accountId+dimension+aliasKey]']) {
        const existingByAlias = await table
          .where('[accountId+dimension+aliasKey]')
          .equals([record.accountId, dimension, aliasKey])
          .first();
        if (existingByAlias) {
          const merged = { ...record, id: existingByAlias.id };
          await table.put(merged);
          return { ...merged } as T;
        }
      }
    }

    const existing = await table.get(record.id);
    if (existing && existing.accountId !== record.accountId) {
      throw new Error('Operação negada: registro pertence a outra conta.');
    }

    await table.put({ ...record });
    return { ...record };
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const name = assertDomainCollection(collection);
    const db = await this.ensureDb();
    const table = this.getDomainTable(db, name);
    return db.transaction('rw', table, () => this.putInsideTx(name, table, record));
  }

  async putMany<T extends EntityRecord>(
    collection: string,
    records: readonly T[],
  ): Promise<readonly T[]> {
    const name = assertDomainCollection(collection);
    const db = await this.ensureDb();
    const table = this.getDomainTable(db, name);
    return db.transaction('rw', table, async () => {
      const saved: T[] = [];
      for (const record of records) {
        saved.push(await this.putInsideTx(name, table, record));
      }
      return saved;
    });
  }

  async softDelete(
    collection: string,
    accountId: AccountId,
    id: EntityId,
    deletedAt: IsoTimestamp,
  ): Promise<void> {
    const name = assertDomainCollection(collection);
    const db = await this.ensureDb();
    const table = this.getDomainTable(db, name);
    await db.transaction('rw', table, async () => {
      const existing = await table.get(id);
      if (!existing || existing.accountId !== accountId) {
        return;
      }
      await table.put({
        ...existing,
        deletedAt,
        updatedAt: deletedAt,
        revision: existing.revision + 1,
      });
    });
  }

  async enqueueOutbox(entry: OutboxEntry): Promise<void> {
    const db = await this.ensureDb();
    const table = db.table<OutboxEntry, EntityId>('sync_outbox');
    await db.transaction('rw', table, async () => {
      const matches = await table.where('idempotencyKey').equals(entry.idempotencyKey).toArray();
      if (matches.some((item) => item.accountId === entry.accountId)) {
        return;
      }
      await table.put({ ...entry });
    });
  }

  async listPendingOutbox(accountId: AccountId, limit?: number): Promise<readonly OutboxEntry[]> {
    const db = await this.ensureDb();
    const table = db.table<OutboxEntry, EntityId>('sync_outbox');
    const pending = await table
      .where('[accountId+status]')
      .equals([accountId, 'pending'])
      .toArray();
    pending.sort((a, b) => {
      const byTime = a.createdAt.localeCompare(b.createdAt);
      return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
    });
    const sliced = limit !== undefined ? pending.slice(0, limit) : pending;
    return sliced.map((entry) => ({ ...entry }));
  }

  async markOutboxStatus(
    id: EntityId,
    status: OutboxStatus,
    updatedAt: IsoTimestamp,
  ): Promise<void> {
    const db = await this.ensureDb();
    const table = db.table<OutboxEntry, EntityId>('sync_outbox');
    await db.transaction('rw', table, async () => {
      const existing = await table.get(id);
      if (!existing) {
        return;
      }
      await table.put({
        ...existing,
        status,
        updatedAt,
      });
    });
  }

  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> {
    const db = await this.ensureDb();
    const rows = await db.table<MigrationRecord, number>('schema_migrations').toArray();
    rows.sort((a, b) => a.version - b.version);
    return rows.map((row) => ({ ...row }));
  }

  async clearAccountData(accountId: AccountId): Promise<void> {
    const db = await this.ensureDb();
    const tables = [
      ...DOMAIN_COLLECTIONS.map((name) => db.table(name)),
      db.table('sync_outbox'),
    ];
    await db.transaction('rw', tables, async () => {
      for (const table of tables) {
        await table.where('accountId').equals(accountId).delete();
      }
    });
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.readyPromise = null;
  }

  async deleteDatabase(): Promise<void> {
    await this.close();
    await deleteIndexedDatabase(this.dbName, this.globals);
  }
}

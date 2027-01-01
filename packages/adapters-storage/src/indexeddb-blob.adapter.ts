import Dexie, { type DexieOptions, type Table } from 'dexie';
import type {
  ClockPort,
  ObjectGetResult,
  ObjectMetadata,
  ObjectPutInput,
  ObjectStoragePort,
} from '@guara/core/ports';
import {
  BLOB_STORE_NAME,
  DEFAULT_BLOB_DB_NAME,
  copyUint8Array,
  validateWebpObjectPutInput,
} from './blob-validation';
import type { IndexedDbGlobals } from './migrations';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

interface BlobObjectRow {
  readonly objectKey: string;
  readonly mimeType: 'image/webp';
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly createdAt: string;
  readonly expiresAt?: string | null;
  readonly bytes: ArrayBuffer;
}

export interface IndexedDbBlobAdapterOptions extends IndexedDbGlobals {
  readonly dbName?: string;
  readonly clock?: ClockPort;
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

function rowToMetadata(row: BlobObjectRow): ObjectMetadata {
  return {
    key: row.objectKey,
    contentType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    createdAt: row.createdAt,
    ...(row.expiresAt !== undefined ? { expiresAt: row.expiresAt } : {}),
  };
}

export class IndexedDbBlobAdapter implements ObjectStoragePort {
  private readonly dbName: string;
  private readonly clock: ClockPort;
  private readonly globals: IndexedDbGlobals;
  private readonly dexieOptions: DexieOptions;
  private db: Dexie | null = null;
  private readyPromise: Promise<Dexie> | null = null;

  constructor(options: IndexedDbBlobAdapterOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_BLOB_DB_NAME;
    this.clock = options.clock ?? SYSTEM_CLOCK;
    this.globals = {
      ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
      ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
    };
    this.dexieOptions = buildDexieOptions(this.globals);
  }

  private ensureDb(): Promise<Dexie> {
    if (!this.readyPromise) {
      const db = new Dexie(this.dbName, this.dexieOptions);
      db.version(1).stores({
        [BLOB_STORE_NAME]: '&objectKey, mimeType, createdAt',
      });
      this.readyPromise = db
        .open()
        .then(() => {
          this.db = db;
          return db;
        })
        .catch((error: unknown) => {
          this.readyPromise = null;
          throw error;
        });
    }
    return this.readyPromise;
  }

  private table(db: Dexie): Table<BlobObjectRow, string> {
    return db.table<BlobObjectRow, string>(BLOB_STORE_NAME);
  }

  async put(input: ObjectPutInput): Promise<ObjectMetadata> {
    await validateWebpObjectPutInput(input);
    const db = await this.ensureDb();
    const tbl = this.table(db);

    return db.transaction('rw', tbl, async () => {
      const existing = await tbl.get(input.key);
      if (existing) {
        return rowToMetadata(existing);
      }

      const copied = copyUint8Array(input.data);
      const row: BlobObjectRow = {
        objectKey: input.key,
        mimeType: 'image/webp',
        sizeBytes: copied.byteLength,
        sha256: input.sha256,
        createdAt: this.clock.nowIso(),
        ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
        bytes: copied.buffer.slice(copied.byteOffset, copied.byteOffset + copied.byteLength) as ArrayBuffer,
      };
      await tbl.put(row);
      return rowToMetadata(row);
    });
  }

  async get(key: string): Promise<ObjectGetResult | null> {
    const db = await this.ensureDb();
    const row = await this.table(db).get(key);
    if (!row) {
      return null;
    }
    return {
      metadata: rowToMetadata(row),
      data: copyUint8Array(new Uint8Array(row.bytes)),
    };
  }

  async head(key: string): Promise<ObjectMetadata | null> {
    const db = await this.ensureDb();
    const row = await this.table(db).get(key);
    return row ? rowToMetadata(row) : null;
  }

  async delete(key: string): Promise<void> {
    const db = await this.ensureDb();
    await this.table(db).delete(key);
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
    const factory = this.globals.indexedDB ?? globalThis.indexedDB;
    if (!factory) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const req = factory.deleteDatabase(this.dbName);
      req.onsuccess = () => resolve();
      req.onerror = () =>
        reject(req.error ?? new Error(`Falha ao remover banco de blobs "${this.dbName}".`));
      req.onblocked = () => resolve();
    });
  }
}

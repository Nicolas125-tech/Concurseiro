import type { EntityRecord, IsoTimestamp, MigrationRecord } from '@guara/core/ports';
import { getStoreDefinitionsForVersion } from './schema';

const SNAPSHOT_STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'latest';

export interface PreMigrationSnapshot {
  readonly id: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly createdAt: IsoTimestamp;
  readonly tables: Readonly<Record<string, readonly unknown[]>>;
}

export interface IndexedDbGlobals {
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

export function getPreMigrationSnapshotName(targetVersion: number): string {
  if (!Number.isInteger(targetVersion) || targetVersion < 1) {
    throw new Error(`Versão alvo inválida para snapshot pré-migration: ${targetVersion}.`);
  }
  return `guara_pre_migration_v${targetVersion}`;
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeSchemaChecksum(
  version: number,
  stores: Readonly<Record<string, string>> = getStoreDefinitionsForVersion(version),
): string {
  const entries = Object.keys(stores)
    .sort()
    .map((key) => `${key}:${stores[key] ?? ''}`);
  const canonical = `v${version}|${entries.join('|')}`;
  return `${fnv1a32(canonical, 0x811c9dc5)}${fnv1a32(canonical, 0x9e3779b9)}`;
}

export function createMigrationRecord(version: number, appliedAt: IsoTimestamp): MigrationRecord {
  return {
    version,
    appliedAt,
    checksum: computeSchemaChecksum(version),
  };
}

function resolveIndexedDb(globals?: IndexedDbGlobals): IDBFactory {
  const factory = globals?.indexedDB ?? globalThis.indexedDB;
  if (!factory) {
    throw new Error('IndexedDB indisponível neste ambiente.');
  }
  return factory;
}

function openSnapshotDatabase(dbName: string, factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE_NAME)) {
        db.createObjectStore(SNAPSHOT_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error(`Falha ao abrir snapshot "${dbName}".`));
  });
}

export async function writePreMigrationSnapshot(
  targetVersion: number,
  fromVersion: number,
  tables: Readonly<Record<string, readonly unknown[]>>,
  createdAt: IsoTimestamp,
  globals?: IndexedDbGlobals,
): Promise<string> {
  const dbName = getPreMigrationSnapshotName(targetVersion);
  const factory = resolveIndexedDb(globals);
  const db = await openSnapshotDatabase(dbName, factory);

  const snapshot: PreMigrationSnapshot = {
    id: SNAPSHOT_KEY,
    fromVersion,
    toVersion: targetVersion,
    createdAt,
    tables,
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      store.put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error(`Falha ao gravar snapshot "${dbName}".`));
    });
  } finally {
    db.close();
  }

  return dbName;
}

export async function readPreMigrationSnapshot(
  targetVersion: number,
  globals?: IndexedDbGlobals,
): Promise<PreMigrationSnapshot | null> {
  const dbName = getPreMigrationSnapshotName(targetVersion);
  const factory = resolveIndexedDb(globals);
  const db = await openSnapshotDatabase(dbName, factory);

  try {
    return await new Promise<PreMigrationSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE_NAME, 'readonly');
      const store = tx.objectStore(SNAPSHOT_STORE_NAME);
      const req = store.get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        const result = req.result as PreMigrationSnapshot | undefined;
        resolve(result ?? null);
      };
      req.onerror = () =>
        reject(req.error ?? new Error(`Falha ao ler snapshot "${dbName}".`));
    });
  } finally {
    db.close();
  }
}

export function extractIdempotencyKey(record: EntityRecord): string | null {
  if (!('idempotencyKey' in record)) {
    return null;
  }
  const value = record.idempotencyKey;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractSettingKey(record: EntityRecord): string | null {
  if (!('key' in record)) {
    return null;
  }
  const value = record.key;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractTaskKey(record: EntityRecord): string | null {
  if (!('taskKey' in record)) {
    return null;
  }
  const value = record.taskKey;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractCanonicalKey(record: EntityRecord): string | null {
  if (!('canonicalKey' in record)) {
    return null;
  }
  const value = record.canonicalKey;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractContentHash(record: EntityRecord): string | null {
  if (!('contentHash' in record)) {
    return null;
  }
  const value = record.contentHash;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractObjectKey(record: EntityRecord): string | null {
  if (!('objectKey' in record)) {
    return null;
  }
  const value = record.objectKey;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractCacheKey(record: EntityRecord): string | null {
  if (!('cacheKey' in record)) {
    return null;
  }
  const value = record.cacheKey;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractTopicId(record: EntityRecord): string | null {
  if (!('topicId' in record)) {
    return null;
  }
  const value = record.topicId;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractTaxonomyDimension(record: EntityRecord): string | null {
  if (!('dimension' in record)) {
    return null;
  }
  const value = record.dimension;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function extractAliasKey(record: EntityRecord): string | null {
  if (!('aliasKey' in record)) {
    return null;
  }
  const value = record.aliasKey;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

const PROVIDER_SECRET_FIELD_REGEX =
  /^(api[_-]?key|secret|token|password|senha|authorization|bearer|credential|private[_-]?key)$/i;

export function assertNoSecretsInProviderConfig(record: EntityRecord): void {
  for (const key of Object.keys(record)) {
    if (PROVIDER_SECRET_FIELD_REGEX.test(key)) {
      throw new Error(
        `Operação negada: campo sensível "${key}" não pode ser gravado em ai_provider_configs.`,
      );
    }
  }
}

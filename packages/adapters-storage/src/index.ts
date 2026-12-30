export {
  DexieIndexedDbAdapter,
  type DexieStorageOptions,
} from './dexie-storage.adapter';
export { InMemoryStorageAdapter } from './in-memory-storage.adapter';
export {
  computeSchemaChecksum,
  createMigrationRecord,
  getPreMigrationSnapshotName,
  readPreMigrationSnapshot,
  writePreMigrationSnapshot,
  type IndexedDbGlobals,
  type PreMigrationSnapshot,
} from './migrations';
export {
  APPEND_ONLY_COLLECTIONS,
  DEFAULT_STORAGE_DB_NAME,
  DOMAIN_COLLECTIONS,
  STORAGE_SCHEMA_VERSION,
  V1_STORE_DEFINITIONS,
  assertDomainCollection,
  getStoreDefinitionsForVersion,
  type DomainCollectionName,
} from './schema';

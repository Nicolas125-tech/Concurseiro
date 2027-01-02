export {
  DexieIndexedDbAdapter,
  type DexieStorageOptions,
} from './dexie-storage.adapter';
export { InMemoryStorageAdapter } from './in-memory-storage.adapter';
export {
  LocalQuestionSearchAdapter,
  type LocalQuestionSearchAdapterOptions,
} from './local-question-search.adapter';
export {
  IndexedDbBlobAdapter,
  type IndexedDbBlobAdapterOptions,
} from './indexeddb-blob.adapter';
export { InMemoryBlobAdapter } from './in-memory-blob.adapter';
export {
  BLOB_IMAGE_MAX_BYTES,
  BLOB_OBJECT_KEY_REGEX,
  BLOB_STORE_NAME,
  DEFAULT_BLOB_DB_NAME,
} from './blob-validation';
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
  V5_STORE_DEFINITIONS,
  V6_STORE_DEFINITIONS,
  V7_STORE_DEFINITIONS,
  V8_STORE_DEFINITIONS,
  V9_STORE_DEFINITIONS,
  V10_STORE_DEFINITIONS,
  V11_STORE_DEFINITIONS,
  V12_STORE_DEFINITIONS,
  V13_STORE_DEFINITIONS,
  V14_STORE_DEFINITIONS,
  assertDomainCollection,
  getStoreDefinitionsForVersion,
  type DomainCollectionName,
} from './schema';

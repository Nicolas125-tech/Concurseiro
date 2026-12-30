export type EntityId = string;
export type AccountId = string;
export type IsoTimestamp = string;

export interface EntityRecord {
  readonly id: EntityId;
  readonly accountId: AccountId;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly deletedAt?: IsoTimestamp | null;
  readonly revision: number;
}

export interface StorageQueryOptions {
  readonly accountId: AccountId;
  readonly includeDeleted?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export type OutboxOperation = 'upsert' | 'delete';
export type OutboxStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface OutboxEntry {
  readonly id: EntityId;
  readonly accountId: AccountId;
  readonly entityType: string;
  readonly entityId: EntityId;
  readonly operation: OutboxOperation;
  readonly payloadJson: string;
  readonly idempotencyKey: string;
  readonly status: OutboxStatus;
  readonly attempts: number;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

export interface MigrationRecord {
  readonly version: number;
  readonly appliedAt: IsoTimestamp;
  readonly checksum: string;
}

export interface StoragePort {
  getById<T extends EntityRecord>(collection: string, accountId: AccountId, id: EntityId): Promise<T | null>;
  list<T extends EntityRecord>(collection: string, options: StorageQueryOptions): Promise<readonly T[]>;
  put<T extends EntityRecord>(collection: string, record: T): Promise<T>;
  putMany<T extends EntityRecord>(collection: string, records: readonly T[]): Promise<readonly T[]>;
  softDelete(collection: string, accountId: AccountId, id: EntityId, deletedAt: IsoTimestamp): Promise<void>;
  enqueueOutbox(entry: OutboxEntry): Promise<void>;
  listPendingOutbox(accountId: AccountId, limit?: number): Promise<readonly OutboxEntry[]>;
  markOutboxStatus(id: EntityId, status: OutboxStatus, updatedAt: IsoTimestamp): Promise<void>;
  getAppliedMigrations(): Promise<readonly MigrationRecord[]>;
  clearAccountData(accountId: AccountId): Promise<void>;
  close(): Promise<void>;
}

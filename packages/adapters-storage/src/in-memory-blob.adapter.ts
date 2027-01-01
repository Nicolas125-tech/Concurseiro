import type { ClockPort } from '@guara/core/ports';
import type {
  ObjectGetResult,
  ObjectMetadata,
  ObjectPutInput,
  ObjectStoragePort,
} from '@guara/core/ports';
import { copyUint8Array, validateWebpObjectPutInput } from './blob-validation';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

interface StoredBlobEntry {
  readonly metadata: ObjectMetadata;
  readonly data: Uint8Array;
}

export class InMemoryBlobAdapter implements ObjectStoragePort {
  private readonly store = new Map<string, StoredBlobEntry>();
  private readonly clock: ClockPort;

  constructor(options: { readonly clock?: ClockPort } = {}) {
    this.clock = options.clock ?? SYSTEM_CLOCK;
  }

  async put(input: ObjectPutInput): Promise<ObjectMetadata> {
    await validateWebpObjectPutInput(input);
    const existing = this.store.get(input.key);
    if (existing) {
      return { ...existing.metadata };
    }

    const metadata: ObjectMetadata = {
      key: input.key,
      contentType: 'image/webp',
      sizeBytes: input.data.byteLength,
      sha256: input.sha256,
      createdAt: this.clock.nowIso(),
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    };

    this.store.set(input.key, {
      metadata,
      data: copyUint8Array(input.data),
    });

    return { ...metadata };
  }

  async get(key: string): Promise<ObjectGetResult | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    return {
      metadata: { ...entry.metadata },
      data: copyUint8Array(entry.data),
    };
  }

  async head(key: string): Promise<ObjectMetadata | null> {
    const entry = this.store.get(key);
    return entry ? { ...entry.metadata } : null;
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

export interface ObjectMetadata {
  readonly key: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly createdAt: string;
  readonly expiresAt?: string | null;
}

export interface ObjectPutInput {
  readonly key: string;
  readonly contentType: string;
  readonly data: Uint8Array;
  readonly sha256: string;
  readonly expiresAt?: string | null;
}

export interface ObjectGetResult {
  readonly metadata: ObjectMetadata;
  readonly data: Uint8Array;
}

export interface PresignedUrlResult {
  readonly url: string;
  readonly expiresAt: string;
}

export interface ObjectStoragePort {
  put(input: ObjectPutInput): Promise<ObjectMetadata>;
  get(key: string): Promise<ObjectGetResult | null>;
  head(key: string): Promise<ObjectMetadata | null>;
  delete(key: string): Promise<void>;
  getPresignedUploadUrl?(key: string, contentType: string, ttlSeconds: number): Promise<PresignedUrlResult>;
  getPresignedDownloadUrl?(key: string, ttlSeconds: number): Promise<PresignedUrlResult>;
}

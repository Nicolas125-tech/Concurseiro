import type { ObjectPutInput } from '@guara/core/ports';

export const BLOB_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const BLOB_OBJECT_KEY_REGEX = /^[a-f0-9]{64}\.webp$/;
export const BLOB_SHA256_REGEX = /^[a-f0-9]{64}$/;
export const DEFAULT_BLOB_DB_NAME = 'guara_blob_objects_db';
export const BLOB_STORE_NAME = 'blob_objects';

async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return null;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function validateWebpObjectPutInput(input: ObjectPutInput): Promise<void> {
  if (input.contentType !== 'image/webp') {
    throw new Error('Somente blobs image/webp são aceitos no ObjectStoragePort.');
  }
  if (!BLOB_SHA256_REGEX.test(input.sha256)) {
    throw new Error('Digest sha256 inválido para armazenamento de imagem.');
  }
  if (!BLOB_OBJECT_KEY_REGEX.test(input.key) || input.key !== `${input.sha256}.webp`) {
    throw new Error('Chave de objeto inválida. Use o formato content-addressed <sha256>.webp.');
  }
  if (input.data.byteLength === 0) {
    throw new Error('O blob de imagem não pode estar vazio.');
  }
  if (input.data.byteLength > BLOB_IMAGE_MAX_BYTES) {
    throw new Error('A imagem excede o limite máximo de 2 MB.');
  }
  const computed = await computeBytesSha256Hex(input.data);
  if (computed !== null && computed !== input.sha256) {
    throw new Error('Integridade falhou: o sha256 informado não corresponde ao conteúdo da imagem.');
  }
}

export function copyUint8Array(data: Uint8Array): Uint8Array {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy;
}

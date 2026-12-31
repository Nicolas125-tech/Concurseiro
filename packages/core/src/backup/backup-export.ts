import type {
  GuaraBackupData,
  GuaraBackupEnvelope,
} from '../settings/local-settings.types';
import {
  canonicalizeJson,
  sha256Hex,
  stripSecretKeysDeep,
} from './backup-crypto';

export interface ExportBackupInput {
  readonly data: GuaraBackupData;
  readonly exportedAt?: string;
}

export async function exportBackupEnvelope(
  input: ExportBackupInput,
): Promise<GuaraBackupEnvelope> {
  const sanitizedData = stripSecretKeysDeep(input.data);
  const checksumSha256 = await sha256Hex(canonicalizeJson(sanitizedData));
  return {
    format: 'guara-backup',
    schemaVersion: 1,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    accountScope: 'local',
    checksumSha256,
    data: sanitizedData,
  };
}

export async function verifyBackupChecksum(
  envelope: GuaraBackupEnvelope,
): Promise<boolean> {
  if (typeof envelope.checksumSha256 !== 'string') {
    return false;
  }
  const expected = await sha256Hex(canonicalizeJson(envelope.data));
  return expected === envelope.checksumSha256.toLowerCase();
}

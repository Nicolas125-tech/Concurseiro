import { describe, expect, it } from 'vitest';
import { exportBackupEnvelope } from '@guara/core';
import { BackupEnvelopeSchema } from './backup.schema';

describe('backup compatibility with question-bank (C-08)', () => {
  it('exporta envelope JSON v1 sem incluir blobs binários ou chaves de imagem', async () => {
    const envelope = await exportBackupEnvelope({
      exportedAt: '2026-12-31T23:00:00.000Z',
      data: {
        profile: {
          displayName: 'Maria',
          timezone: 'America/Sao_Paulo',
          updatedAt: '2026-12-31T23:00:00.000Z',
        },
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [],
      },
    });

    const parsed = BackupEnvelopeSchema.safeParse(envelope);
    expect(parsed.success).toBe(true);
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('image/webp');
    expect(serialized).not.toContain('blob_objects');
  });
});

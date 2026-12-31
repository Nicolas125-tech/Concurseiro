import { describe, expect, it } from 'vitest';
import {
  exportBackupEnvelope,
  verifyBackupChecksum,
} from './backup-export';

const NOW = '2026-12-31T14:30:00.000Z';

describe('backup-export', () => {
  it('gera envelope guara-backup com checksum SHA-256 verificável', async () => {
    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: {
        profile: {
          displayName: 'Julia',
          timezone: 'America/Sao_Paulo',
          updatedAt: NOW,
        },
        examProfiles: [],
        sessionLogs: [
          {
            id: 'sess-1',
            accountId: 'local',
            createdAt: NOW,
            updatedAt: NOW,
            deletedAt: null,
            revision: 1,
            startedAt: NOW,
            idempotencyKey: 'quick-log:sess-1',
            totalQuestions: 20,
            correctQuestions: 15,
            subjectQuery: 'portugues',
          },
        ],
        xpEvents: [],
      },
    });

    expect(envelope.format).toBe('guara-backup');
    expect(envelope.schemaVersion).toBe(1);
    expect(envelope.accountScope).toBe('local');
    expect(envelope.exportedAt).toBe(NOW);
    expect(envelope.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await verifyBackupChecksum(envelope)).toBe(true);
  });

  it('remove campos secretos passados acidentalmente sem afetar idempotencyKey', async () => {
    const dirtyData = {
      profile: {
        displayName: 'Ana',
        timezone: 'America/Sao_Paulo',
        updatedAt: NOW,
        apiKey: 'secret-api-key',
        token: 'secret-token',
      },
      examProfiles: [
        {
          id: 'exam-1',
          accountId: 'local',
          createdAt: NOW,
          updatedAt: NOW,
          deletedAt: null,
          revision: 1,
          name: 'TRF',
          category: 'Tribunais',
          questionFormat: 'a-e',
          targetExam: 'Analista Judiciário',
          level: 'superior',
          aiGuidelines: '',
          radarArea: 'Tribunais',
          radarKeywords: ['trf'],
          status: 'active',
          secret: 'nope',
          password: 'nope',
          recoveryCode: 'nope',
          authorization: 'Bearer nope',
        },
      ],
      sessionLogs: [
        {
          id: 'sess-1',
          accountId: 'local',
          createdAt: NOW,
          updatedAt: NOW,
          deletedAt: null,
          revision: 1,
          startedAt: NOW,
          idempotencyKey: 'quick-log:sess-1',
          totalQuestions: 10,
          correctQuestions: 8,
          subjectQuery: 'constitucional',
        },
      ],
      xpEvents: [],
    };

    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: dirtyData as unknown as Parameters<typeof exportBackupEnvelope>[0]['data'],
    });

    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('secret-api-key');
    expect(serialized).not.toContain('secret-token');
    expect(serialized).not.toContain('"secret"');
    expect(serialized).not.toContain('"password"');
    expect(serialized).not.toContain('recoveryCode');
    expect(serialized).not.toContain('authorization');
    expect(serialized).toContain('quick-log:sess-1');
    expect(await verifyBackupChecksum(envelope)).toBe(true);
  });

  it('falha verificação quando dados são adulterados após exportação', async () => {
    const envelope = await exportBackupEnvelope({
      exportedAt: NOW,
      data: {
        profile: {
          displayName: 'Original',
          timezone: 'America/Sao_Paulo',
          updatedAt: NOW,
        },
        examProfiles: [],
        sessionLogs: [],
        xpEvents: [],
      },
    });

    const tampered = {
      ...envelope,
      data: {
        ...envelope.data,
        profile: {
          displayName: 'Adulterado',
          timezone: 'America/Sao_Paulo',
          updatedAt: NOW,
        },
      },
    };

    expect(await verifyBackupChecksum(tampered)).toBe(false);
  });
});

import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityRecord, OutboxEntry, StoragePort } from '@guara/core/ports';
import {
  DexieIndexedDbAdapter,
  InMemoryStorageAdapter,
  STORAGE_SCHEMA_VERSION,
  V12_STORE_DEFINITIONS,
  V13_STORE_DEFINITIONS,
  V14_STORE_DEFINITIONS,
  getPreMigrationSnapshotName,
  readPreMigrationSnapshot,
} from './index';

interface SessionLogRecord extends EntityRecord {
  readonly startedAt: string;
  readonly idempotencyKey: string;
  readonly totalQuestions: number;
  readonly correctQuestions: number;
  readonly subjectQuery: string;
  readonly board?: string;
}

interface XpEventRecord extends EntityRecord {
  readonly idempotencyKey: string;
  readonly points: number;
  readonly reason: string;
}

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

interface ActivityRecord extends EntityRecord {
  readonly title: string;
  readonly status: 'active' | 'done' | 'error';
}

interface AiProviderMetaRecord extends EntityRecord {
  readonly name: string;
  readonly kind: string;
  readonly baseUrl: string;
  readonly models: readonly string[];
  readonly enabled: boolean;
  readonly hasSecret: boolean;
  readonly persistSecretOptIn: boolean;
  readonly timeoutMs: number;
}

interface AiTaskRouteRecord extends EntityRecord {
  readonly taskKey: string;
  readonly primaryProviderId: string;
  readonly primaryModel: string;
  readonly fallbackChain: readonly { readonly providerId: string; readonly model: string }[];
}

const BASE_TIME = '2026-12-30T20:00:00.000Z';
const LATER_TIME = '2026-12-30T20:05:00.000Z';

function makeSubject(id: string, accountId: string, updatedAt = BASE_TIME): EntityRecord {
  return {
    id,
    accountId,
    createdAt: BASE_TIME,
    updatedAt,
    deletedAt: null,
    revision: 1,
  };
}

function makeOutbox(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    id: overrides.id ?? 'out-1',
    accountId: overrides.accountId ?? 'local',
    entityType: overrides.entityType ?? 'session_logs',
    entityId: overrides.entityId ?? 'sess-1',
    operation: overrides.operation ?? 'upsert',
    payloadJson: overrides.payloadJson ?? '{}',
    idempotencyKey: overrides.idempotencyKey ?? 'idem-out-1',
    status: overrides.status ?? 'pending',
    attempts: overrides.attempts ?? 0,
    createdAt: overrides.createdAt ?? BASE_TIME,
    updatedAt: overrides.updatedAt ?? BASE_TIME,
  };
}

function runStorageContractSuite(
  adapterName: string,
  createAdapter: () => { readonly adapter: StoragePort; readonly cleanup: () => Promise<void> },
) {
  describe(`StoragePort contract (${adapterName})`, () => {
    const cleanups: Array<() => Promise<void>> = [];

    afterEach(async () => {
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        if (fn) {
          await fn();
        }
      }
    });

    function setup() {
      const created = createAdapter();
      cleanups.push(created.cleanup);
      return created.adapter;
    }

    it('registra migration v1 com checksum e data de aplicação', async () => {
      const storage = setup();
      const migrations = await storage.getAppliedMigrations();
      expect(migrations.length).toBeGreaterThanOrEqual(1);
      const v1 = migrations.find((m) => m.version === STORAGE_SCHEMA_VERSION);
      expect(v1).toBeDefined();
      expect(v1?.checksum.length).toBeGreaterThan(0);
      expect(v1?.appliedAt.length).toBeGreaterThan(0);
    });

    it('executa CRUD e paginação com isolamento estrito por accountId', async () => {
      const storage = setup();
      await storage.put('subjects', makeSubject('s-1', 'local', '2026-12-30T19:00:00.000Z'));
      await storage.putMany('subjects', [
        makeSubject('s-2', 'local', '2026-12-30T19:01:00.000Z'),
        makeSubject('s-3', 'local', '2026-12-30T19:02:00.000Z'),
        makeSubject('s-4', 'other-account', '2026-12-30T19:03:00.000Z'),
      ]);

      expect(await storage.getById('subjects', 'local', 's-4')).toBeNull();
      expect(await storage.getById('subjects', 'other-account', 's-1')).toBeNull();

      const localAll = await storage.list('subjects', { accountId: 'local' });
      expect(localAll.map((item) => item.id)).toEqual(['s-1', 's-2', 's-3']);

      const localPage = await storage.list('subjects', {
        accountId: 'local',
        offset: 1,
        limit: 1,
      });
      expect(localPage.map((item) => item.id)).toEqual(['s-2']);

      const otherAll = await storage.list('subjects', { accountId: 'other-account' });
      expect(otherAll.map((item) => item.id)).toEqual(['s-4']);
    });

    it('aplica soft-delete tombstone e incrementa revision sem apagar fisicamente', async () => {
      const storage = setup();
      await storage.put('subjects', makeSubject('s-del', 'local', BASE_TIME));
      await storage.softDelete('subjects', 'other-account', 's-del', LATER_TIME);
      expect(await storage.getById('subjects', 'local', 's-del')).not.toBeNull();

      await storage.softDelete('subjects', 'local', 's-del', LATER_TIME);
      expect(await storage.getById('subjects', 'local', 's-del')).toBeNull();
      expect(await storage.list('subjects', { accountId: 'local' })).toHaveLength(0);

      const withDeleted = await storage.list('subjects', {
        accountId: 'local',
        includeDeleted: true,
      });
      expect(withDeleted).toHaveLength(1);
      expect(withDeleted[0]?.deletedAt).toBe(LATER_TIME);
      expect(withDeleted[0]?.updatedAt).toBe(LATER_TIME);
      expect(withDeleted[0]?.revision).toBe(2);
    });

    it('garante append-only e idempotência em session_logs e xp_events', async () => {
      const storage = setup();
      const firstLog: SessionLogRecord = {
        id: 'sess-1',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        deletedAt: null,
        revision: 1,
        startedAt: BASE_TIME,
        idempotencyKey: 'log-idem-1',
        totalQuestions: 30,
        correctQuestions: 22,
        subjectQuery: 'adm',
        board: 'cebraspe',
      };
      const duplicateLog: SessionLogRecord = {
        ...firstLog,
        id: 'sess-2',
        totalQuestions: 99,
        correctQuestions: 99,
      };

      const saved1 = await storage.put('session_logs', firstLog);
      const saved2 = await storage.put('session_logs', duplicateLog);
      expect(saved2.id).toBe(saved1.id);
      expect(saved2.totalQuestions).toBe(30);

      const logs = await storage.list<SessionLogRecord>('session_logs', { accountId: 'local' });
      expect(logs).toHaveLength(1);

      const firstXp: XpEventRecord = {
        id: 'xp-1',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        deletedAt: null,
        revision: 1,
        idempotencyKey: 'xp-idem-1',
        points: 220,
        reason: 'quick-log',
      };
      const duplicateXp: XpEventRecord = {
        ...firstXp,
        id: 'xp-2',
        points: 999,
      };

      await storage.put('xp_events', firstXp);
      const xpAfterDup = await storage.put('xp_events', duplicateXp);
      expect(xpAfterDup.id).toBe('xp-1');
      expect(xpAfterDup.points).toBe(220);
      expect(await storage.list('xp_events', { accountId: 'local' })).toHaveLength(1);
    });

    it('isola idempotencyKey por accountId em session_logs e xp_events sem vazamento cruzado', async () => {
      const storage = setup();
      const sharedLogKey = 'shared-log-idem';
      const localLog: SessionLogRecord = {
        id: 'sess-local',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        deletedAt: null,
        revision: 1,
        startedAt: BASE_TIME,
        idempotencyKey: sharedLogKey,
        totalQuestions: 30,
        correctQuestions: 22,
        subjectQuery: 'adm',
      };
      const acc2Log: SessionLogRecord = {
        ...localLog,
        id: 'sess-acc-2',
        accountId: 'acc-2',
        totalQuestions: 15,
        correctQuestions: 12,
        subjectQuery: 'const',
      };
      const acc2DuplicateLog: SessionLogRecord = {
        ...acc2Log,
        id: 'sess-acc-2-dup',
        totalQuestions: 99,
      };

      const savedLocalLog = await storage.put('session_logs', localLog);
      const savedAcc2Log = await storage.put('session_logs', acc2Log);
      const savedAcc2DupLog = await storage.put('session_logs', acc2DuplicateLog);

      expect(savedLocalLog.id).toBe('sess-local');
      expect(savedAcc2Log.id).toBe('sess-acc-2');
      expect(savedAcc2Log.accountId).toBe('acc-2');
      expect(savedAcc2Log.totalQuestions).toBe(15);
      expect(savedAcc2DupLog.id).toBe('sess-acc-2');
      expect(savedAcc2DupLog.totalQuestions).toBe(15);

      const localLogs = await storage.list<SessionLogRecord>('session_logs', { accountId: 'local' });
      const acc2Logs = await storage.list<SessionLogRecord>('session_logs', { accountId: 'acc-2' });
      expect(localLogs.map((item) => item.id)).toEqual(['sess-local']);
      expect(acc2Logs.map((item) => item.id)).toEqual(['sess-acc-2']);

      const sharedXpKey = 'shared-xp-idem';
      const localXp: XpEventRecord = {
        id: 'xp-local',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        deletedAt: null,
        revision: 1,
        idempotencyKey: sharedXpKey,
        points: 220,
        reason: 'quick-log',
      };
      const acc2Xp: XpEventRecord = {
        ...localXp,
        id: 'xp-acc-2',
        accountId: 'acc-2',
        points: 120,
      };
      const acc2DuplicateXp: XpEventRecord = {
        ...acc2Xp,
        id: 'xp-acc-2-dup',
        points: 999,
      };

      const savedLocalXp = await storage.put('xp_events', localXp);
      const savedAcc2Xp = await storage.put('xp_events', acc2Xp);
      const savedAcc2DupXp = await storage.put('xp_events', acc2DuplicateXp);

      expect(savedLocalXp.id).toBe('xp-local');
      expect(savedAcc2Xp.id).toBe('xp-acc-2');
      expect(savedAcc2Xp.accountId).toBe('acc-2');
      expect(savedAcc2Xp.points).toBe(120);
      expect(savedAcc2DupXp.id).toBe('xp-acc-2');
      expect(savedAcc2DupXp.points).toBe(120);

      const localXps = await storage.list<XpEventRecord>('xp_events', { accountId: 'local' });
      const acc2Xps = await storage.list<XpEventRecord>('xp_events', { accountId: 'acc-2' });
      expect(localXps.map((item) => item.id)).toEqual(['xp-local']);
      expect(acc2Xps.map((item) => item.id)).toEqual(['xp-acc-2']);
    });

    it('mantém unicidade [accountId+key] em app_settings e armazena activities', async () => {
      const storage = setup();
      const setting1: AppSettingRecord = {
        id: 'set-1',
        accountId: 'local',
        key: 'local_mode_accepted',
        value: 'true',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        revision: 1,
      };
      const settingOtherAccount: AppSettingRecord = {
        id: 'set-2',
        accountId: 'acc-2',
        key: 'local_mode_accepted',
        value: 'false',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        revision: 1,
      };
      await storage.put('app_settings', setting1);
      await storage.put('app_settings', settingOtherAccount);
      const updatedSetting: AppSettingRecord = {
        ...setting1,
        id: 'set-1-replacement',
        value: 'updated',
        updatedAt: LATER_TIME,
        revision: 2,
      };
      await storage.put('app_settings', updatedSetting);

      const localSettings = await storage.list<AppSettingRecord>('app_settings', {
        accountId: 'local',
      });
      expect(localSettings).toHaveLength(1);
      expect(localSettings[0]?.value).toBe('updated');

      const activity: ActivityRecord = {
        id: 'act-1',
        accountId: 'local',
        title: 'Leitura de edital',
        status: 'active',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        revision: 1,
      };
      await storage.put('activities', activity);
      const activities = await storage.list<ActivityRecord>('activities', { accountId: 'local' });
      expect(activities).toHaveLength(1);
      expect(activities[0]?.status).toBe('active');
    });

    it('enfileira sync_outbox de forma idempotente e atualiza status', async () => {
      const storage = setup();
      await storage.enqueueOutbox(makeOutbox({ id: 'out-1', idempotencyKey: 'k-1' }));
      await storage.enqueueOutbox(makeOutbox({ id: 'out-dup', idempotencyKey: 'k-1' }));
      await storage.enqueueOutbox(
        makeOutbox({ id: 'out-2', idempotencyKey: 'k-2', createdAt: LATER_TIME }),
      );
      await storage.enqueueOutbox(
        makeOutbox({ id: 'out-other', accountId: 'acc-2', idempotencyKey: 'k-3' }),
      );

      const pending = await storage.listPendingOutbox('local');
      expect(pending.map((item) => item.id)).toEqual(['out-1', 'out-2']);

      const limited = await storage.listPendingOutbox('local', 1);
      expect(limited.map((item) => item.id)).toEqual(['out-1']);

      await storage.markOutboxStatus('out-1', 'synced', LATER_TIME);
      const pendingAfter = await storage.listPendingOutbox('local');
      expect(pendingAfter.map((item) => item.id)).toEqual(['out-2']);
    });

    it('rejeita coleção desconhecida com erro explícito', async () => {
      const storage = setup();
      await expect(storage.list('colecao_inexistente', { accountId: 'local' })).rejects.toThrow(
        /desconhecida|não suportada/i,
      );
    });

    it('limpa somente dados da conta alvo em clearAccountData preservando migrations', async () => {
      const storage = setup();
      await storage.put('subjects', makeSubject('s-local', 'local'));
      await storage.put('subjects', makeSubject('s-other', 'acc-2'));
      await storage.enqueueOutbox(makeOutbox({ id: 'out-l', accountId: 'local', idempotencyKey: 'kl' }));
      await storage.enqueueOutbox(makeOutbox({ id: 'out-o', accountId: 'acc-2', idempotencyKey: 'ko' }));

      await storage.clearAccountData('local');

      expect(await storage.list('subjects', { accountId: 'local' })).toHaveLength(0);
      expect(await storage.listPendingOutbox('local')).toHaveLength(0);
      expect(await storage.list('subjects', { accountId: 'acc-2' })).toHaveLength(1);
      expect(await storage.listPendingOutbox('acc-2')).toHaveLength(1);
      expect(await storage.getAppliedMigrations()).toHaveLength(STORAGE_SCHEMA_VERSION);
    });

    it('isola ai_task_routes por [accountId+taskKey] e bloqueia segredos em ai_provider_configs', async () => {
      const storage = setup();
      const routeA: AiTaskRouteRecord = {
        id: 'route-a-1',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        revision: 1,
        taskKey: 'learn_micro_lesson',
        primaryProviderId: 'prov-1',
        primaryModel: 'llama3.2',
        fallbackChain: [],
      };
      const routeB: AiTaskRouteRecord = {
        ...routeA,
        id: 'route-b-1',
        accountId: 'acc-2',
        primaryProviderId: 'prov-2',
        primaryModel: 'gpt-4o-mini',
      };
      const routeAUpdate: AiTaskRouteRecord = {
        ...routeA,
        id: 'route-a-new-id',
        primaryProviderId: 'prov-3',
        primaryModel: 'qwen2.5',
        updatedAt: LATER_TIME,
        revision: 2,
      };

      await storage.put('ai_task_routes', routeA);
      await storage.put('ai_task_routes', routeB);
      await storage.put('ai_task_routes', routeAUpdate);

      const localRoutes = await storage.list<AiTaskRouteRecord>('ai_task_routes', {
        accountId: 'local',
      });
      const acc2Routes = await storage.list<AiTaskRouteRecord>('ai_task_routes', {
        accountId: 'acc-2',
      });
      expect(localRoutes).toHaveLength(1);
      expect(localRoutes[0]?.primaryProviderId).toBe('prov-3');
      expect(acc2Routes).toHaveLength(1);
      expect(acc2Routes[0]?.primaryProviderId).toBe('prov-2');

      const validProvider: AiProviderMetaRecord = {
        id: 'prov-1',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        revision: 1,
        name: 'Ollama Local',
        kind: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        models: ['llama3.2'],
        enabled: true,
        hasSecret: false,
        persistSecretOptIn: false,
        timeoutMs: 30_000,
      };
      await storage.put('ai_provider_configs', validProvider);
      expect(await storage.list('ai_provider_configs', { accountId: 'local' })).toHaveLength(1);

      const leakedProvider = {
        ...validProvider,
        id: 'prov-bad',
        apiKey: 'sk-never-persist',
      };
      await expect(storage.put('ai_provider_configs', leakedProvider)).rejects.toThrow(
        /segredo|sensível|apiKey/i,
      );
    });
    it('isola questões por [accountId+canonicalKey] e marca pacote removível', async () => {
      const storage = setup();
      const qLocal = {
        id: 'q-1',
        accountId: 'local',
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        revision: 1,
        canonicalKey: 'starter-public-v1:q1',
        sourcePackId: 'starter-public-v1',
        isRemovable: true,
        area: 'tribunais',
      };
      const qOtherAccount = {
        ...qLocal,
        id: 'q-2',
        accountId: 'acc-2',
      };
      const qLocalDup = {
        ...qLocal,
        id: 'q-3',
        updatedAt: LATER_TIME,
        revision: 2,
      };

      await storage.put('questions', qLocal);
      await storage.put('questions', qOtherAccount);
      const savedDup = await storage.put('questions', qLocalDup);

      expect(savedDup.id).toBe('q-1');
      const localRows = await storage.list('questions', { accountId: 'local' });
      const acc2Rows = await storage.list('questions', { accountId: 'acc-2' });
      expect(localRows).toHaveLength(1);
      expect(acc2Rows).toHaveLength(1);
      expect((localRows[0] as typeof qLocal | undefined)?.isRemovable).toBe(true);
      expect((localRows[0] as typeof qLocal | undefined)?.sourcePackId).toBe('starter-public-v1');
    });

    it('isola subjects, topics e exam_topic_links por [accountId+canonicalKey]', async () => {
      const storage = setup();

      const subjLocal = {
        ...makeSubject('subj-1', 'local'),
        canonicalKey: 'direito-administrativo',
        name: 'Direito Administrativo',
      };
      const subjOther = {
        ...subjLocal,
        id: 'subj-2',
        accountId: 'acc-2',
      };
      const subjDup = {
        ...subjLocal,
        id: 'subj-3',
        updatedAt: LATER_TIME,
        revision: 2,
      };
      await storage.put('subjects', subjLocal);
      await storage.put('subjects', subjOther);
      const savedSubjDup = await storage.put('subjects', subjDup);
      expect(savedSubjDup.id).toBe('subj-1');
      expect(await storage.list('subjects', { accountId: 'local' })).toHaveLength(1);
      expect(await storage.list('subjects', { accountId: 'acc-2' })).toHaveLength(1);

      const topicLocal = {
        ...makeSubject('top-1', 'local'),
        subjectId: 'subj-1',
        canonicalKey: 'direito-administrativo:atos-administrativos',
        name: 'Atos Administrativos',
      };
      const topicOther = { ...topicLocal, id: 'top-2', accountId: 'acc-2', subjectId: 'subj-2' };
      const topicDup = { ...topicLocal, id: 'top-3', updatedAt: LATER_TIME, revision: 2 };
      await storage.put('topics', topicLocal);
      await storage.put('topics', topicOther);
      expect((await storage.put('topics', topicDup)).id).toBe('top-1');
      expect(await storage.list('topics', { accountId: 'local' })).toHaveLength(1);
      expect(await storage.list('topics', { accountId: 'acc-2' })).toHaveLength(1);

      const linkLocal = {
        ...makeSubject('lnk-1', 'local'),
        examProfileId: 'exam-1',
        subjectId: 'subj-1',
        topicId: 'top-1',
        canonicalKey: 'exam-1:direito-administrativo:atos-administrativos',
        weight: 'high',
        decoupled: false,
      };
      const linkOther = { ...linkLocal, id: 'lnk-2', accountId: 'acc-2' };
      const linkDup = { ...linkLocal, id: 'lnk-3', weight: 'low', updatedAt: LATER_TIME, revision: 2 };
      await storage.put('exam_topic_links', linkLocal);
      await storage.put('exam_topic_links', linkOther);
      const savedLinkDup = await storage.put('exam_topic_links', linkDup);
      expect(savedLinkDup.id).toBe('lnk-1');
      expect((savedLinkDup as typeof linkDup).weight).toBe('low');
      expect(await storage.list('exam_topic_links', { accountId: 'local' })).toHaveLength(1);
      expect(await storage.list('exam_topic_links', { accountId: 'acc-2' })).toHaveLength(1);
    });

    it('isola questions por [accountId+contentHash] e question_assets por [accountId+objectKey]', async () => {
      const storage = setup();
      await storage.put('exam_packages', {
        ...makeSubject('pkg-local', 'local'),
        title: 'TRF-3 2025',
        board: 'FGV',
        year: 2025,
        agency: 'TRF-3',
        role: 'Analista',
        level: 'superior',
        format: 'multiple_choice_4',
        source: 'pdf_import',
        enabled: true,
        isRemovable: true,
        questionCount: 1,
      });
      await storage.put('shared_passages', {
        ...makeSubject('pas-local', 'local'),
        examPackageId: 'pkg-local',
        title: 'Texto I',
        content: 'Texto de apoio',
        assetIds: [],
      });

      const hash = 'b'.repeat(64);
      const qLocal = {
        ...makeSubject('q-hash-1', 'local'),
        examPackageId: 'pkg-local',
        statement: 'Enunciado real',
        alternatives: [],
        answerStatus: 'valid',
        board: 'FGV',
        year: 2025,
        agency: 'TRF-3',
        role: 'Analista',
        assetIds: [],
        contentHash: hash,
        origin: 'real_exam',
      };
      const qAcc2 = { ...qLocal, id: 'q-hash-2', accountId: 'acc-2' };
      const qLocalDup = { ...qLocal, id: 'q-hash-3', updatedAt: LATER_TIME, revision: 2 };

      await storage.put('questions', qLocal);
      await storage.put('questions', qAcc2);
      const savedDup = await storage.put('questions', qLocalDup);
      expect(savedDup.id).toBe('q-hash-1');
      expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(1);
      expect(await storage.list('questions', { accountId: 'acc-2' })).toHaveLength(1);

      const objectKey = `${'c'.repeat(64)}.webp`;
      const assetLocal = {
        ...makeSubject('ast-1', 'local'),
        objectKey,
        mimeType: 'image/webp',
        byteSize: 1024,
        width: 300,
        height: 200,
        altText: 'Figura 1',
      };
      const assetAcc2 = { ...assetLocal, id: 'ast-2', accountId: 'acc-2' };
      const assetLocalDup = { ...assetLocal, id: 'ast-3', updatedAt: LATER_TIME, revision: 2 };

      await storage.put('question_assets', assetLocal);
      await storage.put('question_assets', assetAcc2);
      expect((await storage.put('question_assets', assetLocalDup)).id).toBe('ast-1');
      expect(await storage.list('question_assets', { accountId: 'local' })).toHaveLength(1);
      expect(await storage.list('question_assets', { accountId: 'acc-2' })).toHaveLength(1);
    });

    it('isola study_blocks por accountId e examProfileId com suporte a soft-delete', async () => {
      const storage = setup();
      const baseBlock = {
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME,
        deletedAt: null,
        revision: 1,
        subjectId: 'subj-1',
        title: 'Direito Administrativo: Atos',
        plannedDate: '2026-12-31',
        plannedMinutes: 60,
        weight: 'high',
        status: 'pending',
        source: 'generated_auto',
        orderIndex: 0,
      };
      await storage.put('study_blocks', {
        ...baseBlock,
        id: 'blk-local-trf',
        accountId: 'local',
        examProfileId: 'trf',
      });
      await storage.put('study_blocks', {
        ...baseBlock,
        id: 'blk-local-tse',
        accountId: 'local',
        examProfileId: 'tse',
      });
      await storage.put('study_blocks', {
        ...baseBlock,
        id: 'blk-acc2-trf',
        accountId: 'acc-2',
        examProfileId: 'trf',
      });

      const localRows = await storage.list('study_blocks', { accountId: 'local' });
      const acc2Rows = await storage.list('study_blocks', { accountId: 'acc-2' });
      expect(localRows.map((item) => item.id).sort()).toEqual(['blk-local-trf', 'blk-local-tse']);
      expect(acc2Rows.map((item) => item.id)).toEqual(['blk-acc2-trf']);

      await storage.softDelete('study_blocks', 'local', 'blk-local-tse', LATER_TIME);
      expect(await storage.getById('study_blocks', 'local', 'blk-local-tse')).toBeNull();
      expect(await storage.list('study_blocks', { accountId: 'local' })).toHaveLength(1);
    });

    it('isola learning_lesson_cache (&[accountId+cacheKey]) e learning_progress (&[accountId+topicId]) por accountId', async () => {
      const storage = setup();
      const l1 = await storage.put('learning_lesson_cache', {
        ...makeSubject('l-cache-1', 'local'),
        subjectId: 'subj-adm',
        topicId: 'top-limpe',
        kind: 'core',
        title: 'LIMPE',
        estimatedMinutes: 4,
        cacheKey: 'core:adm:limpe',
        cards: [],
        exercises: [],
      });
      const l1Dup = await storage.put('learning_lesson_cache', {
        ...makeSubject('l-cache-2', 'local', LATER_TIME),
        subjectId: 'subj-adm',
        topicId: 'top-limpe',
        kind: 'core',
        title: 'LIMPE atualizado',
        estimatedMinutes: 4,
        cacheKey: 'core:adm:limpe',
        cards: [],
        exercises: [],
      });
      expect(l1Dup.id).toBe(l1.id);

      const lAcc2 = await storage.put('learning_lesson_cache', {
        ...makeSubject('l-cache-acc2', 'acc-2'),
        subjectId: 'subj-adm',
        topicId: 'top-limpe',
        kind: 'core',
        title: 'LIMPE conta 2',
        estimatedMinutes: 4,
        cacheKey: 'core:adm:limpe',
        cards: [],
        exercises: [],
      });
      expect(lAcc2.id).not.toBe(l1.id);
      expect(await storage.list('learning_lesson_cache', { accountId: 'local' })).toHaveLength(1);
      expect(await storage.list('learning_lesson_cache', { accountId: 'acc-2' })).toHaveLength(1);

      const p1 = await storage.put('learning_progress', {
        ...makeSubject('l-prog-1', 'local'),
        topicId: 'top-limpe',
        subjectId: 'subj-adm',
        masteryLevel: 'beginner',
        completedLessonsCount: 1,
        firstTryAccuracyPercent: 60,
      });
      const p1Dup = await storage.put('learning_progress', {
        ...makeSubject('l-prog-2', 'local', LATER_TIME),
        topicId: 'top-limpe',
        subjectId: 'subj-adm',
        masteryLevel: 'practicing',
        completedLessonsCount: 2,
        firstTryAccuracyPercent: 80,
      });
      expect(p1Dup.id).toBe(p1.id);

      const pAcc2 = await storage.put('learning_progress', {
        ...makeSubject('l-prog-acc2', 'acc-2'),
        topicId: 'top-limpe',
        subjectId: 'subj-adm',
        masteryLevel: 'beginner',
        completedLessonsCount: 1,
        firstTryAccuracyPercent: 50,
      });
      expect(pAcc2.id).not.toBe(p1.id);

      await storage.clearAccountData('local');
      expect(await storage.list('learning_lesson_cache', { accountId: 'local' })).toHaveLength(0);
      expect(await storage.list('learning_progress', { accountId: 'local' })).toHaveLength(0);
      expect(await storage.list('learning_lesson_cache', { accountId: 'acc-2' })).toHaveLength(1);
      expect(await storage.list('learning_progress', { accountId: 'acc-2' })).toHaveLength(1);
    });

    it('isola taxonomy_aliases por &[accountId+dimension+aliasKey] sem colisão entre contas', async () => {
      const storage = setup();
      const a1 = await storage.put('taxonomy_aliases', {
        ...makeSubject('ta-local-1', 'local'),
        dimension: 'board',
        aliasKey: 'cespe-unb',
        canonicalKey: 'cebraspe',
        displayLabel: 'CEBRASPE',
      });
      const a1Dup = await storage.put('taxonomy_aliases', {
        ...makeSubject('ta-local-2', 'local', LATER_TIME),
        dimension: 'board',
        aliasKey: 'cespe-unb',
        canonicalKey: 'cebraspe',
        displayLabel: 'CEBRASPE Oficial',
      });
      expect(a1Dup.id).toBe(a1.id);
      expect((a1Dup as { displayLabel?: string }).displayLabel).toBe('CEBRASPE Oficial');

      const aSameAliasOtherDim = await storage.put('taxonomy_aliases', {
        ...makeSubject('ta-local-dim', 'local'),
        dimension: 'agency',
        aliasKey: 'cespe-unb',
        canonicalKey: 'cebraspe',
        displayLabel: 'Órgão',
      });
      expect(aSameAliasOtherDim.id).not.toBe(a1.id);

      const aAcc2 = await storage.put('taxonomy_aliases', {
        ...makeSubject('ta-acc2-1', 'acc-2'),
        dimension: 'board',
        aliasKey: 'cespe-unb',
        canonicalKey: 'banca-custom',
        displayLabel: 'Banca Custom',
      });
      expect(aAcc2.id).not.toBe(a1.id);
      expect(await storage.list('taxonomy_aliases', { accountId: 'local' })).toHaveLength(2);
      expect(await storage.list('taxonomy_aliases', { accountId: 'acc-2' })).toHaveLength(1);

      await storage.clearAccountData('local');
      expect(await storage.list('taxonomy_aliases', { accountId: 'local' })).toHaveLength(0);
      expect(await storage.list('taxonomy_aliases', { accountId: 'acc-2' })).toHaveLength(1);
    });
  });
}

runStorageContractSuite('InMemoryStorageAdapter', () => {
  const adapter = new InMemoryStorageAdapter();
  return {
    adapter,
    cleanup: async () => {
      await adapter.close();
    },
  };
});

let dexieCounter = 0;

runStorageContractSuite('DexieIndexedDbAdapter (fake-indexeddb)', () => {
  dexieCounter += 1;
  const dbName = `guara_test_${dexieCounter}_${Date.now()}`;
  const adapter = new DexieIndexedDbAdapter({
    dbName,
    indexedDB,
    IDBKeyRange,
  });
  return {
    adapter,
    cleanup: async () => {
      await adapter.close();
      await adapter.deleteDatabase();
    },
  };
});

describe('DexieIndexedDbAdapter persistence e snapshot pré-migration', () => {
  it('persiste registros ao fechar e reabrir o mesmo banco', async () => {
    const dbName = `guara_persist_${Date.now()}`;
    const first = new DexieIndexedDbAdapter({ dbName, indexedDB, IDBKeyRange });
    await first.put('subjects', makeSubject('persist-1', 'local'));
    await first.close();

    const reopened = new DexieIndexedDbAdapter({ dbName, indexedDB, IDBKeyRange });
    const record = await reopened.getById('subjects', 'local', 'persist-1');
    expect(record?.id).toBe('persist-1');
    await reopened.close();
    await reopened.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v<N> antes de executar upgrade de versão', async () => {
    const dbName = `guara_snap_${Date.now()}`;
    const v1 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 1,
    });
    await v1.put('subjects', makeSubject('snap-subj-1', 'local'));
    await v1.close();

    const v2 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 2,
    });
    const migrations = await v2.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 2)).toBe(true);
    expect(await v2.getById('subjects', 'local', 'snap-subj-1')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(2);
    expect(snapshotName).toBe('guara_pre_migration_v2');
    const snapshot = await readPreMigrationSnapshot(2, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(1);
    expect(snapshot?.toVersion).toBe(2);
    expect(snapshot?.tables.subjects).toHaveLength(1);
    expect((snapshot?.tables.subjects?.[0] as EntityRecord | undefined)?.id).toBe('snap-subj-1');

    await v2.close();
    await v2.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v3 ao evoluir v2 para v3 preservando dados existentes', async () => {
    const dbName = `guara_snap_v3_${Date.now()}`;
    const v2 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 2,
    });
    await v2.put('subjects', makeSubject('snap-v2-subj', 'local'));
    await v2.put('ai_provider_configs', {
      id: 'prov-v2',
      accountId: 'local',
      createdAt: BASE_TIME,
      updatedAt: BASE_TIME,
      revision: 1,
      name: 'Ollama Local',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      models: ['llama3.2'],
      enabled: true,
      hasSecret: false,
      persistSecretOptIn: false,
      timeoutMs: 30_000,
    });
    await v2.close();

    const v3 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 3,
    });
    const migrations = await v3.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 3)).toBe(true);
    expect(await v3.getById('subjects', 'local', 'snap-v2-subj')).not.toBeNull();
    expect(await v3.getById('ai_provider_configs', 'local', 'prov-v2')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(3);
    expect(snapshotName).toBe('guara_pre_migration_v3');
    const snapshot = await readPreMigrationSnapshot(3, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(2);
    expect(snapshot?.toVersion).toBe(3);
    expect(snapshot?.tables.subjects).toHaveLength(1);
    expect(snapshot?.tables.ai_provider_configs).toHaveLength(1);

    await v3.put('questions', {
      id: 'q-v3-1',
      accountId: 'local',
      createdAt: BASE_TIME,
      updatedAt: BASE_TIME,
      revision: 1,
      canonicalKey: 'starter-public-v1:v3-check',
      sourcePackId: 'starter-public-v1',
      isRemovable: true,
    });
    expect(await v3.list('questions', { accountId: 'local' })).toHaveLength(1);

    await v3.close();
    await v3.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v4 ao evoluir v3 para v4 preservando vínculos e índices compostos', async () => {
    const dbName = `guara_snap_v4_${Date.now()}`;
    const v3 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 3,
    });
    await v3.put('subjects', makeSubject('legacy-no-key', 'local'));
    await v3.put('subjects', {
      ...makeSubject('snap-v3-subj', 'local'),
      canonicalKey: 'direito-administrativo',
      name: 'Direito Administrativo',
    });
    await v3.put('topics', {
      ...makeSubject('snap-v3-topic', 'local'),
      subjectId: 'snap-v3-subj',
      canonicalKey: 'direito-administrativo:atos-administrativos',
      name: 'Atos Administrativos',
    });
    await v3.put('exam_topic_links', {
      ...makeSubject('snap-v3-link', 'local'),
      examProfileId: 'exam-v3',
      subjectId: 'snap-v3-subj',
      topicId: 'snap-v3-topic',
      canonicalKey: 'exam-v3:direito-administrativo:atos-administrativos',
      weight: 'high',
      decoupled: false,
    });
    await v3.close();

    const v4 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 4,
    });
    const migrations = await v4.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 4)).toBe(true);
    expect(await v4.getById('subjects', 'local', 'legacy-no-key')).not.toBeNull();
    expect(await v4.getById('subjects', 'local', 'snap-v3-subj')).not.toBeNull();
    expect(await v4.getById('topics', 'local', 'snap-v3-topic')).not.toBeNull();
    expect(await v4.getById('exam_topic_links', 'local', 'snap-v3-link')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(4);
    expect(snapshotName).toBe('guara_pre_migration_v4');
    const snapshot = await readPreMigrationSnapshot(4, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(3);
    expect(snapshot?.toVersion).toBe(4);
    expect(snapshot?.tables.subjects).toHaveLength(2);
    expect(snapshot?.tables.exam_topic_links).toHaveLength(1);

    await v4.close();
    await v4.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v5 ao evoluir v4 para v5 preservando questões iniciais', async () => {
    const dbName = `guara_snap_v5_${Date.now()}`;
    const v4 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 4,
    });
    await v4.put('questions', {
      ...makeSubject('starter-q1', 'local'),
      canonicalKey: 'starter-public-v1:q1',
      sourcePackId: 'starter-public-v1',
      isRemovable: true,
    });
    await v4.close();

    const v5 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 5,
    });
    const migrations = await v5.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 5)).toBe(true);
    expect(await v5.getById('questions', 'local', 'starter-q1')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(5);
    expect(snapshotName).toBe('guara_pre_migration_v5');
    const snapshot = await readPreMigrationSnapshot(5, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(4);
    expect(snapshot?.toVersion).toBe(5);
    expect(snapshot?.tables.questions).toHaveLength(1);

    await v5.put('exam_packages', {
      ...makeSubject('pkg-v5-1', 'local'),
      title: 'TRF-3 2025',
      board: 'FGV',
      year: 2025,
      agency: 'TRF-3',
      role: 'Analista',
      level: 'superior',
      format: 'multiple_choice_4',
      source: 'pdf_import',
      enabled: true,
      isRemovable: true,
      questionCount: 0,
    });
    expect(await v5.list('exam_packages', { accountId: 'local' })).toHaveLength(1);

    await v5.close();
    await v5.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v6 ao evoluir v5 para v6 preservando pacotes e criando study_blocks', async () => {
    const dbName = `guara_snap_v6_${Date.now()}`;
    const v5 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 5,
    });
    await v5.put('exam_packages', {
      ...makeSubject('pkg-v5-keep', 'local'),
      title: 'TRF-3 2025',
      board: 'FGV',
      year: 2025,
      agency: 'TRF-3',
      role: 'Analista',
      level: 'superior',
      format: 'multiple_choice_4',
      source: 'pdf_import',
      enabled: true,
      isRemovable: true,
      questionCount: 0,
    });
    await v5.close();

    const v6 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 6,
    });
    const migrations = await v6.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 6)).toBe(true);
    expect(await v6.getById('exam_packages', 'local', 'pkg-v5-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(6);
    expect(snapshotName).toBe('guara_pre_migration_v6');
    const snapshot = await readPreMigrationSnapshot(6, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(5);
    expect(snapshot?.toVersion).toBe(6);
    expect(snapshot?.tables.exam_packages).toHaveLength(1);

    await v6.put('study_blocks', {
      ...makeSubject('blk-v6-1', 'local'),
      examProfileId: 'trf',
      subjectId: 'subj-1',
      title: 'Direito Administrativo: Atos',
      plannedDate: '2026-12-31',
      plannedMinutes: 60,
      weight: 'high',
      status: 'pending',
      source: 'generated_auto',
      orderIndex: 0,
    });
    expect(await v6.list('study_blocks', { accountId: 'local' })).toHaveLength(1);

    await v6.close();
    await v6.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v7 ao evoluir v6 para v7 preservando study_blocks e criando question_attempts/question_reports', async () => {
    const dbName = `guara_snap_v7_${Date.now()}`;
    const v6 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 6,
    });
    await v6.put('study_blocks', {
      ...makeSubject('blk-v6-keep', 'local'),
      examProfileId: 'trf',
      subjectId: 'subj-1',
      title: 'Direito Administrativo: Atos',
      plannedDate: '2027-01-01',
      plannedMinutes: 60,
      weight: 'high',
      status: 'pending',
      source: 'generated_auto',
      orderIndex: 0,
    });
    await v6.close();

    const v7 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 7,
    });
    const migrations = await v7.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 7)).toBe(true);
    expect(await v7.getById('study_blocks', 'local', 'blk-v6-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(7);
    expect(snapshotName).toBe('guara_pre_migration_v7');
    const snapshot = await readPreMigrationSnapshot(7, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(6);
    expect(snapshot?.toVersion).toBe(7);
    expect(snapshot?.tables.study_blocks).toHaveLength(1);

    const attLocal = await v7.put('question_attempts', {
      ...makeSubject('att-local-1', 'local'),
      sessionId: 'sess-1',
      examProfileId: 'trf',
      questionId: 'q-1',
      selectedOption: 'A',
      isCorrect: true,
      struckOptions: [],
      elapsedMs: 10000,
      idempotencyKey: 'shared-att-key',
    });
    const attLocalDup = await v7.put('question_attempts', {
      ...makeSubject('att-local-dup', 'local'),
      sessionId: 'sess-1',
      examProfileId: 'trf',
      questionId: 'q-1',
      selectedOption: 'B',
      isCorrect: false,
      struckOptions: [],
      elapsedMs: 20000,
      idempotencyKey: 'shared-att-key',
    });
    const attAcc2 = await v7.put('question_attempts', {
      ...makeSubject('att-acc2-1', 'acc-2'),
      sessionId: 'sess-1',
      examProfileId: 'trf',
      questionId: 'q-1',
      selectedOption: 'B',
      isCorrect: false,
      struckOptions: [],
      elapsedMs: 12000,
      idempotencyKey: 'shared-att-key',
    });

    expect(attLocalDup.id).toBe(attLocal.id);
    expect(attAcc2.id).not.toBe(attLocal.id);
    expect(await v7.list('question_attempts', { accountId: 'local' })).toHaveLength(1);
    expect(await v7.list('question_attempts', { accountId: 'acc-2' })).toHaveLength(1);

    await v7.put('question_reports', {
      ...makeSubject('rep-local-1', 'local'),
      questionId: 'q-1',
      reason: 'wrong_answer_key',
      details: 'Revisar gabarito.',
      status: 'open',
    });
    expect(await v7.list('question_reports', { accountId: 'local' })).toHaveLength(1);
    expect(await v7.list('question_reports', { accountId: 'acc-2' })).toHaveLength(0);

    await v7.close();
    await v7.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v8 ao evoluir v7 para v8 preservando tentativas e isolando mock_exam_runs por accountId', async () => {
    const dbName = `guara_snap_v8_${Date.now()}`;
    const v7 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 7,
    });
    await v7.put('question_attempts', {
      ...makeSubject('att-v7-keep', 'local'),
      sessionId: 'sess-v7',
      examProfileId: 'trf',
      questionId: 'q-1',
      selectedOption: 'A',
      isCorrect: true,
      struckOptions: [],
      elapsedMs: 9000,
      idempotencyKey: 'keep-v7-att-key',
    });
    await v7.close();

    const v8 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 8,
    });
    const migrations = await v8.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 8)).toBe(true);
    expect(await v8.getById('question_attempts', 'local', 'att-v7-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(8);
    expect(snapshotName).toBe('guara_pre_migration_v8');
    const snapshot = await readPreMigrationSnapshot(8, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(7);
    expect(snapshot?.toVersion).toBe(8);
    expect(snapshot?.tables.question_attempts).toHaveLength(1);

    const runLocal = await v8.put('mock_exam_runs', {
      ...makeSubject('mock-local-1', 'local'),
      examProfileId: 'trf',
      format: 'cebraspe',
      mode: 'real_exam',
      status: 'in_progress',
      questionIds: ['q-1'],
      answers: {},
      durationMs: 1_800_000,
      startedAt: BASE_TIME,
      targetEndAtMs: Date.parse(BASE_TIME) + 1_800_000,
      idempotencyKey: 'shared-mock-key',
    });
    // Mesma chave na mesma conta com id diferente retorna o existente (idempotente)
    const runLocalDup = await v8.put('mock_exam_runs', {
      ...makeSubject('mock-local-dup', 'local'),
      examProfileId: 'trf',
      format: 'cebraspe',
      mode: 'real_exam',
      status: 'in_progress',
      questionIds: ['q-2'],
      answers: {},
      durationMs: 1_800_000,
      startedAt: BASE_TIME,
      targetEndAtMs: Date.parse(BASE_TIME) + 1_800_000,
      idempotencyKey: 'shared-mock-key',
    });
    expect(runLocalDup.id).toBe(runLocal.id);

    // Atualização do mesmo registro (mesmo id e conta) persiste progresso normalmente
    const runLocalUpdated = await v8.put('mock_exam_runs', {
      ...runLocal,
      status: 'completed',
      revision: 2,
    });
    expect((runLocalUpdated as { status?: string }).status).toBe('completed');

    // Outra conta pode usar exatamente a mesma idempotencyKey sem colisão (índice composto &[accountId+idempotencyKey])
    const runAcc2 = await v8.put('mock_exam_runs', {
      ...makeSubject('mock-acc2-1', 'acc-2'),
      examProfileId: 'trf',
      format: 'standard',
      mode: 'training',
      status: 'in_progress',
      questionIds: ['q-9'],
      answers: {},
      durationMs: 600_000,
      startedAt: BASE_TIME,
      targetEndAtMs: Date.parse(BASE_TIME) + 600_000,
      idempotencyKey: 'shared-mock-key',
    });
    expect(runAcc2.id).not.toBe(runLocal.id);
    expect(await v8.list('mock_exam_runs', { accountId: 'local' })).toHaveLength(1);
    expect(await v8.list('mock_exam_runs', { accountId: 'acc-2' })).toHaveLength(1);

    await v8.close();
    await v8.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v9 ao evoluir v8 para v9 preservando mock_exam_runs e isolando error_entries por accountId', async () => {
    const dbName = `guara_snap_v9_${Date.now()}`;
    const v8 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 8,
    });
    await v8.put('mock_exam_runs', {
      ...makeSubject('mock-v8-keep', 'local'),
      examProfileId: 'trf',
      format: 'standard',
      mode: 'training',
      status: 'completed',
      questionIds: ['q-1'],
      answers: {},
      durationMs: 1_800_000,
      startedAt: BASE_TIME,
      targetEndAtMs: Date.parse(BASE_TIME) + 1_800_000,
      idempotencyKey: 'keep-v8-mock-key',
    });
    await v8.close();

    const v9 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 9,
    });
    const migrations = await v9.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 9)).toBe(true);
    expect(await v9.getById('mock_exam_runs', 'local', 'mock-v8-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(9);
    expect(snapshotName).toBe('guara_pre_migration_v9');
    const snapshot = await readPreMigrationSnapshot(9, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(8);
    expect(snapshot?.toVersion).toBe(9);
    expect(snapshot?.tables.mock_exam_runs).toHaveLength(1);

    const errLocal = await v9.put('error_entries', {
      ...makeSubject('err-local-1', 'local'),
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'Anulação vs revogação',
      reason: 'theory_gap',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-11',
      idempotencyKey: 'shared-err-key',
    });
    const errLocalDup = await v9.put('error_entries', {
      ...makeSubject('err-local-dup', 'local'),
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'Duplicada',
      reason: 'exam_trap',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-11',
      idempotencyKey: 'shared-err-key',
    });
    expect(errLocalDup.id).toBe(errLocal.id);

    const errLocalUpdated = await v9.put('error_entries', {
      ...errLocal,
      consecutiveHits: 1,
      cadenceStep: 1,
      nextReviewDate: '2027-01-14',
      revision: 2,
    });
    expect((errLocalUpdated as { consecutiveHits?: number }).consecutiveHits).toBe(1);

    const errAcc2 = await v9.put('error_entries', {
      ...makeSubject('err-acc2-1', 'acc-2'),
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'Mesma chave em outra conta',
      reason: 'interpretation',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-11',
      idempotencyKey: 'shared-err-key',
    });
    expect(errAcc2.id).not.toBe(errLocal.id);
    expect(await v9.list('error_entries', { accountId: 'local' })).toHaveLength(1);
    expect(await v9.list('error_entries', { accountId: 'acc-2' })).toHaveLength(1);

    await v9.close();
    await v9.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v10 ao evoluir v9 para v10 preservando error_entries e isolando flashcards por accountId', async () => {
    const dbName = `guara_snap_v10_${Date.now()}`;
    const v9 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 9,
    });
    await v9.put('error_entries', {
      ...makeSubject('err-v9-keep', 'local'),
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'Erro preservado na migration v10',
      reason: 'theory_gap',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-11',
      idempotencyKey: 'keep-v9-err-key',
    });
    await v9.close();

    const v10 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 10,
    });
    const migrations = await v10.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 10)).toBe(true);
    expect(await v10.getById('error_entries', 'local', 'err-v9-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(10);
    expect(snapshotName).toBe('guara_pre_migration_v10');
    const snapshot = await readPreMigrationSnapshot(10, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(9);
    expect(snapshot?.toVersion).toBe(10);
    expect(snapshot?.tables.error_entries).toHaveLength(1);

    await v10.put('flashcard_decks', {
      ...makeSubject('deck-local-1', 'local'),
      name: 'Direito Administrativo',
      subjectId: 'subj-adm',
    });
    await v10.put('flashcard_decks', {
      ...makeSubject('deck-acc2-1', 'acc-2'),
      name: 'Constitucional',
      subjectId: 'subj-con',
    });
    expect(await v10.list('flashcard_decks', { accountId: 'local' })).toHaveLength(1);
    expect(await v10.list('flashcard_decks', { accountId: 'acc-2' })).toHaveLength(1);

    const cardLocal = await v10.put('flashcards', {
      ...makeSubject('fc-local-1', 'local'),
      deckId: 'deck-local-1',
      front: 'Frente local',
      back: 'Verso local',
      sm2: {
        repetitions: 0,
        intervalDays: 0,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-10',
      },
      nextReviewDate: '2027-01-10',
      idempotencyKey: 'shared-fc-key',
    });
    const cardLocalDup = await v10.put('flashcards', {
      ...makeSubject('fc-local-dup', 'local'),
      deckId: 'deck-local-1',
      front: 'Duplicada',
      back: 'Duplicada',
      sm2: {
        repetitions: 0,
        intervalDays: 0,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-10',
      },
      nextReviewDate: '2027-01-10',
      idempotencyKey: 'shared-fc-key',
    });
    expect(cardLocalDup.id).toBe(cardLocal.id);

    const cardLocalUpdated = await v10.put('flashcards', {
      ...cardLocal,
      nextReviewDate: '2027-01-14',
      sm2: {
        repetitions: 1,
        intervalDays: 4,
        easeFactor: 2.6,
        nextReviewDate: '2027-01-14',
        lastReviewedAt: BASE_TIME,
      },
      revision: 2,
    });
    expect((cardLocalUpdated as { nextReviewDate?: string }).nextReviewDate).toBe('2027-01-14');

    const cardAcc2 = await v10.put('flashcards', {
      ...makeSubject('fc-acc2-1', 'acc-2'),
      deckId: 'deck-acc2-1',
      front: 'Mesma chave em outra conta',
      back: 'Verso acc-2',
      sm2: {
        repetitions: 0,
        intervalDays: 0,
        easeFactor: 2.5,
        nextReviewDate: '2027-01-10',
      },
      nextReviewDate: '2027-01-10',
      idempotencyKey: 'shared-fc-key',
    });
    expect(cardAcc2.id).not.toBe(cardLocal.id);
    expect(await v10.list('flashcards', { accountId: 'local' })).toHaveLength(1);
    expect(await v10.list('flashcards', { accountId: 'acc-2' })).toHaveLength(1);

    await v10.close();
    await v10.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v11 ao evoluir v10 para v11 preservando flashcards e indexando session_logs', async () => {
    const dbName = `guara_snap_v11_${Date.now()}`;
    const v10 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 10,
    });
    await v10.put('flashcard_decks', {
      ...makeSubject('deck-v10-keep', 'local'),
      name: 'Direito Administrativo',
      subjectId: 'subj-adm',
    });
    await v10.put('session_logs', {
      ...makeSubject('sess-v10-keep', 'local'),
      startedAt: '2027-01-06T10:00:00.000Z',
      idempotencyKey: 'keep-v10-sess-key',
      totalQuestions: 10,
      correctQuestions: 8,
      subjectQuery: 'adm',
      mode: 'standard',
    });
    await v10.close();

    const v11 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 11,
    });
    const migrations = await v11.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 11)).toBe(true);
    expect(await v11.getById('flashcard_decks', 'local', 'deck-v10-keep')).not.toBeNull();
    expect(await v11.getById('session_logs', 'local', 'sess-v10-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(11);
    expect(snapshotName).toBe('guara_pre_migration_v11');
    const snapshot = await readPreMigrationSnapshot(11, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(10);
    expect(snapshot?.toVersion).toBe(11);
    expect(snapshot?.tables.flashcard_decks).toHaveLength(1);
    expect(snapshot?.tables.session_logs).toHaveLength(1);

    const logLocal = await v11.put('session_logs', {
      ...makeSubject('sess-focus-local', 'local'),
      startedAt: '2027-01-06T12:00:00.000Z',
      idempotencyKey: 'shared-focus-key',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Administrativo',
      subjectId: 'subj-adm',
      mode: 'pomodoro',
      durationSeconds: 1500,
      durationMinutes: 25,
    });
    const logDup = await v11.put('session_logs', {
      ...makeSubject('sess-focus-dup', 'local'),
      startedAt: '2027-01-06T12:05:00.000Z',
      idempotencyKey: 'shared-focus-key',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Duplicada',
      mode: 'pomodoro',
      durationSeconds: 1500,
      durationMinutes: 25,
    });
    expect(logDup.id).toBe(logLocal.id);

    const logAcc2 = await v11.put('session_logs', {
      ...makeSubject('sess-focus-acc2', 'acc-2'),
      startedAt: '2027-01-06T12:00:00.000Z',
      idempotencyKey: 'shared-focus-key',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Outro usuário',
      subjectId: 'subj-con',
      mode: 'free_work',
      durationSeconds: 900,
      durationMinutes: 15,
    });
    expect(logAcc2.id).not.toBe(logLocal.id);
    expect(await v11.list('session_logs', { accountId: 'local' })).toHaveLength(2);
    expect(await v11.list('session_logs', { accountId: 'acc-2' })).toHaveLength(1);

    await v11.close();
    await v11.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v12 ao evoluir v11 para v12 preservando session_logs e indexando xp_events', async () => {
    const dbName = `guara_snap_v12_${Date.now()}`;
    const v11 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 11,
    });
    await v11.put('session_logs', {
      ...makeSubject('sess-v11-keep', 'local'),
      startedAt: '2027-01-06T10:00:00.000Z',
      idempotencyKey: 'keep-v11-sess-key',
      totalQuestions: 0,
      correctQuestions: 0,
      subjectQuery: 'Foco Pomodoro',
      mode: 'pomodoro',
      durationSeconds: 1500,
      durationMinutes: 25,
    });
    await v11.put('xp_events', {
      ...makeSubject('xp-v11-keep', 'local'),
      idempotencyKey: 'keep-v11-xp-key',
      points: 20,
      reason: 'quick-log',
    });
    await v11.close();

    const v12 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 12,
    });
    const migrations = await v12.getAppliedMigrations();
    expect(V12_STORE_DEFINITIONS.xp_events).toContain('&[accountId+idempotencyKey]');
    expect(V12_STORE_DEFINITIONS.xp_events).toContain('[accountId+source]');
    expect(V12_STORE_DEFINITIONS.xp_events).toContain('[accountId+civilDate]');
    expect(V12_STORE_DEFINITIONS.xp_events).toContain('createdAt');
    expect(V12_STORE_DEFINITIONS.xp_events).not.toMatch(/(?<!\+)&idempotencyKey/);
    expect(migrations.some((m) => m.version === 12)).toBe(true);
    expect(await v12.getById('session_logs', 'local', 'sess-v11-keep')).not.toBeNull();
    expect(await v12.getById('xp_events', 'local', 'xp-v11-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(12);
    expect(snapshotName).toBe('guara_pre_migration_v12');
    const snapshot = await readPreMigrationSnapshot(12, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(11);
    expect(snapshot?.toVersion).toBe(12);
    expect(snapshot?.tables.session_logs).toHaveLength(1);
    expect(snapshot?.tables.xp_events).toHaveLength(1);

    const xpLocal = await v12.put('xp_events', {
      ...makeSubject('xp-local-1', 'local'),
      source: 'quick_log',
      amount: 35,
      civilDate: '2027-01-06',
      idempotencyKey: 'shared-xp-key',
      points: 35,
      reason: 'quick_log',
    });
    const xpLocalDup = await v12.put('xp_events', {
      ...makeSubject('xp-local-dup', 'local'),
      source: 'quick_log',
      amount: 35,
      civilDate: '2027-01-06',
      idempotencyKey: 'shared-xp-key',
      points: 35,
      reason: 'quick_log',
    });
    expect(xpLocalDup.id).toBe(xpLocal.id);

    const xpAcc2 = await v12.put('xp_events', {
      ...makeSubject('xp-acc2-1', 'acc-2'),
      source: 'quick_log',
      amount: 35,
      civilDate: '2027-01-06',
      idempotencyKey: 'shared-xp-key',
      points: 35,
      reason: 'quick_log',
    });
    expect(xpAcc2.id).not.toBe(xpLocal.id);
    expect(await v12.list('xp_events', { accountId: 'local' })).toHaveLength(2);
    expect(await v12.list('xp_events', { accountId: 'acc-2' })).toHaveLength(1);

    await v12.close();
    await v12.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v13 ao evoluir v12 para v13 preservando xp_events e isolando learning_lesson_cache e learning_progress por accountId', async () => {
    const dbName = `guara_snap_v13_${Date.now()}`;
    const v12 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 12,
    });
    await v12.put('xp_events', {
      ...makeSubject('xp-v12-keep', 'local'),
      source: 'quick_log',
      amount: 25,
      civilDate: '2027-01-06',
      idempotencyKey: 'keep-v12-xp-key',
      points: 25,
      reason: 'quick_log',
    });
    await v12.close();

    const v13 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 13,
    });
    const migrations = await v13.getAppliedMigrations();
    expect(V13_STORE_DEFINITIONS.learning_lesson_cache).toBe(
      'id, accountId, &[accountId+cacheKey], [accountId+topicId], [accountId+kind], createdAt',
    );
    expect(V13_STORE_DEFINITIONS.learning_progress).toBe(
      'id, accountId, &[accountId+topicId], [accountId+masteryLevel], updatedAt',
    );
    expect(V13_STORE_DEFINITIONS.learning_lesson_cache).not.toMatch(/(?<!\+)&cacheKey/);
    expect(V13_STORE_DEFINITIONS.learning_progress).not.toMatch(/(?<!\+)&topicId/);
    expect(migrations.some((m) => m.version === 13)).toBe(true);
    expect(await v13.getById('xp_events', 'local', 'xp-v12-keep')).not.toBeNull();

    const snapshotName = getPreMigrationSnapshotName(13);
    expect(snapshotName).toBe('guara_pre_migration_v13');
    const snapshot = await readPreMigrationSnapshot(13, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(12);
    expect(snapshot?.toVersion).toBe(13);
    expect(snapshot?.tables.xp_events).toHaveLength(1);

    const lessonLocal = await v13.put('learning_lesson_cache', {
      ...makeSubject('ll-local-1', 'local'),
      subjectId: 'subj-adm',
      topicId: 'top-limpe',
      kind: 'core',
      title: 'Lição 1',
      estimatedMinutes: 4,
      cacheKey: 'shared-cache-key',
      cards: [],
      exercises: [],
    });
    const lessonLocalDup = await v13.put('learning_lesson_cache', {
      ...makeSubject('ll-local-2', 'local', LATER_TIME),
      subjectId: 'subj-adm',
      topicId: 'top-limpe',
      kind: 'core',
      title: 'Lição 1 atualizada',
      estimatedMinutes: 4,
      cacheKey: 'shared-cache-key',
      cards: [],
      exercises: [],
    });
    expect(lessonLocalDup.id).toBe(lessonLocal.id);

    const lessonAcc2 = await v13.put('learning_lesson_cache', {
      ...makeSubject('ll-acc2-1', 'acc-2'),
      subjectId: 'subj-adm',
      topicId: 'top-limpe',
      kind: 'core',
      title: 'Lição conta 2',
      estimatedMinutes: 4,
      cacheKey: 'shared-cache-key',
      cards: [],
      exercises: [],
    });
    expect(lessonAcc2.id).not.toBe(lessonLocal.id);
    expect(await v13.list('learning_lesson_cache', { accountId: 'local' })).toHaveLength(1);
    expect(await v13.list('learning_lesson_cache', { accountId: 'acc-2' })).toHaveLength(1);

    const progLocal = await v13.put('learning_progress', {
      ...makeSubject('lp-local-1', 'local'),
      topicId: 'top-shared',
      subjectId: 'subj-adm',
      masteryLevel: 'beginner',
      completedLessonsCount: 1,
      firstTryAccuracyPercent: 60,
    });
    const progLocalDup = await v13.put('learning_progress', {
      ...makeSubject('lp-local-2', 'local', LATER_TIME),
      topicId: 'top-shared',
      subjectId: 'subj-adm',
      masteryLevel: 'practicing',
      completedLessonsCount: 2,
      firstTryAccuracyPercent: 80,
    });
    expect(progLocalDup.id).toBe(progLocal.id);

    const progAcc2 = await v13.put('learning_progress', {
      ...makeSubject('lp-acc2-1', 'acc-2'),
      topicId: 'top-shared',
      subjectId: 'subj-adm',
      masteryLevel: 'beginner',
      completedLessonsCount: 1,
      firstTryAccuracyPercent: 40,
    });
    expect(progAcc2.id).not.toBe(progLocal.id);
    expect(await v13.list('learning_progress', { accountId: 'local' })).toHaveLength(1);
    expect(await v13.list('learning_progress', { accountId: 'acc-2' })).toHaveLength(1);

    await v13.close();
    await v13.deleteDatabase();
  });

  it('gera snapshot guara_pre_migration_v14 ao evoluir v13 para v14, faz backfill de *Key em questions e cria taxonomy_aliases', async () => {
    const dbName = `guara_snap_v14_${Date.now()}`;
    const v13 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 13,
    });
    const originalHash = 'd'.repeat(64);
    await v13.put('questions', {
      ...makeSubject('q-v13-keep', 'local'),
      examPackageId: 'pkg-v13',
      statement: 'A publicidade é princípio expresso.',
      alternatives: [],
      answerStatus: 'valid',
      board: 'CESPE/UnB',
      year: 2025,
      agency: 'Tribunal Regional Federal da 3ª Região',
      role: 'Analista Judiciário',
      assetIds: [],
      contentHash: originalHash,
      origin: 'real_exam',
    });
    await v13.put('learning_progress', {
      ...makeSubject('lp-v13-keep', 'local'),
      topicId: 'top-limpe',
      subjectId: 'subj-adm',
      masteryLevel: 'practicing',
      completedLessonsCount: 1,
      firstTryAccuracyPercent: 75,
    });
    await v13.close();

    const v14 = new DexieIndexedDbAdapter({
      dbName,
      indexedDB,
      IDBKeyRange,
      targetVersion: 14,
    });
    expect(STORAGE_SCHEMA_VERSION).toBe(14);
    expect(V14_STORE_DEFINITIONS.questions).toContain('[accountId+boardKey+year]');
    expect(V14_STORE_DEFINITIONS.questions).toContain('[accountId+agencyKey]');
    expect(V14_STORE_DEFINITIONS.questions).toContain('[accountId+roleKey]');
    expect(V14_STORE_DEFINITIONS.questions).toContain('[accountId+answerStatus]');
    expect(V14_STORE_DEFINITIONS.questions).toContain('[accountId+subjectKey+topicKey]');
    expect(V14_STORE_DEFINITIONS.taxonomy_aliases).toBe(
      'id, accountId, &[accountId+dimension+aliasKey], [accountId+dimension+canonicalKey], updatedAt',
    );
    expect(V14_STORE_DEFINITIONS.taxonomy_aliases).not.toMatch(/(?<!\+)&aliasKey/);

    const migrations = await v14.getAppliedMigrations();
    expect(migrations.some((m) => m.version === 14)).toBe(true);

    const snapshotName = getPreMigrationSnapshotName(14);
    expect(snapshotName).toBe('guara_pre_migration_v14');
    const snapshot = await readPreMigrationSnapshot(14, { indexedDB, IDBKeyRange });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.fromVersion).toBe(13);
    expect(snapshot?.toVersion).toBe(14);
    expect(snapshot?.tables.questions).toHaveLength(1);
    expect(snapshot?.tables.learning_progress).toHaveLength(1);

    const keptQuestion = await v14.getById<EntityRecord & Record<string, unknown>>(
      'questions',
      'local',
      'q-v13-keep',
    );
    expect(keptQuestion).not.toBeNull();
    expect(keptQuestion?.contentHash).toBe(originalHash);
    expect(keptQuestion?.boardKey).toBe('cebraspe');
    expect(keptQuestion?.agencyKey).toBe('trf-3');
    expect(keptQuestion?.roleKey).toBe('analista-judiciario');
    expect(await v14.getById('learning_progress', 'local', 'lp-v13-keep')).not.toBeNull();

    await v14.close();
    await v14.deleteDatabase();
  });
});

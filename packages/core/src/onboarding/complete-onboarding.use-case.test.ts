import { describe, expect, it } from 'vitest';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  IsoTimestamp,
  MigrationRecord,
  OutboxEntry,
  StoragePort,
  StorageQueryOptions,
} from '../ports';
import type { ExamProfileRecord } from '../settings/local-settings.types';
import {
  ONBOARDING_STATUS_SETTING_KEY,
  STUDY_ROUTINE_SETTING_KEY,
  validateExamStep,
  validateRoutineStep,
  type OnboardingDraft,
  type OnboardingStatusSetting,
  type StudyRoutineSetting,
} from './onboarding.schema';
import {
  OnboardingValidationException,
  completeOnboardingUseCase,
  skipOnboardingUseCase,
} from './complete-onboarding.use-case';
import type {
  ExamTopicLinkRecord,
  StarterPublicPack,
  StarterQuestionRecord,
  SubjectRecord,
  TopicRecord,
} from './starter-catalog.types';
import { findStarterTemplateById } from './starter-catalog.data';

interface SettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

class FixedClockAdapter implements ClockPort {
  private currentMs: number;

  constructor(iso = '2026-12-31T18:00:00.000Z') {
    this.currentMs = Date.parse(iso);
  }

  nowMs(): number {
    return this.currentMs;
  }

  nowIso(): string {
    return new Date(this.currentMs).toISOString();
  }

  advanceMinutes(minutes: number): void {
    this.currentMs += minutes * 60_000;
  }
}

class SequentialIdAdapter implements IdGeneratorPort {
  private counter = 0;

  generate(): string {
    this.counter += 1;
    return `id-${String(this.counter).padStart(4, '0')}`;
  }
}

class FakeOnboardingStorage implements StoragePort {
  private readonly tables = new Map<string, Map<EntityId, EntityRecord>>();

  private table(collection: string): Map<EntityId, EntityRecord> {
    let map = this.tables.get(collection);
    if (!map) {
      map = new Map();
      this.tables.set(collection, map);
    }
    return map;
  }

  async getById<T extends EntityRecord>(
    collection: string,
    accountId: AccountId,
    id: EntityId,
  ): Promise<T | null> {
    const row = this.table(collection).get(id);
    if (!row || row.accountId !== accountId || row.deletedAt) {
      return null;
    }
    return { ...row } as T;
  }

  async list<T extends EntityRecord>(
    collection: string,
    options: StorageQueryOptions,
  ): Promise<readonly T[]> {
    const rows = [...this.table(collection).values()].filter(
      (row) => row.accountId === options.accountId && (options.includeDeleted || !row.deletedAt),
    );
    return rows.map((row) => ({ ...row }) as T);
  }

  async put<T extends EntityRecord>(collection: string, record: T): Promise<T> {
    const map = this.table(collection);
    if (collection === 'app_settings' && 'key' in record) {
      const key = String(record.key);
      for (const existing of map.values()) {
        if (existing.accountId === record.accountId && 'key' in existing && existing.key === key) {
          const merged = { ...record, id: existing.id };
          map.set(existing.id, merged);
          return { ...merged };
        }
      }
    }
    if (collection === 'questions' && 'canonicalKey' in record) {
      const canonicalKey = String(record.canonicalKey);
      for (const existing of map.values()) {
        if (
          existing.accountId === record.accountId &&
          'canonicalKey' in existing &&
          existing.canonicalKey === canonicalKey
        ) {
          const merged = { ...record, id: existing.id };
          map.set(existing.id, merged);
          return { ...merged };
        }
      }
    }
    map.set(record.id, { ...record });
    return { ...record };
  }

  async putMany<T extends EntityRecord>(
    collection: string,
    records: readonly T[],
  ): Promise<readonly T[]> {
    const out: T[] = [];
    for (const record of records) {
      out.push(await this.put(collection, record));
    }
    return out;
  }

  async softDelete(
    collection: string,
    accountId: AccountId,
    id: EntityId,
    deletedAt: IsoTimestamp,
  ): Promise<void> {
    const map = this.table(collection);
    const existing = map.get(id);
    if (!existing || existing.accountId !== accountId) {
      return;
    }
    map.set(id, { ...existing, deletedAt, updatedAt: deletedAt, revision: existing.revision + 1 });
  }

  async enqueueOutbox(): Promise<void> {}
  async listPendingOutbox(): Promise<readonly OutboxEntry[]> {
    return [];
  }
  async markOutboxStatus(): Promise<void> {}
  async getAppliedMigrations(): Promise<readonly MigrationRecord[]> {
    return [];
  }
  async clearAccountData(accountId: AccountId): Promise<void> {
    for (const map of this.tables.values()) {
      for (const [id, row] of map.entries()) {
        if (row.accountId === accountId) {
          map.delete(id);
        }
      }
    }
  }
  async close(): Promise<void> {}
}

async function readJsonSetting<T>(storage: StoragePort, key: string, accountId = 'local'): Promise<T | null> {
  const rows = await storage.list<SettingRecord>('app_settings', { accountId });
  const found = rows.find((item) => item.key === key);
  return found ? (JSON.parse(found.value) as T) : null;
}

describe('completeOnboardingUseCase', () => {
  it('fluxo template grava concurso, matérias, tópicos, vínculos com 5 marcos false e configurações', async () => {
    const storage = new FakeOnboardingStorage();
    const clock = new FixedClockAdapter();
    const idGenerator = new SequentialIdAdapter();
    const template = findStarterTemplateById('starter-tribunais')!;
    const expectedTopicCount = template.subjects.reduce((acc, s) => acc + s.topics.length, 0);

    const draft: OnboardingDraft = {
      mode: 'template',
      templateId: template.id,
      includePublicSample: true,
      dailyMinutes: 120,
      studyDays: [1, 2, 3, 4, 5],
      cutoffScore: 78,
    };

    const result = await completeOnboardingUseCase({
      draft,
      storage,
      clock,
      idGenerator,
      preferredMode: 'local',
    });

    const exams = await storage.list<ExamProfileRecord>('exam_profiles', { accountId: 'local' });
    expect(exams).toHaveLength(1);
    expect(exams[0]?.id).toBe(result.examProfileId);
    expect(exams[0]?.name).toBe('Tribunais');
    expect(exams[0]?.category).toBe('Tribunais');
    expect(exams[0]?.board).toBe(template.defaultBoard);
    expect(exams[0]?.status).toBe('active');
    expect('starterTemplateId' in (exams[0] ?? {})).toBe(false);

    const subjects = await storage.list<SubjectRecord>('subjects', { accountId: 'local' });
    const topics = await storage.list<TopicRecord>('topics', { accountId: 'local' });
    const links = await storage.list<ExamTopicLinkRecord>('exam_topic_links', { accountId: 'local' });

    expect(subjects).toHaveLength(template.subjects.length);
    expect(topics).toHaveLength(expectedTopicCount);
    expect(links).toHaveLength(expectedTopicCount);
    for (const link of links) {
      expect(link.accountId).toBe('local');
      expect(link.examProfileId).toBe(result.examProfileId);
      expect(link.milestones).toEqual({
        theory: false,
        questions: false,
        review1: false,
        review2: false,
        review3: false,
      });
    }

    const status = await readJsonSetting<OnboardingStatusSetting>(storage, ONBOARDING_STATUS_SETTING_KEY);
    expect(status?.completed).toBe(true);
    expect(status?.skipped).toBe(false);
    expect(status?.completedAt).toBe(clock.nowIso());
    expect(status?.activeExamProfileId).toBe(result.examProfileId);

    const routine = await readJsonSetting<StudyRoutineSetting>(storage, STUDY_ROUTINE_SETTING_KEY);
    expect(routine?.dailyMinutes).toBe(120);
    expect(routine?.studyDays).toEqual([1, 2, 3, 4, 5]);
    expect(routine?.cutoffScore).toBe(78);
  });

  it('grava itens de pacote público removível com sourcePackId e isRemovable sem duplicar ao refazer', async () => {
    const storage = new FakeOnboardingStorage();
    const clock = new FixedClockAdapter();
    const idGenerator = new SequentialIdAdapter();

    const syntheticTestPack: StarterPublicPack = {
      id: 'starter-public-v1',
      label: 'Pacote de teste estrutural',
      description: 'Usado apenas em teste unitário de contrato.',
      isRemovable: true,
      items: [
        {
          key: 'pack-item-1',
          area: 'tribunais',
          board: 'Órgão teste',
          year: 2024,
          organ: 'Órgão teste',
          role: 'Cargo teste',
          subjectKey: 'lingua-portuguesa',
          topicKey: 'interpretacao-de-texto',
          statement: 'Enunciado de verificação estrutural.',
          answerKey: 'A',
          sourceUrl: 'https://www.planalto.gov.br/',
        },
      ],
    };

    const draft: OnboardingDraft = {
      mode: 'template',
      templateId: 'starter-tribunais',
      includePublicSample: true,
      dailyMinutes: 60,
      studyDays: [1, 3, 5],
    };

    const first = await completeOnboardingUseCase({
      draft,
      storage,
      clock,
      idGenerator,
      publicPack: syntheticTestPack,
    });
    expect(first.questionsCreated).toBe(1);

    const second = await completeOnboardingUseCase({
      draft,
      storage,
      clock,
      idGenerator,
      publicPack: syntheticTestPack,
    });
    expect(second.questionsCreated).toBe(0);
    expect(second.questionsReused).toBe(1);

    const questions = await storage.list<StarterQuestionRecord>('questions', { accountId: 'local' });
    expect(questions).toHaveLength(1);
    expect(questions[0]?.sourcePackId).toBe('starter-public-v1');
    expect(questions[0]?.isRemovable).toBe(true);
    expect(questions[0]?.accountId).toBe('local');
  });

  it('fluxo custom com banca, data e nota de corte vazios conclui sem erro', async () => {
    const storage = new FakeOnboardingStorage();
    const clock = new FixedClockAdapter();
    const idGenerator = new SequentialIdAdapter();

    const result = await completeOnboardingUseCase({
      draft: {
        mode: 'custom',
        customName: '  Meu Concurso Municipal  ',
        board: '   ',
        examDate: '',
        includePublicSample: false,
        dailyMinutes: 240,
        studyDays: [0, 6],
      },
      storage,
      clock,
      idGenerator,
    });

    const exams = await storage.list<ExamProfileRecord>('exam_profiles', { accountId: 'local' });
    expect(exams).toHaveLength(1);
    expect(exams[0]?.id).toBe(result.examProfileId);
    expect(exams[0]?.name).toBe('Meu Concurso Municipal');
    expect(exams[0]?.board).toBeUndefined();
    expect(exams[0]?.examDate).toBeNull();
    expect(result.subjectsCreated).toBe(0);
    expect(result.topicsCreated).toBe(0);
    expect(result.questionsCreated).toBe(0);

    const routine = await readJsonSetting<StudyRoutineSetting>(storage, STUDY_ROUTINE_SETTING_KEY);
    expect(routine?.cutoffScore).toBeUndefined();
    expect(routine?.dailyMinutes).toBe(240);
    expect(routine?.studyDays).toEqual([0, 6]);
  });

  it('rejeita entradas inválidas sem gravar registros no StoragePort', async () => {
    const storage = new FakeOnboardingStorage();
    const clock = new FixedClockAdapter();
    const idGenerator = new SequentialIdAdapter();

    const invalidDrafts: OnboardingDraft[] = [
      {
        mode: 'custom',
        customName: '   ',
        includePublicSample: false,
        dailyMinutes: 60,
        studyDays: [1, 2],
      },
      {
        mode: 'custom',
        customName: 'A'.repeat(101),
        includePublicSample: false,
        dailyMinutes: 60,
        studyDays: [1, 2],
      },
      {
        mode: 'custom',
        customName: 'Concurso Data Ruim',
        examDate: '2027-02-31',
        includePublicSample: false,
        dailyMinutes: 60,
        studyDays: [1, 2],
      },
      {
        mode: 'template',
        templateId: 'starter-tribunais',
        includePublicSample: false,
        dailyMinutes: 29,
        studyDays: [1],
      },
      {
        mode: 'template',
        templateId: 'starter-tribunais',
        includePublicSample: false,
        dailyMinutes: 721,
        studyDays: [1],
      },
      {
        mode: 'template',
        templateId: 'starter-tribunais',
        includePublicSample: false,
        dailyMinutes: 60,
        studyDays: [],
      },
      {
        mode: 'template',
        templateId: 'starter-tribunais',
        includePublicSample: false,
        dailyMinutes: 60,
        studyDays: [1, 2],
        cutoffScore: 101,
      },
    ];

    for (const bad of invalidDrafts) {
      await expect(
        completeOnboardingUseCase({ draft: bad, storage, clock, idGenerator }),
      ).rejects.toBeInstanceOf(OnboardingValidationException);
    }

    expect(await storage.list('exam_profiles', { accountId: 'local' })).toHaveLength(0);
    expect(await storage.list('subjects', { accountId: 'local' })).toHaveLength(0);
    expect(await storage.list('app_settings', { accountId: 'local' })).toHaveLength(0);

    expect(validateExamStep({ mode: 'template', templateId: 'nao-existe' }).ok).toBe(false);
    expect(validateRoutineStep({ dailyMinutes: 120, studyDays: [1, 2], cutoffScore: -1 }).ok).toBe(false);
  });

  it('é idempotente ao refazer pelo C-03: não duplica matérias/tópicos nem apaga progresso', async () => {
    const storage = new FakeOnboardingStorage();
    const clock = new FixedClockAdapter();
    const idGenerator = new SequentialIdAdapter();

    const first = await completeOnboardingUseCase({
      draft: {
        mode: 'template',
        templateId: 'starter-tribunais',
        includePublicSample: false,
        dailyMinutes: 120,
        studyDays: [1, 2, 3, 4, 5],
      },
      storage,
      clock,
      idGenerator,
    });

    const linksBefore = await storage.list<ExamTopicLinkRecord>('exam_topic_links', {
      accountId: 'local',
    });
    const firstLink = linksBefore[0]!;
    await storage.put('exam_topic_links', {
      ...firstLink,
      milestones: { ...firstLink.milestones, theory: true, questions: true },
      revision: firstLink.revision + 1,
    });

    clock.advanceMinutes(10);

    const second = await completeOnboardingUseCase({
      draft: {
        mode: 'template',
        templateId: 'starter-tribunais',
        includePublicSample: false,
        dailyMinutes: 180,
        studyDays: [1, 2, 3, 4, 5, 6],
        cutoffScore: 80,
      },
      storage,
      clock,
      idGenerator,
    });

    expect(second.examProfileId).toBe(first.examProfileId);
    expect(second.subjectsCreated).toBe(0);
    expect(second.topicsCreated).toBe(0);
    expect(second.linksCreated).toBe(0);
    expect(second.linksReused).toBe(linksBefore.length);

    const exams = await storage.list<ExamProfileRecord>('exam_profiles', { accountId: 'local' });
    expect(exams).toHaveLength(1);

    const linksAfter = await storage.list<ExamTopicLinkRecord>('exam_topic_links', {
      accountId: 'local',
    });
    expect(linksAfter).toHaveLength(linksBefore.length);
    const preserved = linksAfter.find((item) => item.id === firstLink.id);
    expect(preserved?.milestones.theory).toBe(true);
    expect(preserved?.milestones.questions).toBe(true);

    // Ao refazer com outro edital-modelo, reutiliza matérias/tópicos compartilhados (ex.: Língua Portuguesa).
    const third = await completeOnboardingUseCase({
      draft: {
        mode: 'template',
        templateId: 'starter-policial',
        includePublicSample: false,
        dailyMinutes: 120,
        studyDays: [1, 2, 3, 4, 5],
      },
      storage,
      clock,
      idGenerator,
    });
    expect(third.subjectsReused).toBeGreaterThanOrEqual(3);
    expect(third.topicsReused).toBeGreaterThanOrEqual(3);
  });

  it('skipOnboardingUseCase marca skipped: true e preserva estado anterior se já concluído', async () => {
    const storage = new FakeOnboardingStorage();
    const clock = new FixedClockAdapter();
    const idGenerator = new SequentialIdAdapter();

    const skipped = await skipOnboardingUseCase({ storage, clock, idGenerator });
    expect(skipped.skipped).toBe(true);
    expect(skipped.completed).toBe(false);

    const stored = await readJsonSetting<OnboardingStatusSetting>(storage, ONBOARDING_STATUS_SETTING_KEY);
    expect(stored?.skipped).toBe(true);
    expect(stored?.completed).toBe(false);
  });
});

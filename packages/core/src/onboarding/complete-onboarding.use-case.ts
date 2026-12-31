import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { ExamProfileRecord } from '../settings/local-settings.types';
import {
  ONBOARDING_STATUS_SETTING_KEY,
  STUDY_ROUTINE_SETTING_KEY,
  validateOnboardingDraft,
  type OnboardingDraft,
  type OnboardingStatusSetting,
  type OnboardingValidationError,
  type StudyRoutineSetting,
} from './onboarding.schema';
import {
  STARTER_PUBLIC_SAMPLE_PACK,
  findStarterTemplateById,
} from './starter-catalog.data';
import type {
  ExamTopicLinkRecord,
  StarterArea,
  StarterExamTemplate,
  StarterPublicPack,
  StarterQuestionRecord,
  SubjectRecord,
  TopicRecord,
} from './starter-catalog.types';

const DEFAULT_ACCOUNT_ID: AccountId = 'local';
const LOCAL_MODE_SETTING_KEY = 'local_mode_accepted';
const ACTIVE_EXAM_SETTING_KEY = 'active_exam_profile';

const AREA_TO_CATEGORY: Readonly<Record<StarterArea, string>> = {
  tribunais: 'Tribunais',
  policial: 'Policial',
  fiscal: 'Fiscal',
  administrativo: 'Administrativa',
  bancario: 'Bancária',
};

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export class OnboardingValidationException extends Error {
  readonly errors: readonly OnboardingValidationError[];

  constructor(errors: readonly OnboardingValidationError[]) {
    super(errors[0]?.message ?? 'Revise os dados da configuração inicial.');
    this.name = 'OnboardingValidationException';
    this.errors = errors;
  }
}

export interface CompleteOnboardingInput {
  readonly draft: OnboardingDraft;
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId?: AccountId;
  readonly preferredMode?: 'local' | 'ai';
  readonly publicPack?: StarterPublicPack;
}

export interface CompleteOnboardingResult {
  readonly examProfileId: EntityId;
  readonly subjectsCreated: number;
  readonly subjectsReused: number;
  readonly topicsCreated: number;
  readonly topicsReused: number;
  readonly linksCreated: number;
  readonly linksReused: number;
  readonly questionsCreated: number;
  readonly questionsReused: number;
  readonly onboardingStatus: OnboardingStatusSetting;
  readonly studyRoutine: StudyRoutineSetting;
}

export interface SkipOnboardingInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId?: AccountId;
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

async function readSettingValue(
  storage: StoragePort,
  accountId: AccountId,
  key: string,
): Promise<AppSettingRecord | null> {
  const rows = await storage.list<AppSettingRecord>('app_settings', { accountId });
  return rows.find((item) => item.key === key) ?? null;
}

async function upsertSetting(
  storage: StoragePort,
  idGenerator: IdGeneratorPort,
  accountId: AccountId,
  key: string,
  value: string,
  nowIso: string,
): Promise<void> {
  const existing = await readSettingValue(storage, accountId, key);
  const record: AppSettingRecord = {
    id: existing?.id ?? idGenerator.generate(),
    accountId,
    key,
    value,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
  };
  await storage.put('app_settings', record);
}

async function readOnboardingStatus(
  storage: StoragePort,
  accountId: AccountId,
): Promise<OnboardingStatusSetting | null> {
  const record = await readSettingValue(storage, accountId, ONBOARDING_STATUS_SETTING_KEY);
  if (!record) {
    return null;
  }
  try {
    const parsed = JSON.parse(record.value) as Partial<OnboardingStatusSetting>;
    if (typeof parsed.completed !== 'boolean' || typeof parsed.skipped !== 'boolean') {
      return null;
    }
    return {
      completed: parsed.completed,
      skipped: parsed.skipped,
      ...(typeof parsed.completedAt === 'string' ? { completedAt: parsed.completedAt } : {}),
      ...(typeof parsed.activeExamProfileId === 'string'
        ? { activeExamProfileId: parsed.activeExamProfileId }
        : {}),
      ...(typeof parsed.includePublicSample === 'boolean'
        ? { includePublicSample: parsed.includePublicSample }
        : {}),
      ...(parsed.publicPackId !== undefined ? { publicPackId: parsed.publicPackId } : {}),
      ...(parsed.preferredMode === 'local' || parsed.preferredMode === 'ai'
        ? { preferredMode: parsed.preferredMode }
        : {}),
      ...(parsed.templateExamIds && typeof parsed.templateExamIds === 'object'
        ? { templateExamIds: parsed.templateExamIds }
        : {}),
    };
  } catch {
    return null;
  }
}

function buildExamProfileRecord(
  params: {
    readonly existing: ExamProfileRecord | null;
    readonly template: StarterExamTemplate | null;
    readonly draft: OnboardingDraft;
    readonly accountId: AccountId;
    readonly nowIso: string;
    readonly idGenerator: IdGeneratorPort;
  },
): ExamProfileRecord {
  const { existing, template, draft, accountId, nowIso, idGenerator } = params;
  const boardValue = template ? template.defaultBoard : draft.board?.trim();
  const examDateValue = draft.examDate?.trim() || existing?.examDate || null;

  return {
    id: existing?.id ?? idGenerator.generate(),
    accountId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    name: template ? template.label : (draft.customName ?? '').trim(),
    category: template ? AREA_TO_CATEGORY[template.area] : existing?.category ?? 'Geral',
    questionFormat: template
      ? template.scoringMode === 'cebraspe'
        ? 'cebraspe'
        : 'auto'
      : existing?.questionFormat ?? 'auto',
    targetExam: template ? template.label : (draft.customName ?? '').trim(),
    level: template ? template.level : existing?.level ?? 'superior',
    aiGuidelines: existing?.aiGuidelines ?? '',
    radarArea: template ? template.label : existing?.radarArea ?? 'Geral',
    radarKeywords:
      existing && existing.radarKeywords.length > 0
        ? existing.radarKeywords
        : template
          ? [template.area]
          : [],
    ...(boardValue ? { board: boardValue } : {}),
    examDate: examDateValue,
    status: 'active',
  };
}

export async function completeOnboardingUseCase(
  input: CompleteOnboardingInput,
): Promise<CompleteOnboardingResult> {
  const validation = validateOnboardingDraft(input.draft);
  if (!validation.ok) {
    throw new OnboardingValidationException(validation.errors);
  }

  const draft = validation.data;
  const accountId = input.accountId ?? DEFAULT_ACCOUNT_ID;
  const nowIso = input.clock.nowIso();
  const { storage, idGenerator } = input;
  const pack = input.publicPack ?? STARTER_PUBLIC_SAMPLE_PACK;
  const template =
    draft.mode === 'template' && draft.templateId
      ? (findStarterTemplateById(draft.templateId) ?? null)
      : null;

  const [previousStatus, existingExams, existingSubjects, existingTopics, existingLinks] =
    await Promise.all([
      readOnboardingStatus(storage, accountId),
      storage.list<ExamProfileRecord>('exam_profiles', { accountId }),
      storage.list<SubjectRecord>('subjects', { accountId }),
      storage.list<TopicRecord>('topics', { accountId }),
      storage.list<ExamTopicLinkRecord>('exam_topic_links', { accountId }),
    ]);

  const mappedTemplateExamId = template
    ? previousStatus?.templateExamIds?.[template.id]
    : undefined;
  const existingExam = template
    ? (existingExams.find((exam) => exam.id === mappedTemplateExamId) ??
        existingExams.find((exam) => normalizeName(exam.name) === normalizeName(template.label)) ??
        null)
    : (existingExams.find(
        (exam) => normalizeName(exam.name) === normalizeName(draft.customName ?? ''),
      ) ?? null);

  const savedExam = await storage.put(
    'exam_profiles',
    buildExamProfileRecord({
      existing: existingExam,
      template,
      draft,
      accountId,
      nowIso,
      idGenerator,
    }),
  );

  const subjectsByKey = new Map<string, SubjectRecord>();
  for (const subject of existingSubjects) {
    if (subject.canonicalKey) {
      subjectsByKey.set(subject.canonicalKey, subject);
    }
  }
  const topicsByKey = new Map<string, TopicRecord>();
  for (const topic of existingTopics) {
    if (topic.canonicalKey) {
      topicsByKey.set(topic.canonicalKey, topic);
    }
  }
  const linksByKey = new Map<string, ExamTopicLinkRecord>();
  for (const link of existingLinks) {
    if (link.canonicalKey) {
      linksByKey.set(link.canonicalKey, link);
    }
  }

  let subjectsCreated = 0;
  let subjectsReused = 0;
  let topicsCreated = 0;
  let topicsReused = 0;
  let linksCreated = 0;
  let linksReused = 0;

  if (template) {
    const newSubjects: SubjectRecord[] = [];
    const newTopics: TopicRecord[] = [];
    const newLinks: ExamTopicLinkRecord[] = [];

    for (const subjectSeed of template.subjects) {
      const subjectKey = subjectSeed.key;
      let subjectRecord = subjectsByKey.get(subjectKey);
      if (subjectRecord) {
        subjectsReused += 1;
      } else {
        subjectRecord = {
          id: idGenerator.generate(),
          accountId,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          revision: 1,
          canonicalKey: subjectKey,
          name: subjectSeed.name,
          weight: subjectSeed.weight,
        };
        subjectsByKey.set(subjectKey, subjectRecord);
        newSubjects.push(subjectRecord);
        subjectsCreated += 1;
      }

      for (const topicSeed of subjectSeed.topics) {
        const topicKey = `${subjectKey}:${topicSeed.key}`;
        let topicRecord = topicsByKey.get(topicKey);
        if (topicRecord) {
          topicsReused += 1;
        } else {
          topicRecord = {
            id: idGenerator.generate(),
            accountId,
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
            revision: 1,
            subjectId: subjectRecord.id,
            canonicalKey: topicKey,
            name: topicSeed.name,
            weight: topicSeed.weight,
          };
          topicsByKey.set(topicKey, topicRecord);
          newTopics.push(topicRecord);
          topicsCreated += 1;
        }

        const linkKey = `${savedExam.id}:${topicKey}`;
        if (linksByKey.has(linkKey)) {
          linksReused += 1;
        } else {
          const linkRecord: ExamTopicLinkRecord = {
            id: idGenerator.generate(),
            accountId,
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
            revision: 1,
            examProfileId: savedExam.id,
            subjectId: subjectRecord.id,
            topicId: topicRecord.id,
            canonicalKey: linkKey,
            weight: topicSeed.weight,
            decoupled: false,
            milestones: {
              theory: false,
              questions: false,
              review1: false,
              review2: false,
              review3: false,
            },
          };
          linksByKey.set(linkKey, linkRecord);
          newLinks.push(linkRecord);
          linksCreated += 1;
        }
      }
    }

    if (newSubjects.length > 0) {
      await storage.putMany('subjects', newSubjects);
    }
    if (newTopics.length > 0) {
      await storage.putMany('topics', newTopics);
    }
    if (newLinks.length > 0) {
      await storage.putMany('exam_topic_links', newLinks);
    }
  }

  let questionsCreated = 0;
  let questionsReused = 0;

  if (draft.includePublicSample && pack.items.length > 0) {
    const existingQuestions = await storage.list<StarterQuestionRecord>('questions', { accountId });
    const existingQuestionKeys = new Set(existingQuestions.map((item) => item.canonicalKey));
    const newQuestions: StarterQuestionRecord[] = [];

    for (const item of pack.items) {
      const canonicalKey = `${pack.id}:${item.key}`;
      if (existingQuestionKeys.has(canonicalKey)) {
        questionsReused += 1;
        continue;
      }
      newQuestions.push({
        id: idGenerator.generate(),
        accountId,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        revision: 1,
        canonicalKey,
        sourcePackId: pack.id,
        isRemovable: true,
        area: item.area,
        board: item.board,
        year: item.year,
        organ: item.organ,
        role: item.role,
        subjectKey: item.subjectKey,
        topicKey: item.topicKey,
        statement: item.statement,
        answerKey: item.answerKey,
        sourceUrl: item.sourceUrl,
        answerStatus: 'valid',
      });
      existingQuestionKeys.add(canonicalKey);
      questionsCreated += 1;
    }

    if (newQuestions.length > 0) {
      await storage.putMany('questions', newQuestions);
    }
  }

  const nextTemplateExamIds: Record<string, EntityId> = {
    ...(previousStatus?.templateExamIds ?? {}),
    ...(template ? { [template.id]: savedExam.id } : {}),
  };

  const onboardingStatus: OnboardingStatusSetting = {
    completed: true,
    skipped: false,
    completedAt: nowIso,
    activeExamProfileId: savedExam.id,
    includePublicSample: draft.includePublicSample,
    publicPackId: draft.includePublicSample ? pack.id : null,
    preferredMode: input.preferredMode ?? 'local',
    ...(Object.keys(nextTemplateExamIds).length > 0
      ? { templateExamIds: nextTemplateExamIds }
      : {}),
  };

  const studyRoutine: StudyRoutineSetting = {
    dailyMinutes: draft.dailyMinutes,
    studyDays: draft.studyDays,
    ...(draft.cutoffScore !== undefined ? { cutoffScore: draft.cutoffScore } : {}),
    updatedAt: nowIso,
  };

  await upsertSetting(
    storage,
    idGenerator,
    accountId,
    ONBOARDING_STATUS_SETTING_KEY,
    JSON.stringify(onboardingStatus),
    nowIso,
  );
  await upsertSetting(
    storage,
    idGenerator,
    accountId,
    STUDY_ROUTINE_SETTING_KEY,
    JSON.stringify(studyRoutine),
    nowIso,
  );
  await upsertSetting(
    storage,
    idGenerator,
    accountId,
    ACTIVE_EXAM_SETTING_KEY,
    savedExam.id,
    nowIso,
  );
  await upsertSetting(storage, idGenerator, accountId, LOCAL_MODE_SETTING_KEY, 'true', nowIso);

  return {
    examProfileId: savedExam.id,
    subjectsCreated,
    subjectsReused,
    topicsCreated,
    topicsReused,
    linksCreated,
    linksReused,
    questionsCreated,
    questionsReused,
    onboardingStatus,
    studyRoutine,
  };
}

export async function skipOnboardingUseCase(
  input: SkipOnboardingInput,
): Promise<OnboardingStatusSetting> {
  const accountId = input.accountId ?? DEFAULT_ACCOUNT_ID;
  const nowIso = input.clock.nowIso();
  const previous = await readOnboardingStatus(input.storage, accountId);

  const nextStatus: OnboardingStatusSetting = {
    completed: previous?.completed ?? false,
    skipped: true,
    ...(previous?.completedAt ? { completedAt: previous.completedAt } : {}),
    ...(previous?.activeExamProfileId
      ? { activeExamProfileId: previous.activeExamProfileId }
      : {}),
    ...(previous?.includePublicSample !== undefined
      ? { includePublicSample: previous.includePublicSample }
      : {}),
    ...(previous?.publicPackId !== undefined ? { publicPackId: previous.publicPackId } : {}),
    ...(previous?.preferredMode ? { preferredMode: previous.preferredMode } : {}),
    ...(previous?.templateExamIds ? { templateExamIds: previous.templateExamIds } : {}),
  };

  await upsertSetting(
    input.storage,
    input.idGenerator,
    accountId,
    ONBOARDING_STATUS_SETTING_KEY,
    JSON.stringify(nextStatus),
    nowIso,
  );
  await upsertSetting(
    input.storage,
    input.idGenerator,
    accountId,
    LOCAL_MODE_SETTING_KEY,
    'true',
    nowIso,
  );

  return nextStatus;
}

import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import {
  countCompletedMilestones,
  examProgress,
  mergeMilestonesUnion,
  subjectProgress,
  topicProgress,
} from './progress';
import {
  EXAM_SUBJECTS_SETTING_PREFIX,
  createEmptyMilestones,
  getSubjectCanonicalKey,
  normalizeSlugKey,
  type CatalogTopicSuggestion,
  type ExamProfile,
  type ExamSyllabusSnapshot,
  type ExamTopicLink,
  type Subject,
  type SubjectSnapshotItem,
  type Topic,
  type TopicDetailSnapshot,
  type TopicMilestones,
  type TopicSnapshotItem,
  type TopicWeight,
} from './syllabus.types';

const MAX_NAME_LENGTH = 120;
const MAX_NOTES_LENGTH = 5000;

interface SettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export interface AddSubjectToExamInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly name: string;
  readonly weight: TopicWeight;
}

export interface AddTopicToExamInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly subjectName: string;
  readonly topicName: string;
  readonly weight: TopicWeight;
}

export interface UpdateTopicLinkWeightInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly linkId: EntityId;
  readonly weight: TopicWeight;
}

export interface UpdateTopicLinkNotesInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly linkId: EntityId;
  readonly notes: string;
}

export interface DeleteTopicLinkInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly linkId: EntityId;
}

export interface GetExamSyllabusSnapshotInput {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}

export interface GetTopicDetailInput {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly linkOrTopicId: EntityId;
}

function validateLabel(raw: string, label: string): { readonly name: string; readonly key: string } {
  const name = raw.trim();
  if (name.length === 0) {
    throw new Error(`Informe o nome ${label}.`);
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new Error(`O nome ${label} deve ter no máximo ${MAX_NAME_LENGTH} caracteres.`);
  }
  const key = normalizeSlugKey(name);
  if (key.length === 0) {
    throw new Error(`Informe um nome válido ${label}.`);
  }
  return { name, key };
}

async function readSetting(
  storage: StoragePort,
  accountId: AccountId,
  key: string,
): Promise<SettingRecord | null> {
  const rows = await storage.list<SettingRecord>('app_settings', { accountId });
  return rows.find((item) => item.key === key) ?? null;
}

async function readExamSubjectIds(
  storage: StoragePort,
  accountId: AccountId,
  examProfileId: EntityId,
): Promise<EntityId[]> {
  const setting = await readSetting(
    storage,
    accountId,
    `${EXAM_SUBJECTS_SETTING_PREFIX}${examProfileId}`,
  );
  if (!setting) {
    return [];
  }
  try {
    const parsed = JSON.parse(setting.value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  } catch {
    return [];
  }
}

async function saveExamSubjectIds(
  storage: StoragePort,
  idGenerator: IdGeneratorPort,
  accountId: AccountId,
  examProfileId: EntityId,
  subjectIds: readonly EntityId[],
  nowIso: string,
): Promise<void> {
  const key = `${EXAM_SUBJECTS_SETTING_PREFIX}${examProfileId}`;
  const existing = await readSetting(storage, accountId, key);
  const unique = Array.from(new Set(subjectIds));
  const record: SettingRecord = {
    id: existing?.id ?? idGenerator.generate(),
    accountId,
    key,
    value: JSON.stringify(unique),
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
  };
  await storage.put('app_settings', record);
}

export async function addSubjectToExamUseCase(
  input: AddSubjectToExamInput,
): Promise<Subject> {
  const { storage, clock, idGenerator, accountId, examProfileId, weight } = input;
  const { name, key } = validateLabel(input.name, 'da matéria');

  const exam = await storage.getById<ExamProfile>('exam_profiles', accountId, examProfileId);
  if (!exam) {
    throw new Error('Concurso não encontrado nesta conta.');
  }

  const [allSubjects, allLinks, explicitIds] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    readExamSubjectIds(storage, accountId, examProfileId),
  ]);

  const linkedSubjectIds = new Set([
    ...explicitIds,
    ...allLinks
      .filter((link) => link.examProfileId === examProfileId)
      .map((link) => link.subjectId),
  ]);

  const existingSubject = allSubjects.find(
    (subject) => getSubjectCanonicalKey(subject) === key,
  );
  if (existingSubject && linkedSubjectIds.has(existingSubject.id)) {
    throw new Error(`A matéria "${name}" já existe neste concurso.`);
  }

  const nowIso = clock.nowIso();
  const savedSubject =
    existingSubject ??
    (await storage.put<Subject>('subjects', {
      id: idGenerator.generate(),
      accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      canonicalKey: key,
      key,
      name,
      weight,
    }));

  await saveExamSubjectIds(
    storage,
    idGenerator,
    accountId,
    examProfileId,
    [...explicitIds, savedSubject.id],
    nowIso,
  );

  return savedSubject;
}

export async function addTopicToExamUseCase(
  input: AddTopicToExamInput,
): Promise<ExamTopicLink> {
  const { storage, clock, idGenerator, accountId, examProfileId, weight } = input;
  const subjectInfo = validateLabel(input.subjectName, 'da matéria');
  const topicInfo = validateLabel(input.topicName, 'do tópico');

  const exam = await storage.getById<ExamProfile>('exam_profiles', accountId, examProfileId);
  if (!exam) {
    throw new Error('Concurso não encontrado nesta conta.');
  }

  const [allSubjects, allTopics, allLinks, allExams, explicitIds] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    storage.list<ExamProfile>('exam_profiles', { accountId }),
    readExamSubjectIds(storage, accountId, examProfileId),
  ]);

  const nowIso = clock.nowIso();

  let subject = allSubjects.find((item) => getSubjectCanonicalKey(item) === subjectInfo.key);
  if (!subject) {
    subject = await storage.put<Subject>('subjects', {
      id: idGenerator.generate(),
      accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      canonicalKey: subjectInfo.key,
      key: subjectInfo.key,
      name: subjectInfo.name,
      weight,
    });
  }

  if (!explicitIds.includes(subject.id)) {
    await saveExamSubjectIds(
      storage,
      idGenerator,
      accountId,
      examProfileId,
      [...explicitIds, subject.id],
      nowIso,
    );
  }

  const topicCanonicalKey = `${subjectInfo.key}:${topicInfo.key}`;
  let topic = allTopics.find(
    (item) =>
      item.canonicalKey === topicCanonicalKey ||
      (item.subjectId === subject.id && normalizeSlugKey(item.name) === topicInfo.key),
  );
  if (!topic) {
    topic = await storage.put<Topic>('topics', {
      id: idGenerator.generate(),
      accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      subjectId: subject.id,
      canonicalKey: topicCanonicalKey,
      key: topicInfo.key,
      name: topicInfo.name,
      weight,
    });
  }

  const duplicateLink = allLinks.find(
    (link) => link.examProfileId === examProfileId && link.topicId === topic.id,
  );
  if (duplicateLink) {
    throw new Error(`O tópico "${topicInfo.name}" já está cadastrado nesta matéria.`);
  }

  // Herda por união otimista os marcos já concluídos em vínculos compartilhados ativos.
  const activeExamIds = new Set(
    allExams.filter((item) => item.status === 'active').map((item) => item.id),
  );
  let initialMilestones: TopicMilestones = createEmptyMilestones();
  for (const link of allLinks) {
    if (
      link.topicId === topic.id &&
      !link.decoupled &&
      activeExamIds.has(link.examProfileId)
    ) {
      initialMilestones = mergeMilestonesUnion(initialMilestones, link.milestones);
    }
  }

  const linkRecord: ExamTopicLink = {
    id: idGenerator.generate(),
    accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    examProfileId,
    subjectId: subject.id,
    topicId: topic.id,
    canonicalKey: `${examProfileId}:${topicCanonicalKey}`,
    weight,
    decoupled: false,
    milestones: initialMilestones,
  };

  return storage.put('exam_topic_links', linkRecord);
}

export async function updateTopicLinkWeightUseCase(
  input: UpdateTopicLinkWeightInput,
): Promise<ExamTopicLink> {
  const { storage, clock, accountId, linkId, weight } = input;
  const existing = await storage.getById<ExamTopicLink>('exam_topic_links', accountId, linkId);
  if (!existing) {
    throw new Error('Vínculo de tópico não encontrado nesta conta.');
  }

  const updated: ExamTopicLink = {
    ...existing,
    weight,
    updatedAt: clock.nowIso(),
    revision: existing.revision + 1,
  };

  return storage.put('exam_topic_links', updated);
}

export async function updateTopicLinkNotesUseCase(
  input: UpdateTopicLinkNotesInput,
): Promise<ExamTopicLink> {
  const { storage, clock, accountId, linkId, notes } = input;
  if (notes.length > MAX_NOTES_LENGTH) {
    throw new Error(`As anotações devem ter no máximo ${MAX_NOTES_LENGTH} caracteres.`);
  }

  const existing = await storage.getById<ExamTopicLink>('exam_topic_links', accountId, linkId);
  if (!existing) {
    throw new Error('Vínculo de tópico não encontrado nesta conta.');
  }

  const updated: ExamTopicLink = {
    ...existing,
    notes,
    updatedAt: clock.nowIso(),
    revision: existing.revision + 1,
  };

  return storage.put('exam_topic_links', updated);
}

export async function deleteTopicLinkUseCase(
  input: DeleteTopicLinkInput,
): Promise<void> {
  const { storage, clock, accountId, linkId } = input;
  const existing = await storage.getById<ExamTopicLink>('exam_topic_links', accountId, linkId);
  if (!existing) {
    throw new Error('Vínculo de tópico não encontrado nesta conta.');
  }
  await storage.softDelete('exam_topic_links', accountId, linkId, clock.nowIso());
}

export async function getExamSyllabusSnapshotUseCase(
  input: GetExamSyllabusSnapshotInput,
): Promise<ExamSyllabusSnapshot | null> {
  const { storage, accountId, examProfileId } = input;
  const examProfile = await storage.getById<ExamProfile>(
    'exam_profiles',
    accountId,
    examProfileId,
  );
  if (!examProfile) {
    return null;
  }

  const [allExams, allSubjects, allTopics, allLinks, explicitSubjectIds] = await Promise.all([
    storage.list<ExamProfile>('exam_profiles', { accountId }),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    readExamSubjectIds(storage, accountId, examProfileId),
  ]);

  const activeExamsById = new Map<EntityId, ExamProfile>();
  for (const exam of allExams) {
    if (exam.status === 'active') {
      activeExamsById.set(exam.id, exam);
    }
  }

  const sharedByTopicId = new Map<EntityId, { count: number; names: string[] }>();
  for (const link of allLinks) {
    const owner = activeExamsById.get(link.examProfileId);
    if (!owner) {
      continue;
    }
    const current = sharedByTopicId.get(link.topicId) ?? { count: 0, names: [] };
    if (!current.names.includes(owner.name)) {
      current.count += 1;
      current.names.push(owner.name);
    }
    sharedByTopicId.set(link.topicId, current);
  }

  const subjectsById = new Map(allSubjects.map((subject) => [subject.id, subject]));
  const topicsById = new Map(allTopics.map((topic) => [topic.id, topic]));

  const examLinks = allLinks.filter((link) => link.examProfileId === examProfileId);
  const linksBySubjectId = new Map<EntityId, ExamTopicLink[]>();
  const includedSubjectIds = new Set<EntityId>(explicitSubjectIds);

  for (const link of examLinks) {
    includedSubjectIds.add(link.subjectId);
    const list = linksBySubjectId.get(link.subjectId) ?? [];
    list.push(link);
    linksBySubjectId.set(link.subjectId, list);
  }

  const subjects: SubjectSnapshotItem[] = [];
  for (const subjectId of includedSubjectIds) {
    const subject = subjectsById.get(subjectId);
    if (!subject) {
      continue;
    }
    const sLinks = linksBySubjectId.get(subjectId) ?? [];
    const topicItems: TopicSnapshotItem[] = [];
    for (const link of sLinks) {
      const topic = topicsById.get(link.topicId);
      if (!topic) {
        continue;
      }
      const shareInfo = sharedByTopicId.get(link.topicId) ?? {
        count: 1,
        names: [examProfile.name],
      };
      topicItems.push({
        link,
        topic,
        progress: topicProgress(link.milestones),
        completedMilestones: countCompletedMilestones(link.milestones),
        sharedExamCount: shareInfo.count,
        sharedExamNames: shareInfo.names,
      });
    }
    topicItems.sort((a, b) => a.topic.name.localeCompare(b.topic.name, 'pt-BR'));

    subjects.push({
      subject,
      weight: subject.weight,
      progress: subjectProgress(sLinks),
      topics: topicItems,
    });
  }

  subjects.sort((a, b) => a.subject.name.localeCompare(b.subject.name, 'pt-BR'));

  const totalTopics = examLinks.length;
  const completedTopics = examLinks.filter(
    (link) => countCompletedMilestones(link.milestones) === 5,
  ).length;

  return {
    examProfile,
    examProgress: examProgress(examLinks),
    totalTopics,
    completedTopics,
    subjects,
  };
}

export async function getTopicDetailUseCase(
  input: GetTopicDetailInput,
): Promise<TopicDetailSnapshot | null> {
  const { storage, accountId, examProfileId, linkOrTopicId } = input;
  const [allExams, allSubjects, allTopics, allLinks] = await Promise.all([
    storage.list<ExamProfile>('exam_profiles', { accountId }),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
  ]);

  const examLinks = allLinks.filter((link) => link.examProfileId === examProfileId);
  const targetLink =
    examLinks.find((link) => link.id === linkOrTopicId) ??
    examLinks.find((link) => link.topicId === linkOrTopicId) ??
    allLinks.find((link) => link.id === linkOrTopicId);
  if (!targetLink) {
    return null;
  }

  const examProfile = allExams.find((exam) => exam.id === targetLink.examProfileId);
  const subject = allSubjects.find((item) => item.id === targetLink.subjectId);
  const topic = allTopics.find((item) => item.id === targetLink.topicId);
  if (!examProfile || !subject || !topic) {
    return null;
  }

  const activeExamsById = new Map<EntityId, ExamProfile>();
  for (const exam of allExams) {
    if (exam.status === 'active') {
      activeExamsById.set(exam.id, exam);
    }
  }
  const sharedNames: string[] = [];
  for (const link of allLinks) {
    if (link.topicId !== targetLink.topicId) {
      continue;
    }
    const owner = activeExamsById.get(link.examProfileId);
    if (owner && !sharedNames.includes(owner.name)) {
      sharedNames.push(owner.name);
    }
  }

  return {
    examProfile,
    subject,
    topic,
    link: targetLink,
    progress: topicProgress(targetLink.milestones),
    completedMilestones: countCompletedMilestones(targetLink.milestones),
    sharedExamCount: Math.max(sharedNames.length, 1),
    sharedExamNames: sharedNames.length > 0 ? sharedNames : [examProfile.name],
  };
}

export async function listCatalogSuggestionsUseCase(
  storage: StoragePort,
  accountId: AccountId,
): Promise<readonly CatalogTopicSuggestion[]> {
  const [subjects, topics] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
  ]);
  const subjectsById = new Map(subjects.map((item) => [item.id, item]));
  const suggestions: CatalogTopicSuggestion[] = [];
  for (const topic of topics) {
    const subject = subjectsById.get(topic.subjectId);
    if (!subject) {
      continue;
    }
    suggestions.push({
      subjectId: subject.id,
      subjectKey: getSubjectCanonicalKey(subject),
      subjectName: subject.name,
      topicId: topic.id,
      topicKey: topic.canonicalKey || topic.key || normalizeSlugKey(topic.name),
      topicName: topic.name,
      weight: topic.weight,
    });
  }
  suggestions.sort((a, b) => {
    const bySubject = a.subjectName.localeCompare(b.subjectName, 'pt-BR');
    return bySubject !== 0 ? bySubject : a.topicName.localeCompare(b.topicName, 'pt-BR');
  });
  return suggestions;
}

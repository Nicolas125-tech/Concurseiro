import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import { mergeMilestonesUnion } from '../syllabus/progress';
import {
  EXAM_SUBJECTS_SETTING_PREFIX,
  createEmptyMilestones,
  getSubjectCanonicalKey,
  type ExamProfile,
  type ExamTopicLink,
  type Subject,
  type Topic,
  type TopicMilestones,
} from '../syllabus/syllabus.types';
import { normalizeKey } from './normalize-key';
import {
  SYLLABUS_MAX_SUBJECT_NAME_LENGTH,
  SYLLABUS_MAX_TOPIC_NAME_LENGTH,
  type CommitSyllabusImportSummary,
  type SyllabusImportDraft,
} from './syllabus-import.types';

interface SettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export interface CommitSyllabusImportInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly draft: SyllabusImportDraft;
}

function validateSubjectName(raw: string): { readonly name: string; readonly key: string } {
  const name = raw.trim();
  if (!name) {
    throw new Error('Informe o nome de todas as matérias antes de salvar.');
  }
  if (name.length > SYLLABUS_MAX_SUBJECT_NAME_LENGTH) {
    throw new Error(
      `O nome da matéria deve ter no máximo ${SYLLABUS_MAX_SUBJECT_NAME_LENGTH} caracteres.`,
    );
  }
  const key = normalizeKey(name);
  if (!key) {
    throw new Error(`Informe um nome válido para a matéria "${name}".`);
  }
  return { name, key };
}

function validateTopicName(raw: string): { readonly name: string; readonly key: string } {
  const name = raw.trim();
  if (!name) {
    throw new Error('Informe o nome de todos os tópicos selecionados antes de salvar.');
  }
  if (name.length > SYLLABUS_MAX_TOPIC_NAME_LENGTH) {
    throw new Error(
      `O nome do tópico deve ter no máximo ${SYLLABUS_MAX_TOPIC_NAME_LENGTH} caracteres.`,
    );
  }
  const key = normalizeKey(name);
  if (!key) {
    throw new Error(`Informe um nome válido para o tópico "${name}".`);
  }
  return { name, key };
}

function parseSubjectIds(raw: string | undefined): EntityId[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  } catch {
    return [];
  }
}

export async function commitSyllabusImportUseCase(
  input: CommitSyllabusImportInput,
): Promise<CommitSyllabusImportSummary> {
  const { storage, clock, idGenerator, accountId, draft } = input;
  const targetExamProfileId = draft.targetExamProfileId;

  const exam = await storage.getById<ExamProfile>('exam_profiles', accountId, targetExamProfileId);
  if (!exam) {
    throw new Error('Concurso alvo não encontrado nesta conta.');
  }

  const [allSubjects, allTopics, allLinks, allExams, allSettings] = await Promise.all([
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    storage.list<ExamProfile>('exam_profiles', { accountId }),
    storage.list<SettingRecord>('app_settings', { accountId }),
  ]);

  const activeExamIds = new Set(
    allExams.filter((item) => item.status === 'active').map((item) => item.id),
  );

  const subjectsByKey = new Map<string, Subject>();
  const subjectKeyById = new Map<EntityId, string>();
  for (const subject of allSubjects) {
    const sKey = getSubjectCanonicalKey(subject);
    subjectsByKey.set(sKey, subject);
    subjectKeyById.set(subject.id, sKey);
  }

  const topicsByCanonicalKey = new Map<string, Topic>();
  const topicsBySubjectIdAndKey = new Map<string, Topic>();
  for (const topic of allTopics) {
    const tKey = topic.key || normalizeKey(topic.name);
    topicsBySubjectIdAndKey.set(`${topic.subjectId}::${tKey}`, topic);
    if (topic.canonicalKey) {
      topicsByCanonicalKey.set(topic.canonicalKey, topic);
    }
    const parentSubjectKey = subjectKeyById.get(topic.subjectId);
    if (parentSubjectKey) {
      topicsByCanonicalKey.set(`${parentSubjectKey}:${tKey}`, topic);
    }
  }

  const targetLinkedTopicIds = new Set<EntityId>();
  const sharedMilestonesByTopicId = new Map<EntityId, TopicMilestones>();
  for (const link of allLinks) {
    if (link.examProfileId === targetExamProfileId) {
      targetLinkedTopicIds.add(link.topicId);
    }
    if (!link.decoupled && activeExamIds.has(link.examProfileId)) {
      const current = sharedMilestonesByTopicId.get(link.topicId) ?? createEmptyMilestones();
      sharedMilestonesByTopicId.set(
        link.topicId,
        mergeMilestonesUnion(current, link.milestones),
      );
    }
  }

  const settingKey = `${EXAM_SUBJECTS_SETTING_PREFIX}${targetExamProfileId}`;
  const existingSetting = allSettings.find((item) => item.key === settingKey) ?? null;
  const examSubjectIds = new Set<EntityId>(parseSubjectIds(existingSetting?.value));
  const initialSubjectIdCount = examSubjectIds.size;

  const nowIso = clock.nowIso();
  const subjectsToCreate: Subject[] = [];
  const topicsToCreate: Topic[] = [];
  const linksToCreate: ExamTopicLink[] = [];
  const stagedTopicKeys = new Set<string>();

  let createdSubjects = 0;
  let createdTopics = 0;
  let linkedExistingTopics = 0;
  let skippedDuplicates = 0;

  // Fase 1: validar e preparar tudo em memória antes de qualquer escrita.
  for (const draftSubject of draft.subjects) {
    const selectedTopics = draftSubject.topics.filter((topic) => topic.selected);
    if (selectedTopics.length === 0) {
      continue;
    }

    const { name: subjectName, key: subjectKey } = validateSubjectName(draftSubject.name);
    let subject = subjectsByKey.get(subjectKey);

    const pendingSubjectTopics: {
      readonly name: string;
      readonly key: string;
      readonly weight: ExamTopicLink['weight'];
    }[] = [];

    for (const draftTopic of selectedTopics) {
      const { name: topicName, key: topicKey } = validateTopicName(draftTopic.name);
      pendingSubjectTopics.push({ name: topicName, key: topicKey, weight: draftTopic.weight });
    }

    for (const item of pendingSubjectTopics) {
      const canonicalKey = `${subjectKey}:${item.key}`;
      if (stagedTopicKeys.has(canonicalKey)) {
        skippedDuplicates += 1;
        continue;
      }

      const existingTopic =
        topicsByCanonicalKey.get(canonicalKey) ??
        (subject ? topicsBySubjectIdAndKey.get(`${subject.id}::${item.key}`) : undefined);

      if (existingTopic && targetLinkedTopicIds.has(existingTopic.id)) {
        skippedDuplicates += 1;
        stagedTopicKeys.add(canonicalKey);
        continue;
      }

      if (!subject) {
        subject = {
          id: idGenerator.generate(),
          accountId,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          revision: 1,
          canonicalKey: subjectKey,
          key: subjectKey,
          name: subjectName,
          weight: item.weight,
        };
        subjectsByKey.set(subjectKey, subject);
        subjectKeyById.set(subject.id, subjectKey);
        subjectsToCreate.push(subject);
        createdSubjects += 1;
      }

      examSubjectIds.add(subject.id);

      let topic = existingTopic;
      if (topic) {
        linkedExistingTopics += 1;
      } else {
        topic = {
          id: idGenerator.generate(),
          accountId,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          revision: 1,
          subjectId: subject.id,
          canonicalKey,
          key: item.key,
          name: item.name,
          weight: item.weight,
        };
        topicsByCanonicalKey.set(canonicalKey, topic);
        topicsBySubjectIdAndKey.set(`${subject.id}::${item.key}`, topic);
        topicsToCreate.push(topic);
        createdTopics += 1;
      }

      targetLinkedTopicIds.add(topic.id);
      stagedTopicKeys.add(canonicalKey);

      const initialMilestones =
        sharedMilestonesByTopicId.get(topic.id) ?? createEmptyMilestones();

      linksToCreate.push({
        id: idGenerator.generate(),
        accountId,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        revision: 1,
        examProfileId: targetExamProfileId,
        subjectId: subject.id,
        topicId: topic.id,
        canonicalKey: `${targetExamProfileId}:${canonicalKey}`,
        weight: item.weight,
        decoupled: false,
        milestones: initialMilestones,
      });
    }
  }

  // Fase 2: escrita em lote apenas após validação completa.
  if (subjectsToCreate.length > 0) {
    await storage.putMany('subjects', subjectsToCreate);
  }
  if (topicsToCreate.length > 0) {
    await storage.putMany('topics', topicsToCreate);
  }
  if (linksToCreate.length > 0) {
    await storage.putMany('exam_topic_links', linksToCreate);
  }
  if (examSubjectIds.size !== initialSubjectIdCount) {
    const settingRecord: SettingRecord = {
      id: existingSetting?.id ?? idGenerator.generate(),
      accountId,
      key: settingKey,
      value: JSON.stringify(Array.from(examSubjectIds)),
      createdAt: existingSetting?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: (existingSetting?.revision ?? 0) + 1,
    };
    await storage.put('app_settings', settingRecord);
  }

  return {
    createdSubjects,
    createdTopics,
    linkedExistingTopics,
    skippedDuplicates,
  };
}

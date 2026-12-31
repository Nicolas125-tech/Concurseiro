import {
  addSubjectToExamUseCase,
  addTopicToExamUseCase,
  archiveExamProfileUseCase,
  createExamProfileUseCase,
  decoupleTopicUseCase,
  deleteExamProfileUseCase,
  deleteTopicLinkUseCase,
  getActiveExamProfileId,
  getExamSyllabusSnapshotUseCase,
  getTopicDetailUseCase,
  listCatalogSuggestionsUseCase,
  setActiveExamProfileUseCase,
  toggleMilestoneUseCase,
  updateExamProfileUseCase,
  updateTopicLinkNotesUseCase,
  updateTopicLinkWeightUseCase,
  type CatalogTopicSuggestion,
  type DeleteExamProfileResult,
  type ExamProfile,
  type ExamSyllabusSnapshot,
  type ExamTopicLink,
  type MilestoneKey,
  type Subject,
  type ToggleMilestoneResult,
  type TopicDetailSnapshot,
  type TopicWeight,
  type UpsertExamProfileInput,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  listExamProfiles,
  queryClient,
  storageAdapter,
} from './storage-client';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

const CRYPTO_ID_GENERATOR: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return `syl-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  },
};

export const syllabusQueryKeys = {
  examProfiles: (accountId: string) => ['syllabus', accountId, 'exam-profiles'] as const,
  activeExamId: (accountId: string) => ['syllabus', accountId, 'active-exam-id'] as const,
  catalog: (accountId: string) => ['syllabus', accountId, 'catalog'] as const,
  snapshot: (accountId: string, examProfileId: string | null) =>
    ['syllabus', accountId, examProfileId ?? 'none', 'snapshot'] as const,
  topicDetail: (accountId: string, examProfileId: string | null, linkOrTopicId: string) =>
    ['syllabus', accountId, examProfileId ?? 'none', 'topic', linkOrTopicId] as const,
};

export async function invalidateSyllabusQueries(
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
  targetClient = queryClient,
): Promise<void> {
  await targetClient.invalidateQueries({
    queryKey: ['syllabus', accountId],
  });
}

export async function fetchActiveExamProfiles(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly ExamProfile[]> {
  return listExamProfiles(storage, accountId);
}

export async function fetchActiveExamProfileId(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<string | null> {
  return getActiveExamProfileId(storage, accountId);
}

export async function activateExamProfile(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<string> {
  return setActiveExamProfileUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId,
    examProfileId,
  });
}

export async function createSyllabusExamProfile(
  input: UpsertExamProfileInput,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamProfile> {
  return createExamProfileUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId,
    input,
  });
}

export async function updateSyllabusExamProfile(
  examProfileId: string,
  input: UpsertExamProfileInput,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamProfile> {
  return updateExamProfileUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    examProfileId,
    input,
  });
}

export async function archiveSyllabusExamProfile(
  examProfileId: string,
  archived: boolean,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamProfile> {
  return archiveExamProfileUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    examProfileId,
    archived,
  });
}

export async function deleteSyllabusExamProfile(
  examProfileId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<DeleteExamProfileResult> {
  return deleteExamProfileUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId,
    examProfileId,
  });
}

export async function fetchExamSyllabusSnapshot(
  examProfileId: string | null,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamSyllabusSnapshot | null> {
  if (!examProfileId) {
    return null;
  }
  return getExamSyllabusSnapshotUseCase({
    storage,
    accountId,
    examProfileId,
  });
}

export async function fetchTopicDetailSnapshot(
  examProfileId: string | null,
  linkOrTopicId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<TopicDetailSnapshot | null> {
  if (!examProfileId) {
    const allLinks = await storage.list<ExamTopicLink>('exam_topic_links', { accountId });
    const match =
      allLinks.find((item) => item.id === linkOrTopicId) ??
      allLinks.find((item) => item.topicId === linkOrTopicId);
    if (!match) {
      return null;
    }
    return getTopicDetailUseCase({
      storage,
      accountId,
      examProfileId: match.examProfileId,
      linkOrTopicId: match.id,
    });
  }
  return getTopicDetailUseCase({
    storage,
    accountId,
    examProfileId,
    linkOrTopicId,
  });
}

export async function fetchCatalogSuggestions(
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<readonly CatalogTopicSuggestion[]> {
  return listCatalogSuggestionsUseCase(storage, accountId);
}

export async function addSyllabusSubject(
  params: {
    readonly examProfileId: string;
    readonly name: string;
    readonly weight: TopicWeight;
  },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<Subject> {
  return addSubjectToExamUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId,
    examProfileId: params.examProfileId,
    name: params.name,
    weight: params.weight,
  });
}

export async function addSyllabusTopic(
  params: {
    readonly examProfileId: string;
    readonly subjectName: string;
    readonly topicName: string;
    readonly weight: TopicWeight;
  },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamTopicLink> {
  return addTopicToExamUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    idGenerator: CRYPTO_ID_GENERATOR,
    accountId,
    examProfileId: params.examProfileId,
    subjectName: params.subjectName,
    topicName: params.topicName,
    weight: params.weight,
  });
}

export async function toggleTopicMilestone(
  params: {
    readonly linkId: string;
    readonly milestone: MilestoneKey;
    readonly value?: boolean;
  },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ToggleMilestoneResult> {
  return toggleMilestoneUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    linkId: params.linkId,
    milestone: params.milestone,
    ...(params.value !== undefined ? { value: params.value } : {}),
  });
}

export async function setTopicLinkDecoupled(
  params: {
    readonly linkId: string;
    readonly decoupled: boolean;
  },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamTopicLink> {
  return decoupleTopicUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    linkId: params.linkId,
    decoupled: params.decoupled,
  });
}

export async function changeTopicLinkWeight(
  params: {
    readonly linkId: string;
    readonly weight: TopicWeight;
  },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamTopicLink> {
  return updateTopicLinkWeightUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    linkId: params.linkId,
    weight: params.weight,
  });
}

export async function saveTopicLinkNotes(
  params: {
    readonly linkId: string;
    readonly notes: string;
  },
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<ExamTopicLink> {
  return updateTopicLinkNotesUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    linkId: params.linkId,
    notes: params.notes,
  });
}

export async function removeTopicLink(
  linkId: string,
  storage: StoragePort = storageAdapter,
  accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
): Promise<void> {
  await deleteTopicLinkUseCase({
    storage,
    clock: SYSTEM_CLOCK,
    accountId,
    linkId,
  });
}

export function resolveEffectiveActiveExamId(
  profiles: readonly ExamProfile[],
  storedId: string | null,
  preferredId: string | null,
): string | null {
  const activeProfiles = profiles.filter((profile) => profile.status === 'active');
  if (activeProfiles.length === 0) {
    return null;
  }
  if (preferredId && activeProfiles.some((profile) => profile.id === preferredId)) {
    return preferredId;
  }
  if (storedId && activeProfiles.some((profile) => profile.id === storedId)) {
    return storedId;
  }
  return activeProfiles[0]?.id ?? null;
}

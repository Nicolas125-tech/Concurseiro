import type { AccountId, EntityId } from '../ports/storage.port';
import {
  getSubjectCanonicalKey,
  type ExamTopicLink,
  type Subject,
  type Topic,
} from '../syllabus/syllabus.types';
import { normalizeKey } from './normalize-key';
import type {
  DraftSubject,
  DraftTopic,
  ImportDiffSummary,
  RawDraftSubjectInput,
} from './syllabus-import.types';

export interface ComputeSyllabusDiffInput {
  readonly accountId: AccountId;
  readonly targetExamProfileId: EntityId;
  readonly draftSubjects: readonly RawDraftSubjectInput[];
  readonly existingSubjects: readonly Subject[];
  readonly existingTopics: readonly Topic[];
  readonly existingLinks: readonly ExamTopicLink[];
}

export function computeSyllabusDiff(
  input: ComputeSyllabusDiffInput,
): readonly DraftSubject[] {
  const {
    accountId,
    targetExamProfileId,
    draftSubjects,
    existingSubjects,
    existingTopics,
    existingLinks,
  } = input;

  const subjectsByKey = new Map<string, Subject>();
  for (const subject of existingSubjects) {
    if (subject.accountId !== accountId || subject.deletedAt) {
      continue;
    }
    subjectsByKey.set(getSubjectCanonicalKey(subject), subject);
  }

  const topicsByCanonicalKey = new Map<string, Topic>();
  const topicsBySubjectIdAndKey = new Map<string, Topic>();
  const subjectKeyById = new Map<EntityId, string>();
  for (const [sKey, subject] of subjectsByKey.entries()) {
    subjectKeyById.set(subject.id, sKey);
  }

  for (const topic of existingTopics) {
    if (topic.accountId !== accountId || topic.deletedAt) {
      continue;
    }
    if (topic.canonicalKey) {
      topicsByCanonicalKey.set(topic.canonicalKey, topic);
    }
    const topicSlug = topic.key || normalizeKey(topic.name);
    topicsBySubjectIdAndKey.set(`${topic.subjectId}::${topicSlug}`, topic);
    const parentSubjectKey = subjectKeyById.get(topic.subjectId);
    if (parentSubjectKey) {
      topicsByCanonicalKey.set(`${parentSubjectKey}:${topicSlug}`, topic);
    }
  }

  const targetLinkedTopicIds = new Set<EntityId>();
  for (const link of existingLinks) {
    if (
      link.accountId === accountId &&
      !link.deletedAt &&
      link.examProfileId === targetExamProfileId
    ) {
      targetLinkedTopicIds.add(link.topicId);
    }
  }

  const seenDraftTopicKeysBySubject = new Map<string, Set<string>>();
  const result: DraftSubject[] = [];

  for (let sIdx = 0; sIdx < draftSubjects.length; sIdx += 1) {
    const rawSubject = draftSubjects[sIdx];
    if (!rawSubject) {
      continue;
    }
    const subjectName = rawSubject.name.trim();
    const subjectKey = normalizeKey(subjectName);
    if (!subjectName || !subjectKey) {
      continue;
    }

    const existingSubject = subjectsByKey.get(subjectKey);
    const seenTopicKeys = seenDraftTopicKeysBySubject.get(subjectKey) ?? new Set<string>();
    seenDraftTopicKeysBySubject.set(subjectKey, seenTopicKeys);

    const draftTopics: DraftTopic[] = [];
    for (let tIdx = 0; tIdx < rawSubject.topics.length; tIdx += 1) {
      const rawTopic = rawSubject.topics[tIdx];
      if (!rawTopic) {
        continue;
      }
      const topicName = rawTopic.name.trim();
      const topicKey = normalizeKey(topicName);
      if (!topicName || !topicKey) {
        continue;
      }

      const canonicalKey = `${subjectKey}:${topicKey}`;
      const existingTopic =
        topicsByCanonicalKey.get(canonicalKey) ??
        (existingSubject
          ? topicsBySubjectIdAndKey.get(`${existingSubject.id}::${topicKey}`)
          : undefined);

      const tempId = rawTopic.tempId ?? `top-${sIdx}-${tIdx}`;
      const weight = rawTopic.weight ?? 'medium';

      if (existingTopic && targetLinkedTopicIds.has(existingTopic.id)) {
        draftTopics.push({
          tempId,
          name: topicName,
          weight,
          selected: false,
          status: 'duplicate',
          existingTopicId: existingTopic.id,
        });
        seenTopicKeys.add(topicKey);
        continue;
      }

      if (seenTopicKeys.has(topicKey)) {
        draftTopics.push({
          tempId,
          name: topicName,
          weight,
          selected: false,
          status: 'duplicate',
          ...(existingTopic ? { existingTopicId: existingTopic.id } : {}),
        });
        continue;
      }

      seenTopicKeys.add(topicKey);

      if (existingTopic) {
        draftTopics.push({
          tempId,
          name: topicName,
          weight,
          selected: rawTopic.selected ?? true,
          status: 'link_existing',
          existingTopicId: existingTopic.id,
        });
      } else {
        draftTopics.push({
          tempId,
          name: topicName,
          weight,
          selected: rawTopic.selected ?? true,
          status: 'new',
        });
      }
    }

    if (draftTopics.length === 0) {
      continue;
    }

    result.push({
      tempId: rawSubject.tempId ?? `subj-${sIdx}`,
      name: subjectName,
      ...(existingSubject ? { existingSubjectId: existingSubject.id } : {}),
      topics: draftTopics,
    });
  }

  return result;
}

export function summarizeSyllabusDiff(
  subjects: readonly DraftSubject[],
): ImportDiffSummary {
  let totalNew = 0;
  let totalLinkExisting = 0;
  let totalDuplicate = 0;
  let selectedNew = 0;
  let selectedLinkExisting = 0;
  let totalSelected = 0;
  let totalIgnored = 0;

  for (const subject of subjects) {
    for (const topic of subject.topics) {
      if (topic.status === 'new') {
        totalNew += 1;
      } else if (topic.status === 'link_existing') {
        totalLinkExisting += 1;
      } else {
        totalDuplicate += 1;
      }

      if (topic.selected && topic.status !== 'duplicate') {
        totalSelected += 1;
        if (topic.status === 'new') {
          selectedNew += 1;
        } else {
          selectedLinkExisting += 1;
        }
      } else {
        totalIgnored += 1;
      }
    }
  }

  return {
    totalNew,
    totalLinkExisting,
    totalDuplicate,
    selectedNew,
    selectedLinkExisting,
    totalSelected,
    totalIgnored,
  };
}

import type { AccountId, ClockPort, EntityId, StoragePort } from '../ports';
import type { ExamProfile, ExamTopicLink, MilestoneKey } from './syllabus.types';

export interface ToggleMilestoneInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly linkId: EntityId;
  readonly milestone: MilestoneKey;
  readonly value?: boolean;
}

export interface ToggleMilestoneResult {
  readonly updatedTarget: ExamTopicLink;
  readonly propagatedLinks: readonly ExamTopicLink[];
  readonly sharedActiveCount: number;
}

export async function toggleMilestoneUseCase(
  input: ToggleMilestoneInput,
): Promise<ToggleMilestoneResult> {
  const { storage, clock, accountId, linkId, milestone } = input;
  const target = await storage.getById<ExamTopicLink>('exam_topic_links', accountId, linkId);
  if (!target) {
    throw new Error('Vínculo de tópico não encontrado nesta conta.');
  }

  const nowIso = clock.nowIso();
  const nextValue = input.value ?? !target.milestones[milestone];

  const updatedTarget: ExamTopicLink = {
    ...target,
    milestones: {
      ...target.milestones,
      [milestone]: nextValue,
    },
    updatedAt: nowIso,
    revision: target.revision + 1,
  };

  const [allLinks, allExams] = await Promise.all([
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    storage.list<ExamProfile>('exam_profiles', { accountId }),
  ]);

  const activeExamIds = new Set(
    allExams.filter((exam) => exam.status === 'active').map((exam) => exam.id),
  );

  const sameTopicActiveLinks = allLinks.filter(
    (link) => link.topicId === target.topicId && activeExamIds.has(link.examProfileId),
  );
  const sharedActiveCount = sameTopicActiveLinks.length;

  const propagatedLinks: ExamTopicLink[] = [];
  if (!target.decoupled) {
    for (const other of sameTopicActiveLinks) {
      if (other.id === target.id || other.decoupled) {
        continue;
      }
      if (other.milestones[milestone] === nextValue) {
        continue;
      }
      // Propaga apenas o marco alterado mantendo pesos, notas e demais marcos intactos.
      const nextOther: ExamTopicLink = {
        ...other,
        milestones: {
          ...other.milestones,
          [milestone]: nextValue,
        },
        updatedAt: nowIso,
        revision: other.revision + 1,
      };
      propagatedLinks.push(nextOther);
    }
  }

  const recordsToSave = [updatedTarget, ...propagatedLinks];
  await storage.putMany('exam_topic_links', recordsToSave);

  return {
    updatedTarget,
    propagatedLinks,
    sharedActiveCount,
  };
}

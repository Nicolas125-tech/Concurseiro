import type { AccountId, ClockPort, EntityId, StoragePort } from '../ports';
import type { ExamTopicLink } from './syllabus.types';

export interface DecoupleTopicInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly linkId: EntityId;
  readonly decoupled: boolean;
}

export async function decoupleTopicUseCase(
  input: DecoupleTopicInput,
): Promise<ExamTopicLink> {
  const { storage, clock, accountId, linkId, decoupled } = input;
  const target = await storage.getById<ExamTopicLink>('exam_topic_links', accountId, linkId);
  if (!target) {
    throw new Error('Vínculo de tópico não encontrado nesta conta.');
  }

  const updated: ExamTopicLink = {
    ...target,
    decoupled,
    updatedAt: clock.nowIso(),
    revision: target.revision + 1,
  };

  return storage.put('exam_topic_links', updated);
}

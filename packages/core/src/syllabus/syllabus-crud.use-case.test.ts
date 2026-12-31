import { describe, expect, it } from 'vitest';
import {
  addSubjectToExamUseCase,
  addTopicToExamUseCase,
  createExamProfileUseCase,
  deleteTopicLinkUseCase,
  getExamSyllabusSnapshotUseCase,
  getTopicDetailUseCase,
  toggleMilestoneUseCase,
  updateTopicLinkWeightUseCase,
  type Topic,
} from './index';
import { createSyllabusTestDeps } from './syllabus-fake-storage';

function createDeterministicDeps() {
  return createSyllabusTestDeps('crud-id');
}

describe('syllabus-crud use cases', () => {
  it('compartilha matéria e tópico entre concursos, herda progresso existente e impede duplicidade no mesmo concurso', async () => {
    const { storage, clock, idGenerator } = createDeterministicDeps();

    const trf = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TRF', scoringMode: 'standard', level: 'superior' },
    });
    const tse = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TSE', scoringMode: 'standard', level: 'superior' },
    });

    const linkTrf = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'high',
    });

    await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: linkTrf.id,
      milestone: 'theory',
      value: true,
    });

    // Duplicidade no mesmo concurso deve falhar
    await expect(
      addTopicToExamUseCase({
        storage,
        clock,
        idGenerator,
        accountId: 'local',
        examProfileId: trf.id,
        subjectName: 'Direito Administrativo',
        topicName: 'atos administrativos',
        weight: 'medium',
      }),
    ).rejects.toThrow(/já está cadastrado/i);

    // Mesmo tópico em TSE reutiliza catálogo e herda avanço compartilhado
    const linkTse = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: tse.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'low',
    });
    expect(linkTse.subjectId).toBe(linkTrf.subjectId);
    expect(linkTse.topicId).toBe(linkTrf.topicId);
    expect(linkTse.weight).toBe('low');
    expect(linkTse.milestones.theory).toBe(true);

    const snapshot = await getExamSyllabusSnapshotUseCase({
      storage,
      accountId: 'local',
      examProfileId: tse.id,
    });
    expect(snapshot).not.toBeNull();
    expect(snapshot?.subjects).toHaveLength(1);
    expect(snapshot?.subjects[0]?.progress).toBe(20);
    expect(snapshot?.examProgress).toBe(20);
    expect(snapshot?.subjects[0]?.topics[0]?.sharedExamCount).toBe(2);

    // Alterar peso em TSE não altera TRF
    await updateTopicLinkWeightUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: linkTse.id,
      weight: 'medium',
    });

    const detailTrf = await getTopicDetailUseCase({
      storage,
      accountId: 'local',
      examProfileId: trf.id,
      linkOrTopicId: linkTrf.id,
    });
    const detailTse = await getTopicDetailUseCase({
      storage,
      accountId: 'local',
      examProfileId: tse.id,
      linkOrTopicId: linkTse.topicId,
    });
    expect(detailTrf?.link.weight).toBe('high');
    expect(detailTse?.link.weight).toBe('medium');
    expect(detailTrf?.sharedExamCount).toBe(2);
    expect(
      await getTopicDetailUseCase({
        storage,
        accountId: 'local',
        examProfileId: trf.id,
        linkOrTopicId: 'inexistente',
      }),
    ).toBeNull();
  });

  it('valida duplicidade de matéria no mesmo concurso e preserva tópico ao remover vínculo de um concurso', async () => {
    const { storage, clock, idGenerator } = createDeterministicDeps();

    const trf = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TRF', scoringMode: 'standard', level: 'superior' },
    });
    const tse = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TSE', scoringMode: 'standard', level: 'superior' },
    });

    const subject = await addSubjectToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      name: 'Direito Constitucional',
      weight: 'high',
    });
    expect(subject.canonicalKey).toBe('direito-constitucional');

    await expect(
      addSubjectToExamUseCase({
        storage,
        clock,
        idGenerator,
        accountId: 'local',
        examProfileId: trf.id,
        name: 'direito constitucional',
        weight: 'medium',
      }),
    ).rejects.toThrow(/já existe/i);

    const trfLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      subjectName: 'Direito Constitucional',
      topicName: 'Direitos Fundamentais',
      weight: 'high',
    });
    const tseLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: tse.id,
      subjectName: 'Direito Constitucional',
      topicName: 'Direitos Fundamentais',
      weight: 'high',
    });

    await deleteTopicLinkUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
    });

    expect(await storage.getById<Topic>('topics', 'local', tseLink.topicId)).not.toBeNull();
    const detailTse = await getTopicDetailUseCase({
      storage,
      accountId: 'local',
      examProfileId: tse.id,
      linkOrTopicId: tseLink.id,
    });
    expect(detailTse?.sharedExamCount).toBe(1);
  });
});

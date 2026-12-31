import { describe, expect, it } from 'vitest';
import {
  addTopicToExamUseCase,
  createExamProfileUseCase,
  decoupleTopicUseCase,
  toggleMilestoneUseCase,
  topicProgress,
  updateTopicLinkNotesUseCase,
  type ExamTopicLink,
} from './index';
import { createSyllabusTestDeps } from './syllabus-fake-storage';

function createDeterministicDeps() {
  return createSyllabusTestDeps('id');
}

describe('toggleMilestoneUseCase e decoupleTopicUseCase', () => {
  it('propaga marcos entre concursos ativos compartilhados sem alterar pesos nem notas', async () => {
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
      input: { name: 'TSE', scoringMode: 'cebraspe', level: 'superior' },
    });

    const trfLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'high',
    });
    const tseLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: tse.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'low',
    });

    expect(tseLink.topicId).toBe(trfLink.topicId);

    await updateTopicLinkNotesUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      notes: 'Revisar súmulas no TRF',
    });
    await updateTopicLinkNotesUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: tseLink.id,
      notes: 'Focar em certo ou errado no TSE',
    });

    // Marca teoria e questões em TRF -> propaga para TSE
    await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'theory',
      value: true,
    });
    const step2 = await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'questions',
      value: true,
    });

    expect(step2.propagatedLinks).toHaveLength(1);
    const refreshedTrf = await storage.getById<ExamTopicLink>('exam_topic_links', 'local', trfLink.id);
    const refreshedTse = await storage.getById<ExamTopicLink>('exam_topic_links', 'local', tseLink.id);

    expect(topicProgress(refreshedTrf!.milestones)).toBe(40);
    expect(topicProgress(refreshedTse!.milestones)).toBe(40);
    expect(refreshedTrf?.weight).toBe('high');
    expect(refreshedTse?.weight).toBe('low');
    expect(refreshedTrf?.notes).toBe('Revisar súmulas no TRF');
    expect(refreshedTse?.notes).toBe('Focar em certo ou errado no TSE');
  });

  it('mantém união otimista sem sobrescrever marcos já concluídos no outro vínculo', async () => {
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

    const trfLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'high',
    });
    const tseLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: tse.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'medium',
    });

    // Simula estado divergente pré-existente (TSE já concluiu review1)
    await storage.put('exam_topic_links', {
      ...tseLink,
      milestones: { ...tseLink.milestones, review1: true },
    });

    await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'theory',
      value: true,
    });

    const afterTse = await storage.getById<ExamTopicLink>('exam_topic_links', 'local', tseLink.id);
    expect(afterTse?.milestones.theory).toBe(true);
    expect(afterTse?.milestones.review1).toBe(true);
  });

  it('isola alterações quando o tópico é desacoplado em um concurso', async () => {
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

    const trfLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'high',
    });
    const tseLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: tse.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'medium',
    });

    await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'theory',
      value: true,
    });
    await toggleMilestoneUseCase({
      storage,
      clock,
      idGenerator: undefined,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'questions',
      value: true,
    } as Parameters<typeof toggleMilestoneUseCase>[0]);

    const decoupled = await decoupleTopicUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: tseLink.id,
      decoupled: true,
    });
    expect(decoupled.decoupled).toBe(true);

    const tseStep = await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: tseLink.id,
      milestone: 'review1',
      value: true,
    });
    expect(tseStep.propagatedLinks).toHaveLength(0);

    const trfAfter = await storage.getById<ExamTopicLink>('exam_topic_links', 'local', trfLink.id);
    const tseAfter = await storage.getById<ExamTopicLink>('exam_topic_links', 'local', tseLink.id);
    expect(topicProgress(trfAfter!.milestones)).toBe(40);
    expect(topicProgress(tseAfter!.milestones)).toBe(60);

    // Alteração em TRF não deve afetar TSE desacoplado
    await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'review2',
      value: true,
    });
    const tseFinal = await storage.getById<ExamTopicLink>('exam_topic_links', 'local', tseLink.id);
    expect(tseFinal?.milestones.review2).toBe(false);
    expect(topicProgress(tseFinal!.milestones)).toBe(60);
  });

  it('não propaga marcos para concursos arquivados nem entre contas diferentes', async () => {
    const { storage, clock, idGenerator } = createDeterministicDeps();

    const trf = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TRF', scoringMode: 'standard', level: 'superior' },
    });
    const archivedExam = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TRE Antigo', scoringMode: 'standard', level: 'superior', status: 'archived' },
    });
    const otherAccExam = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'acc-2',
      input: { name: 'TRF', scoringMode: 'standard', level: 'superior' },
    });

    const trfLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'high',
    });
    const archivedLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: archivedExam.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'low',
    });
    const otherAccLink = await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'acc-2',
      examProfileId: otherAccExam.id,
      subjectName: 'Direito Administrativo',
      topicName: 'Atos Administrativos',
      weight: 'high',
    });

    const result = await toggleMilestoneUseCase({
      storage,
      clock,
      accountId: 'local',
      linkId: trfLink.id,
      milestone: 'theory',
      value: true,
    });

    expect(result.propagatedLinks).toHaveLength(0);
    const archivedAfter = await storage.getById<ExamTopicLink>(
      'exam_topic_links',
      'local',
      archivedLink.id,
    );
    const otherAccAfter = await storage.getById<ExamTopicLink>(
      'exam_topic_links',
      'acc-2',
      otherAccLink.id,
    );
    expect(archivedAfter?.milestones.theory).toBe(false);
    expect(otherAccAfter?.milestones.theory).toBe(false);
  });

  it('rejeita linkId inexistente ou de outra conta', async () => {
    const { storage, clock } = createDeterministicDeps();

    await expect(
      toggleMilestoneUseCase({
        storage,
        clock,
        accountId: 'local',
        linkId: 'inexistente',
        milestone: 'theory',
      }),
    ).rejects.toThrow(/vínculo|tópico/i);

    await expect(
      decoupleTopicUseCase({
        storage,
        clock,
        accountId: 'local',
        linkId: 'inexistente',
        decoupled: true,
      }),
    ).rejects.toThrow(/vínculo|tópico/i);
  });
});

import { describe, expect, it } from 'vitest';
import {
  addTopicToExamUseCase,
  archiveExamProfileUseCase,
  createExamProfileUseCase,
  deleteExamProfileUseCase,
  getActiveExamProfileId,
  setActiveExamProfileUseCase,
  updateExamProfileUseCase,
  type ExamProfile,
  type ExamTopicLink,
  type Subject,
  type Topic,
} from './index';
import { createSyllabusTestDeps } from './syllabus-fake-storage';

function createDeterministicDeps() {
  return createSyllabusTestDeps('exam-id');
}

describe('examProfileUseCase', () => {
  it('cria, edita, arquiva e impede duplicidade de nome ativo (case-insensitive)', async () => {
    const { storage, clock, idGenerator } = createDeterministicDeps();

    const trf = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: {
        name: '  TRF 4ª Região  ',
        board: ' FCC ',
        examDate: '2027-05-20',
        cutoffScore: 78,
        scoringMode: 'standard',
        level: 'superior',
      },
    });
    expect(trf.name).toBe('TRF 4ª Região');
    expect(trf.board).toBe('FCC');
    expect(trf.cutoffScore).toBe(78);
    expect(trf.questionFormat).toBe('auto');

    await expect(
      createExamProfileUseCase({
        storage,
        clock,
        idGenerator,
        accountId: 'local',
        input: { name: 'trf 4ª região', scoringMode: 'standard', level: 'superior' },
      }),
    ).rejects.toThrow(/já existe/i);

    const updated = await updateExamProfileUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: trf.id,
      input: {
        name: 'TRF 4ª Região',
        board: 'Cebraspe',
        cutoffScore: 82,
        scoringMode: 'cebraspe',
        level: 'superior',
      },
    });
    expect(updated.board).toBe('Cebraspe');
    expect(updated.cutoffScore).toBe(82);
    expect(updated.scoringMode).toBe('cebraspe');
    expect(updated.questionFormat).toBe('cebraspe');

    const archived = await archiveExamProfileUseCase({
      storage,
      clock,
      accountId: 'local',
      examProfileId: trf.id,
      archived: true,
    });
    expect(archived.status).toBe('archived');
  });

  it('soft-delete de concurso preserva matérias e tópicos compartilhados com outro concurso ativo', async () => {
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

    await setActiveExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
    });
    expect(await getActiveExamProfileId(storage, 'local')).toBe(trf.id);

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

    const delResult = await deleteExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: trf.id,
    });

    expect(delResult.nextActiveExamProfileId).toBe(tse.id);
    expect(await getActiveExamProfileId(storage, 'local')).toBe(tse.id);

    expect(await storage.getById<ExamProfile>('exam_profiles', 'local', trf.id)).toBeNull();
    expect(await storage.getById<ExamTopicLink>('exam_topic_links', 'local', trfLink.id)).toBeNull();

    // Matéria, tópico e vínculo de TSE permanecem intactos
    expect(await storage.getById<Subject>('subjects', 'local', tseLink.subjectId)).not.toBeNull();
    expect(await storage.getById<Topic>('topics', 'local', tseLink.topicId)).not.toBeNull();
    expect(await storage.getById<ExamTopicLink>('exam_topic_links', 'local', tseLink.id)).not.toBeNull();
  });

  it('rejeita arquivar/excluir/ativar concurso inexistente', async () => {
    const { storage, clock, idGenerator } = createDeterministicDeps();

    await expect(
      setActiveExamProfileUseCase({
        storage,
        clock,
        idGenerator,
        accountId: 'local',
        examProfileId: 'missing',
      }),
    ).rejects.toThrow(/concurso/i);

    await expect(
      archiveExamProfileUseCase({
        storage,
        clock,
        accountId: 'local',
        examProfileId: 'missing',
        archived: true,
      }),
    ).rejects.toThrow(/concurso/i);
  });
});

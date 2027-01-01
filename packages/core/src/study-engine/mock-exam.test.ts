import { describe, expect, it } from 'vitest';
import type { ClockPort, EntityRecord, IdGeneratorPort, StoragePort } from '../ports';
import type { ExamPackage, Question } from '../question-bank/question-bank.types';
import {
  calculatePacing,
  computeMockExamSubjectBreakdown,
  filterEligibleMockExamQuestions,
  finishMockExamUseCase,
  getActiveMockExamUseCase,
  getMockExamWrongQuestionIds,
  listMockHistoryUseCase,
  saveMockAnswerUseCase,
  scoreMockExam,
  startMockExamUseCase,
  toggleMockPauseUseCase,
  type MockExamAnswer,
  type MockExamRun,
} from './index';

const BASE_ISO = '2027-01-01T12:00:00.000Z';
const BASE_MS = Date.parse(BASE_ISO);

function makeClock(initialMs = BASE_MS): ClockPort & { advance(ms: number): void } {
  let current = initialMs;
  return {
    nowMs: () => current,
    nowIso: () => new Date(current).toISOString(),
    advance(ms: number) {
      current += ms;
    },
  };
}

function makeIdGen(prefix = 'mock'): IdGeneratorPort {
  let seq = 0;
  return {
    generate: () => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
  };
}

function makeFakeStorage(): StoragePort {
  const tables = new Map<string, Map<string, EntityRecord>>();

  function getTable(collection: string): Map<string, EntityRecord> {
    let table = tables.get(collection);
    if (!table) {
      table = new Map();
      tables.set(collection, table);
    }
    return table;
  }

  return {
    async getById<T extends EntityRecord>(collection: string, accountId: string, id: string) {
      const rec = getTable(collection).get(id);
      if (!rec || rec.accountId !== accountId || rec.deletedAt) {
        return null;
      }
      return { ...rec } as T;
    },
    async list<T extends EntityRecord>(collection: string, options: { accountId: string; includeDeleted?: boolean }) {
      const out: T[] = [];
      for (const rec of getTable(collection).values()) {
        if (rec.accountId !== options.accountId) continue;
        if (!options.includeDeleted && rec.deletedAt) continue;
        out.push({ ...rec } as T);
      }
      return out;
    },
    async put<T extends EntityRecord>(collection: string, record: T) {
      const table = getTable(collection);
      if ('idempotencyKey' in record && typeof record.idempotencyKey === 'string') {
        for (const existing of table.values()) {
          if (
            existing.accountId === record.accountId &&
            'idempotencyKey' in existing &&
            existing.idempotencyKey === record.idempotencyKey &&
            existing.id !== record.id
          ) {
            return { ...existing } as unknown as T;
          }
        }
      }
      table.set(record.id, { ...record });
      return { ...record };
    },
    async putMany<T extends EntityRecord>(collection: string, records: readonly T[]) {
      const out: T[] = [];
      for (const rec of records) {
        out.push(await this.put(collection, rec));
      }
      return out;
    },
    async softDelete(collection: string, accountId: string, id: string, deletedAt: string) {
      const table = getTable(collection);
      const rec = table.get(id);
      if (!rec || rec.accountId !== accountId) return;
      table.set(id, { ...rec, deletedAt, updatedAt: deletedAt, revision: rec.revision + 1 });
    },
    async enqueueOutbox() {},
    async listPendingOutbox() {
      return [];
    },
    async markOutboxStatus() {},
    async getAppliedMigrations() {
      return [];
    },
    async clearAccountData(accountId: string) {
      for (const table of tables.values()) {
        for (const [id, rec] of table.entries()) {
          if (rec.accountId === accountId) {
            table.delete(id);
          }
        }
      }
    },
    async close() {},
  };
}

function makePackage(overrides: Partial<ExamPackage> = {}): ExamPackage {
  return {
    id: overrides.id ?? 'pkg-1',
    accountId: overrides.accountId ?? 'local',
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    revision: 1,
    title: overrides.title ?? 'TRF 2026',
    board: overrides.board ?? 'CEBRASPE',
    year: overrides.year ?? 2026,
    agency: overrides.agency ?? 'TRF',
    role: overrides.role ?? 'Analista',
    level: overrides.level ?? 'superior',
    format: overrides.format ?? 'cebraspe_tf',
    source: overrides.source ?? 'pdf_import',
    enabled: overrides.enabled ?? true,
    isRemovable: overrides.isRemovable ?? true,
    questionCount: overrides.questionCount ?? 10,
  };
}

function makeQuestion(index: number, overrides: Partial<Question> = {}): Question {
  const isTf = overrides.alternatives
    ? overrides.alternatives.some((a) => a.letter === 'C_TF' || a.letter === 'E_TF')
    : true;
  return {
    id: overrides.id ?? `q-${index}`,
    accountId: overrides.accountId ?? 'local',
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    revision: 1,
    examPackageId: overrides.examPackageId ?? 'pkg-1',
    questionNumber: overrides.questionNumber ?? index,
    statement: overrides.statement ?? `Questão real número ${index}.`,
    alternatives:
      overrides.alternatives ??
      (isTf
        ? [
            { letter: 'C_TF', text: 'Certo' },
            { letter: 'E_TF', text: 'Errado' },
          ]
        : [
            { letter: 'A', text: 'A' },
            { letter: 'B', text: 'B' },
            { letter: 'C', text: 'C' },
            { letter: 'D', text: 'D' },
          ]),
    officialAnswer: overrides.officialAnswer ?? 'C_TF',
    answerStatus: overrides.answerStatus ?? 'valid',
    board: overrides.board ?? 'CEBRASPE',
    year: overrides.year ?? 2026,
    agency: overrides.agency ?? 'TRF',
    role: overrides.role ?? 'Analista',
    subjectId: overrides.subjectId ?? 'subj-adm',
    topicId: overrides.topicId ?? 'top-1',
    assetIds: [],
    contentHash: String(index).padStart(64, 'a'),
    origin: overrides.origin ?? 'real_exam',
  };
}

function makeMcQuestion(index: number, overrides: Partial<Question> = {}): Question {
  return makeQuestion(index, {
    examPackageId: overrides.examPackageId ?? 'pkg-mc',
    alternatives: [
      { letter: 'A', text: 'Opção A' },
      { letter: 'B', text: 'Opção B' },
      { letter: 'C', text: 'Opção C' },
      { letter: 'D', text: 'Opção D' },
    ],
    officialAnswer: 'A',
    board: 'FGV',
    ...overrides,
  });
}

describe('scoreMockExam (puro)', () => {
  it('calcula formato standard: 10 itens (7 certas, 3 erradas) -> netScore 7, 70%', () => {
    const questions = Array.from({ length: 10 }, (_, idx) => makeMcQuestion(idx + 1));
    const answers: Record<string, MockExamAnswer> = {};
    for (let i = 1; i <= 10; i += 1) {
      answers[`q-${i}`] = {
        questionId: `q-${i}`,
        selectedOption: i <= 7 ? 'A' : 'B',
        isBlank: false,
        flaggedForReview: false,
      };
    }

    const score = scoreMockExam({
      format: 'standard',
      questions,
      answers,
      cutoffScore: 65,
      elapsedMs: 120_000,
    });

    expect(score).toEqual({
      totalQuestions: 10,
      answeredCount: 10,
      correctCount: 7,
      wrongCount: 3,
      blankCount: 0,
      annulledCount: 0,
      netScore: 7,
      netPercent: 70,
      cutoffDiff: 5,
      avgSecondsPerQuestion: 12,
    });
  });

  it('calcula formato cebraspe: 6 certas, 2 erradas, 2 em branco -> netScore 4, 40%, blankCount 2', () => {
    const questions = Array.from({ length: 10 }, (_, idx) => makeQuestion(idx + 1));
    const answers: Record<string, MockExamAnswer> = {};
    for (let i = 1; i <= 6; i += 1) {
      answers[`q-${i}`] = {
        questionId: `q-${i}`,
        selectedOption: 'C_TF',
        isBlank: false,
        flaggedForReview: false,
      };
    }
    for (let i = 7; i <= 8; i += 1) {
      answers[`q-${i}`] = {
        questionId: `q-${i}`,
        selectedOption: 'E_TF',
        isBlank: false,
        flaggedForReview: false,
      };
    }
    for (let i = 9; i <= 10; i += 1) {
      answers[`q-${i}`] = {
        questionId: `q-${i}`,
        selectedOption: null,
        isBlank: true,
        flaggedForReview: false,
      };
    }

    const score = scoreMockExam({
      format: 'cebraspe',
      questions,
      answers,
      cutoffScore: 55,
      elapsedMs: 300_000,
    });

    expect(score.correctCount).toBe(6);
    expect(score.wrongCount).toBe(2);
    expect(score.blankCount).toBe(2);
    expect(score.answeredCount).toBe(8);
    expect(score.netScore).toBe(4);
    expect(score.netPercent).toBe(40);
    expect(score.cutoffDiff).toBe(-15);
    expect(score.avgSecondsPerQuestion).toBe(30);
  });

  it('limita netPercent em 0% no cebraspe extremo (2 certas, 5 erradas, 3 em branco -> netScore -3)', () => {
    const questions = Array.from({ length: 10 }, (_, idx) => makeQuestion(idx + 1));
    const answers: Record<string, MockExamAnswer> = {};
    for (let i = 1; i <= 2; i += 1) {
      answers[`q-${i}`] = {
        questionId: `q-${i}`,
        selectedOption: 'C_TF',
        isBlank: false,
        flaggedForReview: false,
      };
    }
    for (let i = 3; i <= 7; i += 1) {
      answers[`q-${i}`] = {
        questionId: `q-${i}`,
        selectedOption: 'E_TF',
        isBlank: false,
        flaggedForReview: false,
      };
    }

    const score = scoreMockExam({
      format: 'cebraspe',
      questions,
      answers,
      cutoffScore: null,
      elapsedMs: 100_000,
    });

    expect(score.netScore).toBe(-3);
    expect(score.netPercent).toBe(0);
    expect(Number.isNaN(score.netPercent)).toBe(false);
    expect(score.blankCount).toBe(3);
    expect(score.cutoffDiff).toBeNull();
  });

  it('contabiliza questão anulada em annulledCount e nunca como erro nem penalidade', () => {
    const questions = [
      makeQuestion(1, { officialAnswer: 'C_TF', answerStatus: 'valid' }),
      makeQuestion(2, { officialAnswer: 'C_TF', answerStatus: 'valid' }),
      makeQuestion(3, { officialAnswer: 'C_TF', answerStatus: 'annulled' }),
      makeQuestion(4, { officialAnswer: 'E_TF', answerStatus: 'annulled' }),
    ];
    const answers: Record<string, MockExamAnswer> = {
      'q-1': { questionId: 'q-1', selectedOption: 'C_TF', isBlank: false, flaggedForReview: false },
      'q-2': { questionId: 'q-2', selectedOption: 'E_TF', isBlank: false, flaggedForReview: false },
      'q-3': { questionId: 'q-3', selectedOption: 'E_TF', isBlank: false, flaggedForReview: false },
    };

    const score = scoreMockExam({
      format: 'cebraspe',
      questions,
      answers,
      cutoffScore: undefined,
      elapsedMs: 80_000,
    });

    expect(score.annulledCount).toBe(2);
    expect(score.correctCount).toBe(1);
    expect(score.wrongCount).toBe(1);
    expect(score.blankCount).toBe(0);
    expect(score.netScore).toBe(0);
    expect(score.netPercent).toBe(0);
    expect(getMockExamWrongQuestionIds(questions, answers)).toEqual(['q-2']);
  });

  it('evita NaN quando todas as questões são anuladas ou lista vazia', () => {
    const allAnnulled = [makeQuestion(1, { answerStatus: 'annulled' })];
    const score = scoreMockExam({
      format: 'cebraspe',
      questions: allAnnulled,
      answers: {},
      cutoffScore: 50,
      elapsedMs: 0,
    });
    expect(score.netPercent).toBe(0);
    expect(score.cutoffDiff).toBe(-50);
    expect(score.avgSecondsPerQuestion).toBe(0);

    const breakdown = computeMockExamSubjectBreakdown({
      format: 'standard',
      questions: [
        makeMcQuestion(1, { subjectId: 'subj-a', officialAnswer: 'A' }),
        makeMcQuestion(2, { subjectId: 'subj-b', officialAnswer: 'A' }),
      ],
      answers: {
        'q-1': { questionId: 'q-1', selectedOption: 'A', isBlank: false, flaggedForReview: false },
        'q-2': { questionId: 'q-2', selectedOption: 'B', isBlank: false, flaggedForReview: false },
      },
      subjectNamesById: {
        'subj-a': 'Administrativo',
        'subj-b': 'Constitucional',
      },
    });
    expect(breakdown).toHaveLength(2);
    expect(breakdown[0]?.subjectName).toBe('Administrativo');
    expect(breakdown[0]?.netPercent).toBe(100);
    expect(breakdown[1]?.subjectName).toBe('Constitucional');
    expect(breakdown[1]?.netPercent).toBe(0);
  });
});

describe('calculatePacing (puro)', () => {
  it('dispara alerta quando tempo médio atual ultrapassa 1.15x do ritmo alvo', () => {
    const below = calculatePacing({
      durationMs: 600_000, // 60s alvo por questão
      totalQuestions: 10,
      elapsedMs: 69_000, // 69s = exatamente 1.15x (não ultrapassa)
      answeredCount: 1,
    });
    expect(below.targetSecondsPerQuestion).toBe(60);
    expect(below.isAboveTarget).toBe(false);

    const above = calculatePacing({
      durationMs: 600_000,
      totalQuestions: 10,
      elapsedMs: 70_000, // 70s > 69s
      answeredCount: 1,
    });
    expect(above.isAboveTarget).toBe(true);
    expect(above.currentAvgSecondsPerQuestion).toBe(70);
  });

  it('retorna alerta false com segurança quando não há questões respondidas ou duração é 0', () => {
    const empty = calculatePacing({
      durationMs: 0,
      totalQuestions: 0,
      elapsedMs: 50_000,
      answeredCount: 0,
    });
    expect(empty.isAboveTarget).toBe(false);
    expect(empty.targetSecondsPerQuestion).toBe(0);
    expect(empty.currentAvgSecondsPerQuestion).toBe(0);
  });
});

describe('filterEligibleMockExamQuestions & use-cases', () => {
  it('filtra apenas questões reais de pacotes ativos e respeita formato e matérias', () => {
    const pkgOn = makePackage({ id: 'pkg-on', enabled: true, format: 'cebraspe_tf' });
    const pkgOff = makePackage({ id: 'pkg-off', enabled: false, format: 'cebraspe_tf' });
    const pkgMc = makePackage({ id: 'pkg-mc', enabled: true, format: 'multiple_choice_4' });

    const questions = [
      makeQuestion(1, { examPackageId: 'pkg-on', subjectId: 'subj-adm' }),
      makeQuestion(2, { examPackageId: 'pkg-on', subjectId: 'subj-con' }),
      makeQuestion(3, { examPackageId: 'pkg-off', subjectId: 'subj-adm' }),
      makeQuestion(4, {
        examPackageId: 'pkg-on',
        subjectId: 'subj-adm',
        origin: 'learning_fixation' as unknown as 'real_exam',
      }),
      makeMcQuestion(5, { examPackageId: 'pkg-mc', subjectId: 'subj-adm' }),
    ];

    const cebraspeAll = filterEligibleMockExamQuestions({
      questions,
      packages: [pkgOn, pkgOff, pkgMc],
      format: 'cebraspe',
      subjectIds: [],
    });
    expect(cebraspeAll.map((q) => q.id)).toEqual(['q-1', 'q-2']);

    const cebraspeAdm = filterEligibleMockExamQuestions({
      questions,
      packages: [pkgOn, pkgOff, pkgMc],
      format: 'cebraspe',
      subjectIds: ['subj-adm'],
    });
    expect(cebraspeAdm.map((q) => q.id)).toEqual(['q-1']);

    const standardAll = filterEligibleMockExamQuestions({
      questions,
      packages: [pkgOn, pkgOff, pkgMc],
      format: 'standard',
      subjectIds: [],
    });
    expect(standardAll.map((q) => q.id)).toEqual(['q-5']);
  });

  it('bloqueia início quando banco é insuficiente e não grava prova vazia', async () => {
    const storage = makeFakeStorage();
    const clock = makeClock();
    const idGenerator = makeIdGen();
    const pkg = makePackage({ id: 'pkg-1', enabled: true, format: 'cebraspe_tf' });
    const questions = [makeQuestion(1), makeQuestion(2), makeQuestion(3)];

    const result = await startMockExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      config: {
        examProfileId: 'exam-1',
        format: 'cebraspe',
        mode: 'real_exam',
        subjectIds: [],
        questionCount: 20,
        durationMinutes: 60,
      },
      availablePackages: [pkg],
      availableQuestions: questions,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('INSUFFICIENT_QUESTIONS');
      expect(result.availableCount).toBe(3);
      expect(result.requestedCount).toBe(20);
    }
    expect(await storage.list<MockExamRun>('mock_exam_runs', { accountId: 'local' })).toHaveLength(0);
  });

  it('bloqueia pausa em Prova real, permite em Treino, salva respostas sem resetar targetEndAtMs e finaliza de forma idempotente isolada por conta', async () => {
    const storage = makeFakeStorage();
    const clock = makeClock();
    const idGenerator = makeIdGen('run');
    const pkg = makePackage({ id: 'pkg-1', enabled: true, format: 'cebraspe_tf' });
    const questions = [makeQuestion(1), makeQuestion(2)];
    await storage.put('exam_packages', pkg);
    for (const q of questions) {
      await storage.put('questions', q);
    }

    const started = await startMockExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      config: {
        examProfileId: 'exam-1',
        format: 'cebraspe',
        mode: 'real_exam',
        subjectIds: [],
        questionCount: 2,
        durationMinutes: 30,
      },
      availablePackages: [pkg],
      availableQuestions: questions,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const initialTargetEndAtMs = started.run.targetEndAtMs;

    // Pausa proibida em real_exam
    const pauseBlocked = await toggleMockPauseUseCase({
      storage,
      clock,
      accountId: 'local',
      runId: started.run.id,
    });
    expect(pauseBlocked.ok).toBe(false);
    if (!pauseBlocked.ok) {
      expect(pauseBlocked.code).toBe('PAUSE_NOT_ALLOWED');
    }

    clock.advance(45_000);
    const saved = await saveMockAnswerUseCase({
      storage,
      clock,
      accountId: 'local',
      runId: started.run.id,
      questionId: 'q-1',
      selectedOption: 'C_TF',
      isBlank: false,
      flaggedForReview: true,
      struckOptions: ['E_TF'],
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.run.targetEndAtMs).toBe(initialTargetEndAtMs);
      expect(saved.run.answers['q-1']?.flaggedForReview).toBe(true);
      expect(saved.run.answers['q-1']?.struckOptions).toEqual(['E_TF']);
    }

    // Outra conta não enxerga nem finaliza a prova de 'local'
    const crossAccount = await finishMockExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'acc-2',
      runId: started.run.id,
      cutoffScore: 50,
    });
    expect(crossAccount.ok).toBe(false);

    // Finaliza em 'local' duas vezes -> idempotente
    const finished1 = await finishMockExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      runId: started.run.id,
      cutoffScore: 50,
    });
    clock.advance(30_000);
    const finished2 = await finishMockExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      runId: started.run.id,
      cutoffScore: 90,
    });

    expect(finished1.ok).toBe(true);
    expect(finished2.ok).toBe(true);
    if (finished1.ok && finished2.ok) {
      expect(finished1.alreadyCompleted).toBe(false);
      expect(finished2.alreadyCompleted).toBe(true);
      expect(finished2.run.score).toEqual(finished1.run.score);
      expect(finished2.run.finishedAt).toBe(finished1.run.finishedAt);
    }

    const historyLocal = await listMockHistoryUseCase({
      storage,
      accountId: 'local',
      examProfileId: 'exam-1',
    });
    const historyAcc2 = await listMockHistoryUseCase({
      storage,
      accountId: 'acc-2',
      examProfileId: 'exam-1',
    });
    expect(historyLocal).toHaveLength(1);
    expect(historyAcc2).toHaveLength(0);

    // Prova em modo training permite pausar e retomar sem perda de tempo
    const training = await startMockExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      config: {
        examProfileId: 'exam-1',
        format: 'cebraspe',
        mode: 'training',
        subjectIds: [],
        questionCount: 2,
        durationMinutes: 10,
      },
      availablePackages: [pkg],
      availableQuestions: questions,
    });
    expect(training.ok).toBe(true);
    if (!training.ok) return;

    clock.advance(60_000);
    const paused = await toggleMockPauseUseCase({
      storage,
      clock,
      accountId: 'local',
      runId: training.run.id,
    });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(paused.run.pausedRemainingMs).toBe(9 * 60 * 1000);

    clock.advance(120_000);
    const resumed = await toggleMockPauseUseCase({
      storage,
      clock,
      accountId: 'local',
      runId: training.run.id,
    });
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.run.pausedRemainingMs).toBeNull();
    expect(resumed.run.targetEndAtMs).toBe(clock.nowMs() + 9 * 60 * 1000);

    const active = await getActiveMockExamUseCase({
      storage,
      accountId: 'local',
      examProfileId: 'exam-1',
    });
    expect(active?.id).toBe(training.run.id);
  });
});

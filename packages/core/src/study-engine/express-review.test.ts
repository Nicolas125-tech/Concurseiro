import { describe, expect, it } from 'vitest';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
  StorageQueryOptions,
} from '../ports';
import type { ExamPackage, Question } from '../question-bank/question-bank.types';
import type { ExamTopicLink } from '../syllabus/syllabus.types';
import {
  EXPRESS_REVIEW_MAX_ITEMS,
  recordQuestionSessionLogUseCase,
  scoreQuestionWeight,
  selectExpressReviewQueue,
  type QuestionAttempt,
} from './index';

const NOW_ISO = '2027-01-01T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

function makePackage(id: string, enabled = true): ExamPackage {
  return {
    id,
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    title: `Pacote ${id}`,
    board: 'FGV',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista',
    level: 'superior',
    format: 'multiple_choice_4',
    source: 'pdf_import',
    enabled,
    isRemovable: true,
    questionCount: 15,
  };
}

function makeQuestion(
  id: string,
  index: number,
  topicId: string,
  subjectId: string,
  opts: Partial<Question> = {},
): Question {
  return {
    id,
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-1',
    questionNumber: index,
    statement: `Questão ${id}`,
    alternatives: [
      { letter: 'A', text: 'A' },
      { letter: 'B', text: 'B' },
    ],
    officialAnswer: 'A',
    answerStatus: 'valid',
    board: 'FGV',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista',
    subjectId,
    topicId,
    assetIds: [],
    contentHash: id.padEnd(64, '0').slice(0, 64),
    origin: 'real_exam',
    ...opts,
  };
}

function makeLink(topicId: string, subjectId: string, weight: 'high' | 'medium' | 'low'): ExamTopicLink {
  return {
    id: `link-${topicId}`,
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    examProfileId: 'exam-1',
    subjectId,
    topicId,
    canonicalKey: `exam-1:${subjectId}:${topicId}`,
    weight,
    decoupled: false,
    notes: '',
    milestones: {
      theory: false,
      questions: false,
      review1: false,
      review2: false,
      review3: false,
    },
  };
}

function makeAttempt(id: string, questionId: string, isCorrect: boolean): QuestionAttempt {
  return {
    id,
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    sessionId: 'sess-old',
    examProfileId: 'exam-1',
    questionId,
    selectedOption: isCorrect ? 'A' : 'B',
    isCorrect,
    struckOptions: [],
    elapsedMs: 10_000,
    idempotencyKey: `sess-old:${questionId}`,
  };
}

describe('express-review e priorização Reta Final', () => {
  it('respeita teto de 10 itens e ignora pacotes desativados ou questões não reais', () => {
    const packages = [makePackage('pkg-1', true), makePackage('pkg-off', false)];
    const questions: Question[] = [];
    for (let i = 1; i <= 14; i += 1) {
      questions.push(makeQuestion(`q-${i}`, i, 'top-low', 'subj-low'));
    }
    questions.push(makeQuestion('q-off', 15, 'top-high', 'subj-high', { examPackageId: 'pkg-off' }));
    questions.push(
      makeQuestion('q-synth', 16, 'top-high', 'subj-high', {
        origin: 'learning_fixation' as unknown as Question['origin'],
      }),
    );

    const links = [
      makeLink('top-low', 'subj-low', 'low'),
      makeLink('top-high', 'subj-high', 'high'),
    ];

    const queue = selectExpressReviewQueue({
      questions,
      packages,
      attempts: [],
      examTopicLinks: links,
      nowMs: NOW_MS,
    });

    expect(EXPRESS_REVIEW_MAX_ITEMS).toBe(10);
    expect(queue).toHaveLength(10);
    expect(queue.every((q) => q.id !== 'q-off' && q.id !== 'q-synth')).toBe(true);
  });

  it('multiplica peso high por 2 em Reta Final e prioriza revisões vencidas antes de tópicos low', () => {
    const baseHigh = scoreQuestionWeight({
      weight: 'high',
      totalValidAttempts: 1,
      correctAttempts: 1,
      lastAttemptMs: NOW_MS,
      nowMs: NOW_MS,
    });
    const sprintHigh = scoreQuestionWeight({
      weight: 'high',
      totalValidAttempts: 1,
      correctAttempts: 1,
      lastAttemptMs: NOW_MS,
      nowMs: NOW_MS,
      finalSprint: true,
    });
    expect(baseHigh).toBe(6);
    expect(sprintHigh).toBe(12);

    const packages = [makePackage('pkg-1', true)];
    const links = [
      makeLink('top-high', 'subj-high', 'high'),
      makeLink('top-low', 'subj-low', 'low'),
    ];
    const questions = [
      makeQuestion('q-low-normal', 1, 'top-low', 'subj-low'),
      makeQuestion('q-low-due', 2, 'top-low', 'subj-low'),
      makeQuestion('q-high-strong', 3, 'top-high', 'subj-high'),
      makeQuestion('q-high-weak', 4, 'top-high', 'subj-high'),
    ];
    const attempts = [
      makeAttempt('att-1', 'q-high-strong', true),
      makeAttempt('att-2', 'q-high-weak', false),
    ];

    const queue = selectExpressReviewQueue({
      questions,
      packages,
      attempts,
      examTopicLinks: links,
      dueReviewQuestionIds: ['q-low-due'],
      finalSprint: true,
      nowMs: NOW_MS,
    });

    const ids = queue.map((q) => q.id);
    // high com menor acerto vem antes de high com acerto; low vencida vem antes de low comum
    expect(ids.indexOf('q-high-weak')).toBeLessThan(ids.indexOf('q-high-strong'));
    expect(ids.indexOf('q-low-due')).toBeLessThan(ids.indexOf('q-low-normal'));
  });

  it('grava session_logs com mode express_5min de forma idempotente por [accountId+idempotencyKey]', async () => {
    const table = new Map<string, EntityRecord>();
    const storage: StoragePort = {
      async getById<T extends EntityRecord>(_c: string, accountId: AccountId, id: EntityId) {
        const rec = table.get(id);
        return rec && rec.accountId === accountId && !rec.deletedAt ? ({ ...rec } as T) : null;
      },
      async list<T extends EntityRecord>(_c: string, options: StorageQueryOptions) {
        return Array.from(table.values())
          .filter((rec) => rec.accountId === options.accountId && !rec.deletedAt)
          .map((rec) => ({ ...rec }) as T);
      },
      async put<T extends EntityRecord>(_c: string, record: T) {
        const key = (record as { idempotencyKey?: string }).idempotencyKey;
        if (key) {
          for (const existing of table.values()) {
            if (
              existing.accountId === record.accountId &&
              existing.id !== record.id &&
              (existing as { idempotencyKey?: string }).idempotencyKey === key
            ) {
              throw new Error('ConstraintError: duplicate [accountId+idempotencyKey]');
            }
          }
        }
        table.set(record.id, { ...record });
        return { ...record };
      },
      async putMany<T extends EntityRecord>(c: string, records: readonly T[]) {
        const out: T[] = [];
        for (const r of records) out.push(await this.put(c, r));
        return out;
      },
      async softDelete() {},
      async enqueueOutbox() {},
      async listPendingOutbox() {
        return [];
      },
      async markOutboxStatus() {},
      async getAppliedMigrations() {
        return [];
      },
      async clearAccountData() {},
      async close() {},
    };

    const clock: ClockPort = { nowMs: () => NOW_MS, nowIso: () => NOW_ISO };
    let seq = 0;
    const idGenerator: IdGeneratorPort = { generate: () => `log-${(seq += 1)}` };

    const first = await recordQuestionSessionLogUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      sessionId: 'sess-express-1',
      totalQuestions: 4,
      correctQuestions: 3,
      elapsedMs: 185_000,
      subjectQuery: 'Revisão Expressa',
      mode: 'express_5min',
      startedAt: NOW_ISO,
    });
    const second = await recordQuestionSessionLogUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      sessionId: 'sess-express-1',
      totalQuestions: 4,
      correctQuestions: 3,
      elapsedMs: 185_000,
      subjectQuery: 'Revisão Expressa',
      mode: 'express_5min',
      startedAt: NOW_ISO,
    });

    expect(first?.mode).toBe('express_5min');
    expect(second?.id).toBe(first?.id);
    expect(table.size).toBe(1);
  });
});

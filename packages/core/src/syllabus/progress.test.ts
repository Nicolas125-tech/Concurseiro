import { describe, expect, it } from 'vitest';
import {
  TOPIC_WEIGHT_VALUES,
  countCompletedMilestones,
  examProgress,
  getWeightLabel,
  getWeightNumericValue,
  normalizeSlugKey,
  subjectProgress,
  topicProgress,
  type TopicMilestones,
} from './index';

function makeMilestones(overrides: Partial<TopicMilestones> = {}): TopicMilestones {
  return {
    theory: false,
    questions: false,
    review1: false,
    review2: false,
    review3: false,
    ...overrides,
  };
}

describe('syllabus progress helpers', () => {
  it('calcula progresso do tópico pelos 5 marcos', () => {
    expect(countCompletedMilestones(makeMilestones())).toBe(0);
    expect(topicProgress(makeMilestones())).toBe(0);

    expect(topicProgress(makeMilestones({ theory: true }))).toBe(20);
    expect(topicProgress(makeMilestones({ theory: true, questions: true }))).toBe(40);
    expect(
      topicProgress(makeMilestones({ theory: true, questions: true, review1: true })),
    ).toBe(60);
    expect(
      topicProgress(
        makeMilestones({ theory: true, questions: true, review1: true, review2: true }),
      ),
    ).toBe(80);
    expect(
      topicProgress(
        makeMilestones({
          theory: true,
          questions: true,
          review1: true,
          review2: true,
          review3: true,
        }),
      ),
    ).toBe(100);
  });

  it('retorna 0% para lista vazia em matéria e concurso', () => {
    expect(subjectProgress([])).toBe(0);
    expect(examProgress([])).toBe(0);
    expect(
      examProgress([
        {
          weight: 'high',
          milestones: makeMilestones({ theory: true, questions: true }),
          deletedAt: '2026-12-31T10:00:00.000Z',
        },
      ]),
    ).toBe(0);
  });

  it('calcula média ponderada por high(3), medium(2), low(1)', () => {
    expect(TOPIC_WEIGHT_VALUES).toEqual({ high: 3, medium: 2, low: 1 });
    expect(getWeightNumericValue('high')).toBe(3);
    expect(getWeightNumericValue('medium')).toBe(2);
    expect(getWeightNumericValue('low')).toBe(1);
    expect(getWeightLabel('high')).toBe('Alta');
    expect(getWeightLabel('medium')).toBe('Média');
    expect(getWeightLabel('low')).toBe('Baixa');

    // (100 * 3 + 0 * 1) / (3 + 1) = 75
    expect(
      subjectProgress([
        {
          weight: 'high',
          milestones: makeMilestones({
            theory: true,
            questions: true,
            review1: true,
            review2: true,
            review3: true,
          }),
        },
        {
          weight: 'low',
          milestones: makeMilestones(),
        },
      ]),
    ).toBe(75);

    // (40 * 3 + 100 * 2 + 0 * 1) / (3 + 2 + 1) = 320 / 6 = 53.33 -> 53
    expect(
      examProgress([
        { weight: 'high', milestones: makeMilestones({ theory: true, questions: true }), deletedAt: null },
        {
          weight: 'medium',
          milestones: makeMilestones({
            theory: true,
            questions: true,
            review1: true,
            review2: true,
            review3: true,
          }),
          deletedAt: null,
        },
        { weight: 'low', milestones: makeMilestones(), deletedAt: null },
        {
          weight: 'high',
          milestones: makeMilestones({
            theory: true,
            questions: true,
            review1: true,
            review2: true,
            review3: true,
          }),
          deletedAt: '2026-12-31T10:00:00.000Z',
        },
      ]),
    ).toBe(53);
  });

  it('normaliza slugs de matéria e tópico sem acentos e em kebab-case', () => {
    expect(normalizeSlugKey('  Direito Administrativo  ')).toBe('direito-administrativo');
    expect(normalizeSlugKey('Língua Portuguesa (Interpretação)')).toBe(
      'lingua-portuguesa-interpretacao',
    );
    expect(normalizeSlugKey('Noções de Informática & Redes')).toBe(
      'nocoes-de-informatica-redes',
    );
  });
});

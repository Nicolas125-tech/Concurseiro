import { describe, expect, it } from 'vitest';
import {
  STARTER_EXAM_TEMPLATES,
  STARTER_PUBLIC_SAMPLE_PACK,
  findStarterTemplateById,
} from './starter-catalog.data';
import type { StarterArea, StarterWeight } from './starter-catalog.types';

const EXPECTED_AREAS: readonly StarterArea[] = [
  'tribunais',
  'policial',
  'fiscal',
  'administrativo',
  'bancario',
];

const VALID_WEIGHTS: ReadonlySet<StarterWeight> = new Set(['high', 'medium', 'low']);

describe('starter-catalog.data', () => {
  it('contém exatamente os 5 editais-modelo obrigatórios sem duplicidades', () => {
    expect(STARTER_EXAM_TEMPLATES).toHaveLength(5);

    const areas = STARTER_EXAM_TEMPLATES.map((template) => template.area);
    expect([...areas].sort()).toEqual([...EXPECTED_AREAS].sort());

    const ids = new Set(STARTER_EXAM_TEMPLATES.map((template) => template.id));
    expect(ids.size).toBe(5);

    const labels = new Set(
      STARTER_EXAM_TEMPLATES.map((template) => template.label.trim().toLowerCase()),
    );
    expect(labels.size).toBe(5);
  });

  it('valida matérias, tópicos, chaves e pesos de cada edital-modelo', () => {
    for (const template of STARTER_EXAM_TEMPLATES) {
      expect(template.subjects.length).toBeGreaterThanOrEqual(4);
      expect(template.defaultBoard.trim().length).toBeGreaterThan(0);
      expect(template.summary.trim().length).toBeGreaterThan(0);
      expect(['standard', 'cebraspe']).toContain(template.scoringMode);
      expect(['medio', 'superior']).toContain(template.level);

      const subjectKeys = new Set<string>();
      const subjectNames = new Set<string>();

      for (const subject of template.subjects) {
        expect(subject.key.trim().length).toBeGreaterThan(0);
        expect(subject.name.trim().length).toBeGreaterThan(0);
        expect(VALID_WEIGHTS.has(subject.weight)).toBe(true);
        expect(subjectKeys.has(subject.key)).toBe(false);
        expect(subjectNames.has(subject.name.toLowerCase())).toBe(false);
        subjectKeys.add(subject.key);
        subjectNames.add(subject.name.toLowerCase());

        expect(subject.topics.length).toBeGreaterThanOrEqual(2);
        const topicKeys = new Set<string>();
        const topicNames = new Set<string>();

        for (const topic of subject.topics) {
          expect(topic.key.trim().length).toBeGreaterThan(0);
          expect(topic.name.trim().length).toBeGreaterThan(0);
          expect(VALID_WEIGHTS.has(topic.weight)).toBe(true);
          expect(topicKeys.has(topic.key)).toBe(false);
          expect(topicNames.has(topic.name.toLowerCase())).toBe(false);
          topicKeys.add(topic.key);
          topicNames.add(topic.name.toLowerCase());
        }
      }

      expect(findStarterTemplateById(template.id)?.area).toBe(template.area);
    }

    expect(findStarterTemplateById('inexistente')).toBeUndefined();
  });

  it('expõe metadados clean-room do pacote público opcional removível sem inventar questões', () => {
    expect(STARTER_PUBLIC_SAMPLE_PACK.id).toBe('starter-public-v1');
    expect(STARTER_PUBLIC_SAMPLE_PACK.isRemovable).toBe(true);
    expect(Array.isArray(STARTER_PUBLIC_SAMPLE_PACK.items)).toBe(true);
    expect(STARTER_PUBLIC_SAMPLE_PACK.items).toHaveLength(0);
  });
});

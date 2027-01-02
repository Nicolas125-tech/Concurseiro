import { describe, expect, it } from 'vitest';
import type { ExamPackage, Question } from '@guara/core';
import { InMemoryStorageAdapter } from './in-memory-storage.adapter';
import { LocalQuestionSearchAdapter } from './local-question-search.adapter';

const BOARDS = ['CEBRASPE', 'FGV', 'FCC', 'VUNESP', 'IDECAN'] as const;
const AGENCIES = ['TRF-3', 'PF', 'TCU', 'INSS', 'STJ'] as const;
const ROLES = ['Analista Judiciário', 'Técnico Judiciário', 'Auditor Federal'] as const;
const STATUSES = ['valid', 'valid', 'valid', 'changed', 'annulled'] as const;
const KEYWORDS = ['licitacao', 'improbidade', 'competencia', 'constitucional', 'orcamento'] as const;

function makeSyntheticDataset(accountId = 'local') {
  const baseMs = Date.parse('2026-06-01T12:00:00.000Z');
  const pkg: ExamPackage = {
    id: 'pkg-bench-1',
    accountId,
    createdAt: new Date(baseMs).toISOString(),
    updatedAt: new Date(baseMs).toISOString(),
    deletedAt: null,
    revision: 1,
    title: 'Banco Sintético',
    board: 'CEBRASPE',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista Judiciário',
    level: 'superior',
    format: 'multiple_choice_4',
    source: 'pdf_import',
    enabled: true,
    isRemovable: true,
    questionCount: 1000,
  };

  const realQuestions: Question[] = Array.from({ length: 1000 }, (_, i) => {
    const board = BOARDS[i % BOARDS.length]!;
    const agency = AGENCIES[i % AGENCIES.length]!;
    const role = ROLES[i % ROLES.length]!;
    const answerStatus = STATUSES[i % STATUSES.length]!;
    const kw = KEYWORDS[i % KEYWORDS.length]!;
    const year = 2015 + (i % 12);
    const ts = new Date(baseMs + i * 1000).toISOString();
    return {
      id: `q-real-${String(i + 1).padStart(4, '0')}`,
      accountId,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      revision: 1,
      examPackageId: pkg.id,
      statement: `Questão oficial ${i + 1} tratando de ${kw} e princípios da administração pública conforme jurisprudência consolidada.`,
      alternatives: [
        { letter: 'A', text: `Alternativa A sobre ${kw} com base legal.` },
        { letter: 'B', text: 'Alternativa B divergente.' },
        { letter: 'C', text: 'Alternativa C incorreta.' },
        { letter: 'D', text: 'Alternativa D complementar.' },
      ],
      ...(answerStatus !== 'annulled' ? { officialAnswer: 'A' } : {}),
      answerStatus,
      board,
      year,
      agency,
      role,
      subjectId: `subj-${(i % 4) + 1}`,
      topicId: `top-${(i % 12) + 1}`,
      assetIds: [],
      contentHash: `${String(i + 1).padStart(64, 'a')}`,
      origin: 'real_exam',
    };
  });

  const learningFixationItems = Array.from({ length: 200 }, (_, i) => {
    const ts = new Date(baseMs + i * 500).toISOString();
    return {
      ...realQuestions[0]!,
      id: `q-fix-${String(i + 1).padStart(3, '0')}`,
      createdAt: ts,
      updatedAt: ts,
      contentHash: `${String(i + 1).padStart(64, 'f')}`,
      statement: `Exercício de fixação ${i + 1} sobre licitacao improbidade competencia constitucional orcamento.`,
      origin: 'learning_fixation',
    } as unknown as Question;
  });

  return { pkg, realQuestions, learningFixationItems };
}

function percentile95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx] ?? 0;
}

describe('LocalQuestionSearchAdapter', () => {
  it('implementa QuestionSearchPort com invalidação de cache por conta', async () => {
    const storage = new InMemoryStorageAdapter();
    const adapter = new LocalQuestionSearchAdapter({ storage });
    const { pkg, realQuestions } = makeSyntheticDataset('local');

    await storage.put('exam_packages', pkg);
    await storage.put('questions', realQuestions[0]!);

    const first = await adapter.search({ accountId: 'local' });
    expect(first.total).toBe(1);

    // Nova gravação ainda não invalidada permanece em cache
    await storage.put('questions', realQuestions[1]!);
    const cached = await adapter.search({ accountId: 'local' });
    expect(cached.total).toBe(1);

    // Após invalidate('local'), enxerga nova questão
    adapter.invalidate('local');
    const refreshed = await adapter.search({ accountId: 'local' });
    expect(refreshed.total).toBe(2);
  });

  it('atende PERF-04 (p95 < 150 ms) em 1.000 questões reais + 200 learning_fixation com isolamento AC-72', async () => {
    const storage = new InMemoryStorageAdapter();
    const adapter = new LocalQuestionSearchAdapter({ storage });
    const { pkg, realQuestions, learningFixationItems } = makeSyntheticDataset('local');

    await storage.put('exam_packages', pkg);
    await storage.putMany('questions', [...realQuestions, ...learningFixationItems]);

    const queries = [
      { accountId: 'local', query: 'licitacao', boardKeys: ['cebraspe'], yearFrom: 2018, yearTo: 2025, answerStatuses: ['valid'] as const },
      { accountId: 'local', query: 'improbidade', boardKeys: ['fgv'], yearFrom: 2015, yearTo: 2026, answerStatuses: ['valid', 'changed'] as const },
      { accountId: 'local', query: 'competencia', agencyKeys: ['tcu'], yearFrom: 2016, yearTo: 2024 },
      { accountId: 'local', query: 'constitucional', roleKeys: ['analista-judiciario'], answerStatuses: ['valid', 'annulled'] as const },
      { accountId: 'local', query: 'orcamento', yearFrom: 2020, yearTo: 2026 },
    ];

    // Medir inclusive cold start no primeiro passo e 40 buscas combinadas quentes
    const durations: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const q = queries[i % queries.length]!;
      const t0 = performance.now();
      const result = await adapter.search(q);
      const elapsed = performance.now() - t0;
      durations.push(elapsed);

      expect(result.items.every((item) => item.origin === 'real_exam')).toBe(true);
      expect(result.items.some((item) => item.id.startsWith('q-fix-'))).toBe(false);
    }

    const full = await adapter.search({ accountId: 'local', pageSize: 50 });
    expect(full.total).toBe(1000);

    const p95 = percentile95(durations);
    expect(p95).toBeLessThan(150);
  });
});

import { describe, expect, it } from 'vitest';
import type { ClockPort, IdGeneratorPort } from '../ports';
import type { PdfTextItem } from '../syllabus-import/syllabus-import.types';
import {
  buildQuestionHashInput,
  classifyDraftQuestions,
  commitExamImportUseCase,
  computeQuestionContentHash,
  normalizeForHash,
  parseAnswerKey,
  removeExamPackageUseCase,
  segmentExamQuestions,
  sortPdfItemsByColumnLayout,
  toggleExamPackageEnabledUseCase,
  type DraftQuestion,
  type Question,
} from './index';
import { InMemoryQuestionBankStorage } from './question-bank.test-helper';

function makeClock(iso = '2026-12-31T23:00:00.000Z'): ClockPort {
  return {
    nowIso: () => iso,
    nowMs: () => Date.parse(iso),
  };
}

function makeSeqIds(prefix = 'qb'): IdGeneratorPort {
  let seq = 0;
  return {
    generate: () => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
  };
}

function item(
  str: string,
  x: number,
  y: number,
  pageNumber = 1,
  width = 120,
  height = 12,
): PdfTextItem {
  return { str, x, y, width, height, pageNumber };
}

describe('content-hash', () => {
  it('produz o mesmo contentHash para questões iguais variando acentos, espaços e caixa', async () => {
    const hashA = await computeQuestionContentHash({
      statement: '  À luz da Constituição Federal, é   CORRETO afirmar que... ',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'TRF-3ª Região',
    });
    const hashB = await computeQuestionContentHash({
      statement: 'a luz da constituicao federal, e correto afirmar que...',
      board: 'cebraspe',
      year: 2025,
      agency: '  trf-3a  regiao ',
    });

    expect(normalizeForHash('  São Paulo   2026  ')).toBe('sao paulo 2026');
    expect(buildQuestionHashInput({
      statement: 'Questão Única',
      board: 'FGV',
      year: 2024,
      agency: 'TCU',
    })).toBe('questao unica|fgv|2024|tcu');
    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
  });

  it('gera contentHash diferente quando ano, banca ou órgão mudam', async () => {
    const base = await computeQuestionContentHash({
      statement: 'Qual princípio rege a administração pública?',
      board: 'FGV',
      year: 2025,
      agency: 'TCE-SP',
    });
    const diffYear = await computeQuestionContentHash({
      statement: 'Qual princípio rege a administração pública?',
      board: 'FGV',
      year: 2024,
      agency: 'TCE-SP',
    });
    const diffBoard = await computeQuestionContentHash({
      statement: 'Qual princípio rege a administração pública?',
      board: 'FCC',
      year: 2025,
      agency: 'TCE-SP',
    });

    expect(diffYear).not.toBe(base);
    expect(diffBoard).not.toBe(base);
  });
});

describe('column-layout-sorter', () => {
  it('ordena página sintética em 2 colunas da esquerda para a direita (cima para baixo)', () => {
    const items: PdfTextItem[] = [
      item('3. Terceira questão (col 2)', 310, 740, 1, 200),
      item('2. Segunda questão (col 1)', 40, 680, 1, 200),
      item('4. Quarta questão (col 2)', 310, 680, 1, 200),
      item('1. Primeira questão (col 1)', 40, 740, 1, 200),
      item('5. Página 2', 40, 760, 2, 200),
    ];

    const sorted = sortPdfItemsByColumnLayout(items);
    expect(sorted.map((entry) => entry.str)).toEqual([
      '1. Primeira questão (col 1)',
      '2. Segunda questão (col 1)',
      '3. Terceira questão (col 2)',
      '4. Quarta questão (col 2)',
      '5. Página 2',
    ]);
  });

  it('mantém ordem simples em página de coluna única', () => {
    const items: PdfTextItem[] = [
      item('Linha inferior', 40, 680, 1, 450),
      item('Título centralizado', 180, 760, 1, 220),
      item('Linha intermediária', 40, 720, 1, 450),
    ];

    const sorted = sortPdfItemsByColumnLayout(items);
    expect(sorted.map((entry) => entry.str)).toEqual([
      'Título centralizado',
      'Linha intermediária',
      'Linha inferior',
    ]);
  });
});

describe('answer-key-parser', () => {
  it('casa A..E, C/E, ANULADA (annulled) e ALTERADA (changed)', () => {
    const rawKey = [
      'GABARITO OFICIAL DEFINITIVO',
      '1. A',
      '02 - B',
      '3) ANULADA',
      '4: D (ALTERADA)',
      '5 - ALTERADA: E',
      '6 - C',
      '7 - E',
      'QUESTÃO 8: X',
    ].join('\n');

    const map = parseAnswerKey(rawKey);
    expect(map.get(1)).toEqual({ questionNumber: 1, answerStatus: 'valid', officialAnswer: 'A' });
    expect(map.get(2)).toEqual({ questionNumber: 2, answerStatus: 'valid', officialAnswer: 'B' });
    expect(map.get(3)).toEqual({ questionNumber: 3, answerStatus: 'annulled' });
    expect(map.get(4)).toEqual({ questionNumber: 4, answerStatus: 'changed', officialAnswer: 'D' });
    expect(map.get(5)).toEqual({ questionNumber: 5, answerStatus: 'changed', officialAnswer: 'E' });
    expect(map.get(6)).toEqual({ questionNumber: 6, answerStatus: 'valid', officialAnswer: 'C' });
    expect(map.get(7)).toEqual({ questionNumber: 7, answerStatus: 'valid', officialAnswer: 'E' });
    expect(map.has(8)).toBe(false);
  });

  it('reconhece gabarito tabular horizontal em múltiplas entradas por linha', () => {
    const map = parseAnswerKey('1 A  2 C  3 ANULADA  4 E (ALTERADA)');
    expect(map.get(1)?.officialAnswer).toBe('A');
    expect(map.get(2)?.officialAnswer).toBe('C');
    expect(map.get(3)?.answerStatus).toBe('annulled');
    expect(map.get(4)).toEqual({ questionNumber: 4, answerStatus: 'changed', officialAnswer: 'E' });
  });
});

describe('question-segmenter', () => {
  it('segmenta prova em 2 colunas, detecta texto-base compartilhado e aplica gabarito separado', () => {
    const items: PdfTextItem[] = [
      item('Texto para as questões 1 a 2', 40, 770, 1, 220),
      item('A administração pública rege-se por princípios constitucionais.', 40, 750, 1, 220),
      item('1. Segundo o texto, é princípio expresso:', 40, 710, 1, 220),
      item('A) Legalidade', 40, 690, 1, 180),
      item('B) Pessoalidade', 40, 670, 1, 180),
      item('C) Sigilo absoluto', 40, 650, 1, 180),
      item('D) Informalidade', 40, 630, 1, 180),
      item('2. O texto trata de:', 310, 750, 1, 220),
      item('A) Direito penal', 310, 730, 1, 180),
      item('B) Administração pública', 310, 710, 1, 180),
      item('C) Processo civil', 310, 690, 1, 180),
      item('D) Contabilidade', 310, 670, 1, 180),
      item('3. Item independente sem texto-base:', 310, 630, 1, 220),
      item('A) Um', 310, 610, 1, 150),
      item('B) Dois', 310, 590, 1, 150),
      item('C) Três', 310, 570, 1, 150),
      item('D) Quatro', 310, 550, 1, 150),
    ];

    const answerKey = parseAnswerKey('1 - A\n2 - ANULADA\n3 - C (ALTERADA)');
    const result = segmentExamQuestions(items, {
      answerKey,
      metadata: {
        board: 'FGV',
        year: 2025,
        agency: 'TRF-3',
        role: 'Analista Judiciário',
      },
    });

    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]?.content).toContain('princípios constitucionais');
    expect(result.questions).toHaveLength(3);
    expect(result.questions[0]?.sharedPassageTempId).toBe(result.passages[0]?.tempId);
    expect(result.questions[1]?.sharedPassageTempId).toBe(result.passages[0]?.tempId);
    expect(result.questions[2]?.sharedPassageTempId).toBeUndefined();
    expect(result.questions[0]?.officialAnswer).toBe('A');
    expect(result.questions[0]?.answerStatus).toBe('valid');
    expect(result.questions[1]?.answerStatus).toBe('annulled');
    expect(result.questions[1]?.officialAnswer).toBeUndefined();
    expect(result.questions[2]?.answerStatus).toBe('changed');
    expect(result.questions[2]?.officialAnswer).toBe('C');
    expect(result.questions[0]?.origin).toBe('real_exam');
  });
});

describe('question-dedup e commitExamImportUseCase', () => {
  function makeDraftQuestion(
    overrides: Omit<Partial<DraftQuestion>, 'officialAnswer'> & {
      readonly officialAnswer?: string | undefined;
    } = {},
  ): DraftQuestion {
    const { officialAnswer, sharedPassageTempId, ...rest } = overrides;
    return {
      tempId: rest.tempId ?? 'dq-1',
      selected: rest.selected ?? true,
      questionNumber: rest.questionNumber ?? 1,
      statement: rest.statement ?? 'Qual é o prazo para impugnar o ato?',
      alternatives: rest.alternatives ?? [
        { letter: 'A', text: '5 dias' },
        { letter: 'B', text: '10 dias' },
        { letter: 'C', text: '15 dias' },
        { letter: 'D', text: '30 dias' },
      ],
      ...(officialAnswer !== undefined ? { officialAnswer } : {}),
      answerStatus: rest.answerStatus ?? 'valid',
      board: rest.board ?? 'FGV',
      year: rest.year ?? 2025,
      agency: rest.agency ?? 'TRF-3',
      role: rest.role ?? 'Analista Judiciário',
      assetTempIds: rest.assetTempIds ?? [],
      ...(sharedPassageTempId ? { sharedPassageTempId } : {}),
    };
  }

  it('bloqueia duplicatas na mesma conta e permite a mesma questão em contas diferentes', async () => {
    const storage = new InMemoryQuestionBankStorage();
    const clock = makeClock();
    const ids = makeSeqIds('imp');

    const baseDraft = {
      packageMeta: {
        title: 'TRF-3 Analista 2025',
        board: 'FGV',
        year: 2025,
        agency: 'TRF-3',
        role: 'Analista Judiciário',
        level: 'superior' as const,
        format: 'multiple_choice_4' as const,
        source: 'pdf_import' as const,
      },
      passages: [
        {
          tempId: 'p-1',
          title: 'Texto I (questões 1 a 2)',
          content: 'Texto de apoio compartilhado.',
          assetTempIds: [],
        },
      ],
      assets: [
        {
          tempId: 'a-1',
          objectKey: `${'a'.repeat(64)}.webp`,
          mimeType: 'image/webp' as const,
          byteSize: 1024,
          width: 400,
          height: 300,
          altText: 'Tabela da questão 1',
        },
      ],
      questions: [
        makeDraftQuestion({
          tempId: 'q-1',
          questionNumber: 1,
          officialAnswer: 'A',
          sharedPassageTempId: 'p-1',
          assetTempIds: ['a-1'],
        }),
        makeDraftQuestion({
          tempId: 'q-2',
          questionNumber: 2,
          statement: 'Segunda questão distinta sobre licitação.',
          answerStatus: 'annulled',
          officialAnswer: undefined,
          sharedPassageTempId: 'p-1',
        }),
      ],
    };

    const firstLocal = await commitExamImportUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'local',
      draft: baseDraft,
    });
    expect(firstLocal.added).toBe(2);
    expect(firstLocal.skippedDuplicates).toBe(0);
    expect(firstLocal.passagesCreated).toBe(1);
    expect(firstLocal.assetsCreated).toBe(1);

    const existingLocal = await storage.list<Question>('questions', { accountId: 'local' });
    expect(existingLocal).toHaveLength(2);
    expect(existingLocal.every((q) => q.origin === 'real_exam')).toBe(true);

    // Classificação de reimportação na mesma conta (com diferença apenas de acento/espaço)
    const classified = await classifyDraftQuestions({
      accountId: 'local',
      existingQuestions: existingLocal,
      draftQuestions: [
        makeDraftQuestion({
          tempId: 'q-dup',
          statement: '  qual e o prazo para   impugnar o ato? ',
          officialAnswer: 'A',
        }),
        makeDraftQuestion({
          tempId: 'q-new',
          statement: 'Questão inédita sobre atos administrativos.',
          officialAnswer: 'B',
        }),
      ],
    });
    expect(classified.items[0]?.dedupStatus).toBe('duplicate');
    expect(classified.items[1]?.dedupStatus).toBe('new');
    expect(classified.duplicateCount).toBe(1);
    expect(classified.newCount).toBe(1);

    // Reimportação integral na mesma conta -> 0 adicionadas, 2 duplicadas ignoradas
    const secondLocal = await commitExamImportUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'local',
      draft: baseDraft,
    });
    expect(secondLocal.added).toBe(0);
    expect(secondLocal.skippedDuplicates).toBe(2);
    expect(await storage.list('exam_packages', { accountId: 'local' })).toHaveLength(1);

    // Mesma prova em outra conta (acc-2) -> permitido sem colisão
    const firstAcc2 = await commitExamImportUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'acc-2',
      draft: baseDraft,
    });
    expect(firstAcc2.added).toBe(2);
    expect(firstAcc2.skippedDuplicates).toBe(0);
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(2);
    expect(await storage.list('questions', { accountId: 'acc-2' })).toHaveLength(2);
  });

  it('alterna pacote ativo/inativo e remove apenas pacotes removíveis com isolamento de conta', async () => {
    const storage = new InMemoryQuestionBankStorage();
    const clock = makeClock();
    const ids = makeSeqIds('pkg');

    const imported = await commitExamImportUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'local',
      draft: {
        packageMeta: {
          title: 'Pacote Inicial Público',
          board: 'CEBRASPE',
          year: 2025,
          agency: 'PF',
          role: 'Agente',
          level: 'superior',
          format: 'cebraspe_tf',
          source: 'starter_public',
        },
        passages: [],
        assets: [],
        questions: [
          makeDraftQuestion({
            board: 'CEBRASPE',
            year: 2025,
            agency: 'PF',
            role: 'Agente',
            statement: 'A prisão em flagrante pode ser relaxada se ilegal.',
            alternatives: [
              { letter: 'C_TF', text: 'Certo' },
              { letter: 'E_TF', text: 'Errado' },
            ],
            officialAnswer: 'C_TF',
          }),
        ],
      },
    });

    expect(imported.examPackageId).toBeTruthy();
    const toggled = await toggleExamPackageEnabledUseCase({
      storage,
      clock,
      accountId: 'local',
      packageId: imported.examPackageId!,
      enabled: false,
    });
    expect(toggled.enabled).toBe(false);

    await removeExamPackageUseCase({
      storage,
      clock,
      accountId: 'local',
      packageId: imported.examPackageId!,
    });
    expect(await storage.list('exam_packages', { accountId: 'local' })).toHaveLength(0);
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);
  });
});

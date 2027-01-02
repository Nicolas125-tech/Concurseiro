import { describe, expect, it } from 'vitest';
import type { ExamPackage, Question } from './question-bank.types';
import {
  QUESTION_SEARCH_MAX_QUERY_LENGTH,
  QuestionSearchValidationError,
  createLocalQuestionSearchIndex,
  parseQuestionSearchParams,
  serializeQuestionSearchParams,
  validateQuestionSearchYearRange,
} from './index';

const BASE_ISO = '2027-01-02T12:00:00.000Z';

function makePackage(overrides: Partial<ExamPackage> = {}): ExamPackage {
  return {
    id: overrides.id ?? 'pkg-1',
    accountId: overrides.accountId ?? 'local',
    createdAt: overrides.createdAt ?? BASE_ISO,
    updatedAt: overrides.updatedAt ?? BASE_ISO,
    deletedAt: overrides.deletedAt ?? null,
    revision: overrides.revision ?? 1,
    title: overrides.title ?? 'TRF-3 Analista 2025',
    board: overrides.board ?? 'CEBRASPE',
    year: overrides.year ?? 2025,
    agency: overrides.agency ?? 'TRF-3',
    role: overrides.role ?? 'Analista Judiciário',
    level: overrides.level ?? 'superior',
    format: overrides.format ?? 'multiple_choice_4',
    source: overrides.source ?? 'pdf_import',
    enabled: overrides.enabled ?? true,
    isRemovable: overrides.isRemovable ?? true,
    questionCount: overrides.questionCount ?? 1,
  };
}

function makeQuestion(overrides: Partial<Question> = {}): Question {
  const id = overrides.id ?? 'q-1';
  return {
    id,
    accountId: overrides.accountId ?? 'local',
    createdAt: overrides.createdAt ?? BASE_ISO,
    updatedAt: overrides.updatedAt ?? BASE_ISO,
    deletedAt: overrides.deletedAt ?? null,
    revision: overrides.revision ?? 1,
    examPackageId: overrides.examPackageId ?? 'pkg-1',
    statement: overrides.statement ?? 'Enunciado padrão sobre Direito Administrativo.',
    alternatives: overrides.alternatives ?? [
      { letter: 'A', text: 'Primeira alternativa' },
      { letter: 'B', text: 'Segunda alternativa' },
    ],
    officialAnswer: overrides.officialAnswer ?? 'A',
    answerStatus: overrides.answerStatus ?? 'valid',
    board: overrides.board ?? 'CEBRASPE',
    year: overrides.year ?? 2025,
    agency: overrides.agency ?? 'TRF-3',
    role: overrides.role ?? 'Analista Judiciário',
    assetIds: overrides.assetIds ?? [],
    contentHash: overrides.contentHash ?? id.padEnd(64, '0').slice(0, 64),
    origin: overrides.origin ?? 'real_exam',
    ...(overrides.boardKey ? { boardKey: overrides.boardKey } : {}),
    ...(overrides.agencyKey ? { agencyKey: overrides.agencyKey } : {}),
    ...(overrides.roleKey ? { roleKey: overrides.roleKey } : {}),
    ...(overrides.subjectId ? { subjectId: overrides.subjectId } : {}),
    ...(overrides.subjectKey ? { subjectKey: overrides.subjectKey } : {}),
    ...(overrides.topicId ? { topicId: overrides.topicId } : {}),
    ...(overrides.topicKey ? { topicKey: overrides.topicKey } : {}),
  };
}

describe('local-question-search.engine', () => {
  it('combina busca textual sem acentos em enunciado e alternativas com banca, órgão, cargo, ano, matéria, tópico e status', () => {
    const packages = [
      makePackage({ id: 'pkg-1', enabled: true }),
      makePackage({ id: 'pkg-2', enabled: false, board: 'FGV', year: 2023 }),
    ];
    const questions = [
      makeQuestion({
        id: 'q-1',
        board: 'CESPE/UnB',
        agency: 'Tribunal Regional Federal da 3ª Região',
        role: 'Analista Judiciário',
        year: 2025,
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        answerStatus: 'valid',
        statement: 'Acerca da licitação pública e dos contratos administrativos, julgue o item.',
      }),
      makeQuestion({
        id: 'q-2',
        board: 'CEBRASPE',
        agency: 'TRF-3',
        role: 'Técnico Judiciário',
        year: 2024,
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        answerStatus: 'changed',
        statement: 'Sobre princípios constitucionais.',
        alternatives: [
          { letter: 'A', text: 'Prevalece a presunção de legitimidade na licitação.' },
          { letter: 'B', text: 'Sigilo absoluto.' },
        ],
      }),
      makeQuestion({
        id: 'q-3',
        examPackageId: 'pkg-2',
        board: 'FGV',
        agency: 'INSS',
        role: 'Analista do Seguro Social',
        year: 2023,
        subjectId: 'subj-const',
        topicId: 'top-dir',
        answerStatus: 'annulled',
        statement: 'Licitação em pacote desativado.',
      }),
    ];

    const index = createLocalQuestionSearchIndex({
      accountId: 'local',
      questions,
      packages,
    });

    const combined = index.search({
      accountId: 'local',
      query: 'licitacao',
      boardKeys: ['cebraspe'],
      agencyKeys: ['trf-3'],
      roleKeys: ['analista-judiciario'],
      yearFrom: 2024,
      yearTo: 2026,
      subjectIds: ['subj-adm'],
      topicIds: ['top-atos'],
      answerStatuses: ['valid'],
      onlyEnabledPackages: true,
    });

    expect(combined.total).toBe(1);
    expect(combined.items.map((item) => item.id)).toEqual(['q-1']);
    expect(combined.nextCursor).toBeNull();
    expect(combined.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(combined.facets.statuses[0]).toEqual({ valid: 1, annulled: 0, changed: 0 });

    // Alternativa também entra na busca textual sem acento
    const byAlt = index.search({
      accountId: 'local',
      query: 'presuncao de legitimidade',
      onlyEnabledPackages: true,
    });
    expect(byAlt.items.map((item) => item.id)).toEqual(['q-2']);

    // OR dentro da mesma dimensão (bancas + status) e inclusão de pacote desativado
    const multiBoard = index.search({
      accountId: 'local',
      boardKeys: ['cespe', 'fgv'],
      answerStatuses: ['valid', 'annulled'],
      onlyEnabledPackages: false,
    });
    expect(multiBoard.total).toBe(2);
    expect(multiBoard.items.map((item) => item.id).sort()).toEqual(['q-1', 'q-3']);

    // Com onlyEnabledPackages: true exclui q-3
    const enabledOnly = index.search({
      accountId: 'local',
      boardKeys: ['fgv'],
      onlyEnabledPackages: true,
    });
    expect(enabledOnly.total).toBe(0);
  });

  it('pagina por cursor determinístico sem duplicar nem pular itens em empate de updatedAt', () => {
    const packages = [makePackage({ id: 'pkg-1', enabled: true })];
    const questions = Array.from({ length: 25 }, (_, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      return makeQuestion({
        id: `q-${num}`,
        updatedAt: BASE_ISO,
        statement: `Questão real número ${num} sobre direito constitucional.`,
      });
    });

    const index = createLocalQuestionSearchIndex({
      accountId: 'local',
      questions,
      packages,
    });

    const page1 = index.search({ accountId: 'local', pageSize: 10 });
    expect(page1.total).toBe(25);
    expect(page1.items).toHaveLength(10);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = index.search({ accountId: 'local', pageSize: 10, cursor: page1.nextCursor });
    expect(page2.items).toHaveLength(10);
    expect(page2.nextCursor).toBeTruthy();

    const page3 = index.search({ accountId: 'local', pageSize: 10, cursor: page2.nextCursor });
    expect(page3.items).toHaveLength(5);
    expect(page3.nextCursor).toBeNull();

    const seenIds = [...page1.items, ...page2.items, ...page3.items].map((q) => q.id);
    expect(seenIds).toHaveLength(25);
    expect(new Set(seenIds).size).toBe(25);
  });

  it('trata cursor malformado ou adulterado caindo suavemente para a primeira página', () => {
    const index = createLocalQuestionSearchIndex({
      accountId: 'local',
      questions: [makeQuestion({ id: 'q-1' }), makeQuestion({ id: 'q-2' })],
      packages: [makePackage()],
    });

    for (const badCursor of ['$$$', 'not-base64!!!', 'e30', 'eyJ2Ijo5OTksInUiOiIyMDI3IiwiaSI6IngifQ']) {
      const res = index.search({ accountId: 'local', cursor: badCursor, pageSize: 10 });
      expect(res.total).toBe(2);
      expect(res.items.map((q) => q.id)).toEqual(['q-2', 'q-1']);
    }
  });

  it('trata entradas com metacaracteres regex literalmente sem travar (anti-ReDoS) e trunca query em 160 chars', () => {
    const literalRegexInput = '(a+)+$';
    const index = createLocalQuestionSearchIndex({
      accountId: 'local',
      questions: [
        makeQuestion({ id: 'q-literal', statement: `Expressão literal ${literalRegexInput} no texto.` }),
        makeQuestion({ id: 'q-plain', statement: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaab' }),
      ],
      packages: [makePackage()],
    });

    const start = Date.now();
    const res1 = index.search({ accountId: 'local', query: literalRegexInput });
    const res2 = index.search({ accountId: 'local', query: '.*.*.*' });
    const res3 = index.search({ accountId: 'local', query: 'a'.repeat(QUESTION_SEARCH_MAX_QUERY_LENGTH + 80) });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(50);
    expect(res1.items.map((q) => q.id)).toEqual(['q-literal']);
    expect(res2.total).toBe(0);
    expect(res3.total).toBe(0);
  });

  it('isola estritamente questões reais (AC-72) e separa contas diferentes', () => {
    const dirtyFixation = {
      ...makeQuestion({
        id: 'q-fix',
        board: 'BancaFantasma',
        agency: 'OrgaoFantasma',
        year: 2026,
        statement: 'Termo compartilhado exclusivo sobre controle administrativo.',
      }),
      origin: 'learning_fixation',
    } as unknown as Question;

    const dirtyAi = {
      ...makeQuestion({
        id: 'q-ai',
        statement: 'Termo compartilhado exclusivo gerado por IA.',
      }),
      origin: 'ai_generated',
    } as unknown as Question;

    const otherAccount = makeQuestion({
      id: 'q-other-acc',
      accountId: 'acc-2',
      board: 'VUNESP',
      statement: 'Termo compartilhado exclusivo de outra conta.',
    });

    const realLocal = makeQuestion({
      id: 'q-real',
      accountId: 'local',
      board: 'FGV',
      agency: 'TRF-3',
      year: 2025,
      statement: 'Termo compartilhado exclusivo de prova oficial.',
    });

    const deletedReal = makeQuestion({
      id: 'q-del',
      accountId: 'local',
      deletedAt: BASE_ISO,
      statement: 'Termo compartilhado exclusivo apagado.',
    });

    const index = createLocalQuestionSearchIndex({
      accountId: 'local',
      questions: [dirtyFixation, dirtyAi, otherAccount, realLocal, deletedReal],
      packages: [makePackage()],
    });

    const res = index.search({
      accountId: 'local',
      query: 'termo compartilhado exclusivo',
    });

    expect(res.total).toBe(1);
    expect(res.items.map((q) => q.id)).toEqual(['q-real']);
    expect(res.facets.boards.map((b) => b.key)).toEqual(['fgv']);
    expect(res.facets.agencies.map((a) => a.key)).toEqual(['trf-3']);
    expect(res.facets.years.map((y) => y.year)).toEqual([2025]);
    expect(res.facets.statuses[0]).toEqual({ valid: 1, annulled: 0, changed: 0 });
  });

  it('rejeita intervalo de anos inválido com QuestionSearchValidationError', () => {
    const index = createLocalQuestionSearchIndex({
      accountId: 'local',
      questions: [makeQuestion()],
      packages: [makePackage()],
    });

    expect(() =>
      index.search({ accountId: 'local', yearFrom: 2026, yearTo: 2020 }),
    ).toThrow(QuestionSearchValidationError);
    expect(() =>
      index.search({ accountId: 'local', yearFrom: 1800 }),
    ).toThrow(QuestionSearchValidationError);
    expect(() =>
      index.search({ accountId: 'local', yearTo: 2050 }),
    ).toThrow(QuestionSearchValidationError);
  });
});

describe('search-url-params', () => {
  it('faz parse seguro de URL corrompida sem lançar exceção nem gerar NaN', () => {
    const parsed = parseQuestionSearchParams(
      '?yearFrom=abc&yearTo=9999&status=invalido&cursor=$$$&pageSize=oops',
    );
    expect(parsed.query).toBe('');
    expect(parsed.yearFrom).toBeUndefined();
    expect(parsed.yearTo).toBeUndefined();
    expect(parsed.answerStatuses).toEqual([]);
    expect(parsed.cursor).toBeNull();
    expect(parsed.pageSize).toBeUndefined();

    const parsedYear = parseQuestionSearchParams('?year=xyz');
    expect(parsedYear.yearFrom).toBeUndefined();
    expect(parsedYear.yearTo).toBeUndefined();

    const reversedRange = parseQuestionSearchParams('?yearFrom=2026&yearTo=2020');
    expect(reversedRange.yearFrom).toBeUndefined();
    expect(reversedRange.yearTo).toBeUndefined();
  });

  it('serializa e reconstrói filtros válidos incluindo atalho ?year=2024', () => {
    const shorthand = parseQuestionSearchParams('?year=2024&board=CESPE,FGV&status=valid,changed');
    expect(shorthand.yearFrom).toBe(2024);
    expect(shorthand.yearTo).toBe(2024);
    expect(shorthand.boardKeys).toEqual(['cebraspe', 'fgv']);
    expect(shorthand.answerStatuses).toEqual(['valid', 'changed']);

    const params = serializeQuestionSearchParams({
      query: 'atos administrativos',
      boardKeys: ['cebraspe'],
      agencyKeys: ['trf-3'],
      roleKeys: ['analista-judiciario'],
      yearFrom: 2022,
      yearTo: 2025,
      subjectIds: ['subj-1'],
      topicIds: ['top-1'],
      answerStatuses: ['annulled'],
      cursor: 'eyJ2IjoxLCJ1IjoiMjAyNyIsImkiOiJxLTEifQ',
      pageSize: 30,
    });
    const roundTrip = parseQuestionSearchParams(params.toString());
    expect(roundTrip).toEqual({
      query: 'atos administrativos',
      boardKeys: ['cebraspe'],
      agencyKeys: ['trf-3'],
      roleKeys: ['analista-judiciario'],
      yearFrom: 2022,
      yearTo: 2025,
      subjectIds: ['subj-1'],
      topicIds: ['top-1'],
      answerStatuses: ['annulled'],
      cursor: 'eyJ2IjoxLCJ1IjoiMjAyNyIsImkiOiJxLTEifQ',
      pageSize: 30,
    });
  });

  it('valida intervalo de anos para formulário com mensagem clara em PT-BR', () => {
    expect(validateQuestionSearchYearRange('', '')).toEqual({ ok: true });
    expect(validateQuestionSearchYearRange('2022', '2025')).toEqual({
      ok: true,
      yearFrom: 2022,
      yearTo: 2025,
    });
    expect(validateQuestionSearchYearRange('1800', '')).toMatchObject({ ok: false });
    expect(validateQuestionSearchYearRange('2026', '2022')).toMatchObject({ ok: false });
    expect(validateQuestionSearchYearRange('abc', '')).toMatchObject({ ok: false });
  });
});

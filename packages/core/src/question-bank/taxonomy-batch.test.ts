import { describe, expect, it } from 'vitest';
import type { ClockPort, IdGeneratorPort } from '../ports';
import {
  BATCH_MAX_BYTES,
  BATCH_MAX_ITEMS,
  buildExamPackageCanonicalKey,
  computeQuestionContentHash,
  hasDangerousHtmlOrScript,
  ingestQuestionBatchUseCase,
  normalizeTaxonomyToken,
  parseQuestionBatchCsv,
  parseQuestionBatchJson,
  resolveTaxonomyKeys,
  type ExamPackage,
  type Question,
  type TaxonomyAlias,
} from './index';
import { InMemoryQuestionBankStorage } from './question-bank.test-helper';

function makeClock(iso = '2027-01-02T15:00:00.000Z'): ClockPort {
  return {
    nowIso: () => iso,
    nowMs: () => Date.parse(iso),
  };
}

function makeSeqIds(prefix = 'tax'): IdGeneratorPort {
  let seq = 0;
  return {
    generate: () => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
  };
}

function makeAlias(overrides: Partial<TaxonomyAlias> = {}): TaxonomyAlias {
  return {
    id: overrides.id ?? 'alias-1',
    accountId: overrides.accountId ?? 'local',
    createdAt: overrides.createdAt ?? '2027-01-02T14:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2027-01-02T14:00:00.000Z',
    deletedAt: overrides.deletedAt ?? null,
    revision: overrides.revision ?? 1,
    dimension: overrides.dimension ?? 'board',
    aliasKey: overrides.aliasKey ?? 'cespe-unb',
    canonicalKey: overrides.canonicalKey ?? 'cebraspe',
    displayLabel: overrides.displayLabel ?? 'CEBRASPE',
  };
}

describe('taxonomy-normalizer', () => {
  it('normaliza tokens removendo acentos, caixa, pontuação redundante e espaços extras', () => {
    expect(normalizeTaxonomyToken('  CESPE/UnB  ')).toBe('cespe-unb');
    expect(normalizeTaxonomyToken('Fundação Getulio Vargas')).toBe('fundacao-getulio-vargas');
    expect(normalizeTaxonomyToken('  Analista   Judiciário - Área Adm. ')).toBe(
      'analista-judiciario-area-adm',
    );
    expect(normalizeTaxonomyToken('Direito  Administrativo: Atos!')).toBe(
      'direito-administrativo-atos',
    );
  });

  it('resolve aliases padrão de banca, órgão, cargo, matéria e tópico preservando rótulos oficiais', () => {
    const cespe = resolveTaxonomyKeys({
      board: 'CESPE',
      agency: 'Tribunal Regional Federal da 3ª Região',
      role: '  Analista   Judiciario ',
      year: 2025,
      subject: 'Direito Administrativo',
      topic: 'Atos Administrativos',
    });
    const cespeUnb = resolveTaxonomyKeys({
      board: 'CESPE/UnB',
      agency: 'TRF-3',
      role: 'Analista Judiciário',
      year: 2025,
      subject: 'Direito   Administrativo',
      topic: 'Atos administrativos',
    });
    const cebraspe = resolveTaxonomyKeys({
      board: 'Cebraspe',
      agency: 'trf 3',
      role: 'ANALISTA JUDICIÁRIO',
      year: 2025,
    });

    expect(cespe.boardKey).toBe('cebraspe');
    expect(cespe.board).toBe('CEBRASPE');
    expect(cespeUnb.boardKey).toBe('cebraspe');
    expect(cespeUnb.board).toBe('CEBRASPE');
    expect(cebraspe.boardKey).toBe('cebraspe');
    expect(cespe.agencyKey).toBe('trf-3');
    expect(cespeUnb.agencyKey).toBe('trf-3');
    expect(cebraspe.agencyKey).toBe('trf-3');
    expect(cespe.roleKey).toBe('analista-judiciario');
    expect(cespeUnb.roleKey).toBe('analista-judiciario');
    expect(cespe.subjectKey).toBe('direito-administrativo');
    expect(cespeUnb.subjectKey).toBe('direito-administrativo');
    expect(cespe.topicKey).toBe('atos-administrativos');
    expect(cebraspe.subjectKey).toBeUndefined();
    expect(cebraspe.topicKey).toBeUndefined();

    expect(
      resolveTaxonomyKeys({
        board: 'Fundação Getulio Vargas',
        agency: 'TCU',
        role: 'Auditor Federal',
        year: 2024,
      }),
    ).toMatchObject({ board: 'FGV', boardKey: 'fgv', agency: 'TCU', agencyKey: 'tcu' });
    expect(
      resolveTaxonomyKeys({ board: 'fcc', agency: 'TCE', role: 'Técnico', year: 2024 }).boardKey,
    ).toBe('fcc');
    expect(
      resolveTaxonomyKeys({ board: 'vunesp', agency: 'TJ-SP', role: 'Escrevente', year: 2024 })
        .boardKey,
    ).toBe('vunesp');
    expect(
      resolveTaxonomyKeys({ board: 'idecan', agency: 'PM-CE', role: 'Soldado', year: 2024 })
        .boardKey,
    ).toBe('idecan');

    expect(buildExamPackageCanonicalKey(cespe, 'cebraspe_tf')).toBe(
      'cebraspe|trf-3|2025|analista-judiciario|cebraspe_tf',
    );
  });

  it('aplica aliases customizados por conta sem vazar para outra conta nem considerar excluídos', () => {
    const customAliases: readonly TaxonomyAlias[] = [
      makeAlias({
        id: 'a-acc2',
        accountId: 'acc-2',
        dimension: 'board',
        aliasKey: 'cespe',
        canonicalKey: 'banca-custom',
        displayLabel: 'Banca Customizada',
      }),
      makeAlias({
        id: 'a-local-del',
        accountId: 'local',
        dimension: 'board',
        aliasKey: 'fgv',
        canonicalKey: 'deleted-override',
        displayLabel: 'Ignorado',
        deletedAt: '2027-01-02T14:30:00.000Z',
      }),
    ];

    const forAcc2 = resolveTaxonomyKeys(
      { board: 'CESPE', agency: 'PF', role: 'Agente', year: 2025 },
      { accountId: 'acc-2', aliases: customAliases },
    );
    const forLocal = resolveTaxonomyKeys(
      { board: 'CESPE', agency: 'PF', role: 'Agente', year: 2025 },
      { accountId: 'local', aliases: customAliases },
    );
    const forLocalFgv = resolveTaxonomyKeys(
      { board: 'FGV', agency: 'TCU', role: 'Auditor', year: 2025 },
      { accountId: 'local', aliases: customAliases },
    );

    expect(forAcc2.boardKey).toBe('banca-custom');
    expect(forAcc2.board).toBe('Banca Customizada');
    expect(forLocal.boardKey).toBe('cebraspe');
    expect(forLocal.board).toBe('CEBRASPE');
    expect(forLocalFgv.boardKey).toBe('fgv');
  });

  it('produz mesmo contentHash entre aliases de banca quando boardKey/agencyKey são normalizados', async () => {
    const t1 = resolveTaxonomyKeys({
      board: 'CESPE',
      agency: 'Tribunal Regional Federal da 3ª Região',
      role: 'Analista',
      year: 2025,
    });
    const t2 = resolveTaxonomyKeys({
      board: 'Cebraspe',
      agency: 'TRF-3',
      role: 'Analista',
      year: 2025,
    });

    const hash1 = await computeQuestionContentHash({
      statement: 'A autotutela permite anular atos ilegais.',
      board: t1.board,
      boardKey: t1.boardKey,
      year: t1.year,
      agency: t1.agency,
      agencyKey: t1.agencyKey,
    });
    const hash2 = await computeQuestionContentHash({
      statement: 'a autotutela permite anular atos ilegais.',
      board: t2.board,
      boardKey: t2.boardKey,
      year: t2.year,
      agency: t2.agency,
      agencyKey: t2.agencyKey,
    });

    expect(hash1).toBe(hash2);
  });

  it('detecta HTML executável e esquemas perigosos sem bloquear comparações matemáticas', () => {
    expect(hasDangerousHtmlOrScript('<script>alert(1)</script>')).toBe(true);
    expect(hasDangerousHtmlOrScript('<img src=x onerror="alert(1)">')).toBe(true);
    expect(hasDangerousHtmlOrScript('javascript:alert(1)')).toBe(true);
    expect(hasDangerousHtmlOrScript('<svg onload=alert(1)>')).toBe(true);
    expect(hasDangerousHtmlOrScript('<iframe src="https://evil.test"></iframe>')).toBe(true);
    expect(hasDangerousHtmlOrScript('data:text/html,<h1>x</h1>')).toBe(true);
    expect(hasDangerousHtmlOrScript('Considere x < 5 e y > 2 na função f(x).')).toBe(false);
  });
});

describe('batch-question-parser', () => {
  it('faz parse de JSON em array ou objeto wrapper { questions }', () => {
    const arrResult = parseQuestionBatchJson(
      JSON.stringify([
        {
          statement: 'Questão 1 em JSON',
          board: 'FGV',
          agency: 'TCU',
          role: 'Auditor',
          year: 2025,
          officialAnswer: 'A',
          alternatives: [
            { letter: 'A', text: 'Um' },
            { letter: 'B', text: 'Dois' },
          ],
        },
      ]),
    );
    expect(arrResult.ok).toBe(true);
    if (arrResult.ok) {
      expect(arrResult.items).toHaveLength(1);
    }

    const wrappedResult = parseQuestionBatchJson(
      JSON.stringify({
        questions: [
          {
            statement: 'Questão 2 em wrapper',
            board: 'FCC',
            agency: 'TRF-4',
            role: 'Técnico',
            year: 2024,
            answerStatus: 'annulled',
          },
        ],
      }),
    );
    expect(wrappedResult.ok).toBe(true);
    if (wrappedResult.ok) {
      expect(wrappedResult.items).toHaveLength(1);
    }
  });

  it('rejeita JSON malformado, payload > 5 MB, > 500 itens e prototype pollution', () => {
    const malformed = parseQuestionBatchJson('{invalido');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.code).toBe('INVALID_SCHEMA');
    }

    const oversized = parseQuestionBatchJson('[' + ' '.repeat(BATCH_MAX_BYTES) + ']');
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.code).toBe('LIMIT_EXCEEDED');
    }

    const tooManyItems = parseQuestionBatchJson(
      JSON.stringify(
        Array.from({ length: BATCH_MAX_ITEMS + 1 }, (_, idx) => ({
          statement: `Questão ${idx}`,
        })),
      ),
    );
    expect(tooManyItems.ok).toBe(false);
    if (!tooManyItems.ok) {
      expect(tooManyItems.code).toBe('LIMIT_EXCEEDED');
    }

    const protoPayload = '{"questions":[{"__proto__":{"polluted":true},"statement":"x"}]}';
    const protoResult = parseQuestionBatchJson(protoPayload);
    expect(protoResult.ok).toBe(false);
    if (!protoResult.ok) {
      expect(protoResult.code).toBe('INVALID_SCHEMA');
    }

    const ctorPayload = '[{"constructor":{"prototype":{"admin":true}}}]';
    const ctorResult = parseQuestionBatchJson(ctorPayload);
    expect(ctorResult.ok).toBe(false);
    if (!ctorResult.ok) {
      expect(ctorResult.code).toBe('INVALID_SCHEMA');
    }
  });

  it('faz parse de CSV com separador vírgula e ponto-e-vírgula, aspas escapadas e cabeçalhos PT-BR/EN', () => {
    const ptCsv =
      '\uFEFFbanca;orgao;cargo;ano;materia;topico;enunciado;alternativa_a;alternativa_b;gabarito;status\r\n' +
      'CESPE/UnB;TRF-3;Analista;2025;Direito Administrativo;Atos;"Texto com ""aspas"" e\nquebra de linha";Correto;Incorreto;A;valida\r\n';
    const ptParsed = parseQuestionBatchCsv(ptCsv);
    expect(ptParsed.ok).toBe(true);
    if (ptParsed.ok) {
      expect(ptParsed.items).toHaveLength(1);
      expect(ptParsed.items[0]).toMatchObject({
        board: 'CESPE/UnB',
        agency: 'TRF-3',
        role: 'Analista',
        year: 2025,
        subject: 'Direito Administrativo',
        topic: 'Atos',
        statement: 'Texto com "aspas" e\nquebra de linha',
        officialAnswer: 'A',
        answerStatus: 'valid',
      });
      expect(ptParsed.items[0]?.alternatives).toEqual([
        { letter: 'A', text: 'Correto' },
        { letter: 'B', text: 'Incorreto' },
      ]);
    }

    const enCsv =
      'board,agency,role,year,statement,officialAnswer,answerStatus\n' +
      'FGV,TCU,Auditor,2024,"Question, with comma",B,changed\n';
    const enParsed = parseQuestionBatchCsv(enCsv);
    expect(enParsed.ok).toBe(true);
    if (enParsed.ok) {
      expect(enParsed.items[0]).toMatchObject({
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2024,
        statement: 'Question, with comma',
        officialAnswer: 'B',
        answerStatus: 'changed',
      });
    }

    const protoCsv = '__proto__,statement\npolluted,Questão x\n';
    const protoParsed = parseQuestionBatchCsv(protoCsv);
    expect(protoParsed.ok).toBe(false);

    const over500Csv =
      'board,agency,role,year,statement,officialAnswer\n' +
      Array.from({ length: BATCH_MAX_ITEMS + 1 }, (_, i) => `FGV,TCU,Auditor,2025,Q${i},A`).join(
        '\n',
      );
    const overParsed = parseQuestionBatchCsv(over500Csv);
    expect(overParsed.ok).toBe(false);
    if (!overParsed.ok) {
      expect(overParsed.code).toBe('LIMIT_EXCEEDED');
    }

    const unclosedCsv = 'board,statement\nFGV,"Sem fechar\n';
    expect(parseQuestionBatchCsv(unclosedCsv).ok).toBe(false);
  });
});

describe('ingestQuestionBatchUseCase', () => {
  it('processa lote misto com aliases, duplicatas, inválidas, XSS e bloqueio AC-72 (learning_fixation)', async () => {
    const storage = new InMemoryQuestionBankStorage();
    const clock = makeClock();
    const ids = makeSeqIds('batch');

    // Pré-semeia questão existente estilo v13 (sem boardKey) como CEBRASPE / TRF-3ª Região
    const existingV13Hash = await computeQuestionContentHash({
      statement: 'A publicidade dos atos administrativos é regra geral.',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'TRF-3ª Região',
    });
    await storage.put<ExamPackage>('exam_packages', {
      id: 'pkg-existing',
      accountId: 'local',
      createdAt: '2027-01-01T10:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      title: 'TRF-3 2025',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'TRF-3ª Região',
      role: 'Analista Judiciário',
      level: 'superior',
      format: 'cebraspe_tf',
      source: 'pdf_import',
      enabled: true,
      isRemovable: true,
      questionCount: 1,
    });
    await storage.put<Question>('questions', {
      id: 'q-existing-v13',
      accountId: 'local',
      createdAt: '2027-01-01T10:00:00.000Z',
      updatedAt: '2027-01-01T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      examPackageId: 'pkg-existing',
      statement: 'A publicidade dos atos administrativos é regra geral.',
      alternatives: [
        { letter: 'C_TF', text: 'Certo' },
        { letter: 'E_TF', text: 'Errado' },
      ],
      officialAnswer: 'C_TF',
      answerStatus: 'valid',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'TRF-3ª Região',
      role: 'Analista Judiciário',
      assetIds: [],
      contentHash: existingV13Hash,
      origin: 'real_exam',
    });

    const mixedItems = [
      // 1: válida e nova (alias CESPE/UnB -> CEBRASPE, reusa pkg-existing)
      {
        statement: 'O poder disciplinar alcança servidores públicos.',
        board: 'CESPE/UnB',
        agency: 'TRF-3',
        role: 'Analista Judiciário',
        year: 2025,
        subject: 'Direito Administrativo',
        topic: 'Poderes Administrativos',
        format: 'cebraspe_tf',
        officialAnswer: 'C_TF',
        answerStatus: 'valid',
      },
      // 2: duplicata interna da linha 1 (alias Cebraspe)
      {
        statement: 'o poder disciplinar alcanca servidores publicos.',
        board: 'Cebraspe',
        agency: 'Tribunal Regional Federal da 3ª Região',
        role: 'Analista Judiciário',
        year: 2025,
        format: 'cebraspe_tf',
        officialAnswer: 'C_TF',
      },
      // 3: duplicata contra registro v13 já no banco
      {
        statement: 'A publicidade dos atos administrativos é regra geral.',
        board: 'CESPE',
        agency: 'TRF-3',
        role: 'Analista Judiciário',
        year: 2025,
        format: 'cebraspe_tf',
        officialAnswer: 'C_TF',
      },
      // 4: inválida por AC-72 (learning_fixation)
      {
        statement: 'Mini-exercício gerado por IA.',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        origin: 'learning_fixation',
        officialAnswer: 'A',
      },
      // 5: inválida por falta de gabarito em questão válida
      {
        statement: 'Questão sem gabarito oficial.',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        answerStatus: 'valid',
      },
      // 6: inválida por XSS (SEC-08)
      {
        statement: 'Enunciado <script>window.__xss=1</script> perigoso.',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        officialAnswer: 'A',
      },
      // 7: válida e nova em outro pacote (anulada sem gabarito)
      {
        statement: 'Sobre controle externo, assinale a correta.',
        board: 'Fundação Getulio Vargas',
        agency: 'TCU',
        role: 'Auditor Federal',
        year: 2024,
        format: 'multiple_choice_4',
        alternatives: [
          { letter: 'A', text: 'Controle prévio' },
          { letter: 'B', text: 'Controle posterior' },
        ],
        answerStatus: 'annulled',
      },
    ];

    const report = await ingestQuestionBatchUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'local',
      items: mixedItems,
    });

    expect(report.totalRows).toBe(7);
    expect(report.added).toBe(2);
    expect(report.duplicate).toBe(2);
    expect(report.invalid).toBe(3);
    expect(report.previewOnly).toBe(false);
    expect(report.items[0]?.status).toBe('added');
    expect(report.items[0]?.taxonomy).toMatchObject({
      board: 'CEBRASPE',
      boardKey: 'cebraspe',
      agencyKey: 'trf-3',
      roleKey: 'analista-judiciario',
      subjectKey: 'direito-administrativo',
      topicKey: 'poderes-administrativos',
    });
    expect(report.items[1]?.status).toBe('duplicate');
    expect(report.items[2]?.status).toBe('duplicate');
    expect(report.items[3]?.issues[0]?.code).toBe('INVALID_ORIGIN');
    expect(report.items[4]?.issues[0]?.code).toBe('MISSING_ANSWER');
    expect(report.items[5]?.issues[0]?.code).toBe('XSS_REJECTED');
    expect(report.items[6]?.status).toBe('added');

    const storedQuestions = await storage.list<Question>('questions', { accountId: 'local' });
    expect(storedQuestions).toHaveLength(3); // 1 existente + 2 novas
    expect(storedQuestions.every((q) => q.origin === 'real_exam')).toBe(true);
    expect(storedQuestions.some((q) => q.statement.includes('Mini-exercício'))).toBe(false);
    expect(storedQuestions.some((q) => q.statement.includes('<script>'))).toBe(false);

    const addedCebraspe = storedQuestions.find((q) => q.statement.includes('poder disciplinar'));
    expect(addedCebraspe?.examPackageId).toBe('pkg-existing');
    expect(addedCebraspe?.boardKey).toBe('cebraspe');
    expect(addedCebraspe?.agencyKey).toBe('trf-3');
    expect(addedCebraspe?.roleKey).toBe('analista-judiciario');
    expect(addedCebraspe?.subjectKey).toBe('direito-administrativo');
    expect(addedCebraspe?.topicKey).toBe('poderes-administrativos');

    const packages = await storage.list<ExamPackage>('exam_packages', { accountId: 'local' });
    expect(packages).toHaveLength(2);
    expect(packages.find((p) => p.id === 'pkg-existing')?.questionCount).toBe(2);
  });

  it('respeita previewOnly: true com zero gravações e isola contas (local vs acc-2)', async () => {
    const storage = new InMemoryQuestionBankStorage();
    const clock = makeClock();
    const ids = makeSeqIds('iso');

    const batch = [
      {
        statement: 'Questão compartilhável entre contas distintas.',
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        year: 2025,
        officialAnswer: 'A',
        alternatives: [
          { letter: 'A', text: 'Um' },
          { letter: 'B', text: 'Dois' },
        ],
      },
    ];

    const preview = await ingestQuestionBatchUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'local',
      items: batch,
      previewOnly: true,
    });
    expect(preview.previewOnly).toBe(true);
    expect(preview.added).toBe(1);
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);
    expect(await storage.list('exam_packages', { accountId: 'local' })).toHaveLength(0);

    const commitLocal = await ingestQuestionBatchUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'local',
      items: batch,
    });
    const commitAcc2 = await ingestQuestionBatchUseCase({
      storage,
      clock,
      idGenerator: ids,
      accountId: 'acc-2',
      items: batch,
    });

    expect(commitLocal.added).toBe(1);
    expect(commitAcc2.added).toBe(1);
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(1);
    expect(await storage.list('questions', { accountId: 'acc-2' })).toHaveLength(1);
  });

  it('rejeita lote acima de 500 itens com LIMIT_EXCEEDED e zero gravações', async () => {
    const storage = new InMemoryQuestionBankStorage();
    const items = Array.from({ length: BATCH_MAX_ITEMS + 1 }, (_, i) => ({
      statement: `Questão ${i}`,
      board: 'FGV',
      agency: 'TCU',
      role: 'Auditor',
      year: 2025,
      officialAnswer: 'A',
    }));

    const report = await ingestQuestionBatchUseCase({
      storage,
      clock: makeClock(),
      idGenerator: makeSeqIds('lim'),
      accountId: 'local',
      items,
    });

    expect(report.added).toBe(0);
    expect(report.invalid).toBe(BATCH_MAX_ITEMS + 1);
    expect(report.items[0]?.issues[0]?.code).toBe('LIMIT_EXCEEDED');
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);
  });
});

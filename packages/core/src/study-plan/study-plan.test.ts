import { describe, expect, it } from 'vitest';
import {
  generateWeeklyPlan,
  applyAiPlanOrder,
  computeWeeklyPlanSummary,
  findNextStudyDate,
  getWeekStartDate,
  containsWeekdayLabel,
  parsePlanImport,
  exportPlanBlocksCsv,
  neutralizeFormulaDisplay,
  completeStudyBlock,
  postponeStudyBlock,
  reopenStudyBlock,
  generateWeeklyPlanUseCase,
  importPlanBlocksUseCase,
  saveManualStudyBlockUseCase,
  completeStudyBlockUseCase,
  postponeStudyBlockUseCase,
  deleteStudyBlockUseCase,
  getTodayStudyBlocksUseCase,
  listStudyBlocksForWeekUseCase,
  type PlanTopicCandidate,
  type StudyBlock,
} from './index';
import type { ClockPort, IdGeneratorPort } from '../ports';
import { createSyllabusTestDeps } from '../syllabus/syllabus-fake-storage';

function makeDeterministicDeps(nowIso = '2026-12-28T12:00:00.000Z') {
  let seq = 0;
  const clock: ClockPort = {
    nowMs: () => Date.parse(nowIso),
    nowIso: () => nowIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `sp-${seq}`;
    },
  };
  return { clock, idGenerator };
}

function makeCandidates(): PlanTopicCandidate[] {
  return [
    {
      subjectId: 'subj-adm',
      subjectName: 'Direito Administrativo',
      topicId: 'top-atos',
      topicName: 'Atos Administrativos',
      weight: 'high',
      completedMilestones: 0,
    },
    {
      subjectId: 'subj-const',
      subjectName: 'Direito Constitucional',
      topicId: 'top-dir',
      topicName: 'Direitos Fundamentais',
      weight: 'high',
      completedMilestones: 3,
    },
    {
      subjectId: 'subj-port',
      subjectName: 'Língua Portuguesa',
      topicId: 'top-crase',
      topicName: 'Crase',
      weight: 'medium',
      completedMilestones: 1,
    },
    {
      subjectId: 'subj-info',
      subjectName: 'Informática',
      topicId: 'top-redes',
      topicName: 'Redes de Computadores',
      weight: 'low',
      completedMilestones: 0,
    },
  ];
}

describe('study-plan: generateWeeklyPlan', () => {
  it('respeita dailyMinutes em cada dia ativo e não aloca em dias fora de studyDays', () => {
    const { clock, idGenerator } = makeDeterministicDeps();
    const result = generateWeeklyPlan({
      accountId: 'local',
      examProfileId: 'exam-trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 120,
      studyDays: [1, 2, 3, 4, 5],
      candidates: makeCandidates(),
      nowIso: clock.nowIso(),
      idGenerator,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const byDate = new Map<string, number>();
    for (const block of result.blocks) {
      byDate.set(block.plannedDate, (byDate.get(block.plannedDate) ?? 0) + block.plannedMinutes);
      expect(block.plannedMinutes).toBeGreaterThanOrEqual(15);
      expect(block.plannedMinutes).toBeLessThanOrEqual(240);
      expect(block.source).toBe('generated_auto');
      expect(block.status).toBe('pending');
      expect(containsWeekdayLabel(block.title)).toBe(false);
    }

    expect(byDate.size).toBe(5);
    expect(byDate.has('2027-01-02')).toBe(false);
    expect(byDate.has('2027-01-03')).toBe(false);
    for (const total of byDate.values()) {
      expect(total).toBeLessThanOrEqual(120);
      expect(total).toBe(120);
    }
  });

  it('distribui tempo priorizando pesos high (3) > medium (2) > low (1) e menos marcos concluídos', () => {
    const { clock, idGenerator } = makeDeterministicDeps();
    const result = generateWeeklyPlan({
      accountId: 'local',
      examProfileId: 'exam-trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 120,
      studyDays: [1, 2, 3, 4, 5, 6],
      candidates: makeCandidates(),
      nowIso: clock.nowIso(),
      idGenerator,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const byWeight = { high: 0, medium: 0, low: 0 };
    for (const block of result.blocks) {
      byWeight[block.weight] += block.plannedMinutes;
    }

    expect(byWeight.high).toBeGreaterThan(byWeight.medium);
    expect(byWeight.medium).toBeGreaterThan(byWeight.low);
    // 12 slots de 60 min: exatamente 6 high (360), 4 medium (240), 2 low (120) -> 3:2:1
    expect(byWeight.high).toBe(360);
    expect(byWeight.medium).toBe(240);
    expect(byWeight.low).toBe(120);
    // Primeiro tópico high deve ser o com 0 marcos (Atos Administrativos)
    expect(result.blocks[0]?.topicId).toBe('top-atos');
  });

  it('alterna matérias no mesmo dia quando há mais de uma matéria disponível', () => {
    const { clock, idGenerator } = makeDeterministicDeps();
    const result = generateWeeklyPlan({
      accountId: 'local',
      examProfileId: 'exam-trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 180,
      studyDays: [1, 2, 3, 4, 5],
      candidates: makeCandidates(),
      nowIso: clock.nowIso(),
      idGenerator,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const dayOne = result.blocks.filter((block) => block.plannedDate === '2026-12-28');
    expect(dayOne.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < dayOne.length; i += 1) {
      expect(dayOne[i]?.subjectId).not.toBe(dayOne[i - 1]?.subjectId);
    }
  });

  it('remove rótulos fixos de dia da semana do título gerado (AC-25)', () => {
    const { clock, idGenerator } = makeDeterministicDeps();
    const result = generateWeeklyPlan({
      accountId: 'local',
      examProfileId: 'exam-trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 60,
      studyDays: [1],
      candidates: [
        {
          subjectId: 's1',
          subjectName: 'Segunda-feira: Direito Penal',
          topicId: 't1',
          topicName: 'Quinta-feira - Crimes contra a Vida',
          weight: 'high',
          completedMilestones: 0,
        },
      ],
      nowIso: clock.nowIso(),
      idGenerator,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(containsWeekdayLabel(result.blocks[0]?.title ?? '')).toBe(false);
    expect(result.blocks[0]?.title).toContain('Direito Penal');
  });

  it('retorna erro amigável quando não há tópicos cadastrados', () => {
    const { clock, idGenerator } = makeDeterministicDeps();
    const result = generateWeeklyPlan({
      accountId: 'local',
      examProfileId: 'exam-trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 120,
      studyDays: [1, 2, 3, 4, 5],
      candidates: [],
      nowIso: clock.nowIso(),
      idGenerator,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/tópico|edital/i);
  });

  it('calcula semana civil via Date.UTC sem drift e resume progresso corretamente', () => {
    expect(getWeekStartDate('2026-12-31')).toBe('2026-12-28');
    expect(getWeekStartDate('2027-01-03')).toBe('2026-12-28');
    expect(findNextStudyDate('2027-01-01', [1, 2, 3, 4, 5])).toBe('2027-01-04');

    const blocks: StudyBlock[] = [
      {
        id: 'b1',
        accountId: 'local',
        createdAt: '2026-12-28T10:00:00.000Z',
        updatedAt: '2026-12-28T10:00:00.000Z',
        deletedAt: null,
        revision: 1,
        examProfileId: 'exam-1',
        subjectId: 's1',
        title: 'Direito Administrativo: Atos',
        plannedDate: '2026-12-28',
        plannedMinutes: 60,
        weight: 'high',
        status: 'completed',
        source: 'manual',
        orderIndex: 0,
        completedAt: '2026-12-28T11:00:00.000Z',
      },
      {
        id: 'b2',
        accountId: 'local',
        createdAt: '2026-12-28T10:00:00.000Z',
        updatedAt: '2026-12-28T10:00:00.000Z',
        deletedAt: null,
        revision: 1,
        examProfileId: 'exam-1',
        subjectId: 's2',
        title: 'Português: Crase',
        plannedDate: '2026-12-29',
        plannedMinutes: 60,
        weight: 'medium',
        status: 'pending',
        source: 'manual',
        orderIndex: 0,
      },
    ];

    expect(computeWeeklyPlanSummary(blocks, '2026-12-28')).toEqual({
      weekStartDate: '2026-12-28',
      totalPlannedMinutes: 120,
      completedMinutes: 60,
      pendingBlocks: 1,
      completedBlocks: 1,
      postponedBlocks: 0,
      completionPercent: 50,
    });
  });

  it('preserva source generated_auto quando applyAiPlanOrder não encontra IDs válidos', () => {
    const { clock, idGenerator } = makeDeterministicDeps();
    const generated = generateWeeklyPlan({
      accountId: 'local',
      examProfileId: 'exam-trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 120,
      studyDays: [1],
      candidates: makeCandidates(),
      nowIso: clock.nowIso(),
      idGenerator,
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;

    const unchanged = applyAiPlanOrder(generated.blocks, ['id-inexistente']);
    expect(unchanged).toEqual(generated.blocks);
    expect(unchanged.every((block) => block.source === 'generated_auto')).toBe(true);

    const reversedIds = [...generated.blocks].reverse().map((block) => block.id);
    const reordered = applyAiPlanOrder(generated.blocks, reversedIds);
    expect(reordered[0]?.id).toBe(reversedIds[0]);
    expect(reordered.every((block) => block.source === 'generated_ai')).toBe(true);
  });
});

describe('study-plan: parsePlanImport & SEC-03', () => {
  const subjects = [
    {
      id: 'subj-adm',
      accountId: 'local',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      canonicalKey: 'direito-administrativo',
      name: 'Direito Administrativo',
      weight: 'high' as const,
    },
  ];
  const topics = [
    {
      id: 'top-atos',
      accountId: 'local',
      subjectId: 'subj-adm',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      canonicalKey: 'direito-administrativo:atos-administrativos',
      name: 'Atos Administrativos',
      weight: 'high' as const,
    },
  ];

  it('aceita CSV com cabeçalho e vincula matéria/tópico por chave normalizada', () => {
    const csv = [
      'data,materia,topico,minutos',
      '2026-12-31,direito administrativo,atos administrativos,60',
    ].join('\n');
    const parsed = parsePlanImport(csv, subjects, topics);

    expect(parsed.ok).toBe(true);
    expect(parsed.validCount).toBe(1);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows[0]?.subjectId).toBe('subj-adm');
    expect(parsed.rows[0]?.topicId).toBe('top-atos');
    expect(parsed.rows[0]?.matchedSubject).toBe(true);
    expect(parsed.rows[0]?.matchedTopic).toBe(true);
    expect(parsed.rows[0]?.plannedMinutes).toBe(60);
  });

  it('aceita texto colado sem cabeçalho com ponto e vírgula', () => {
    const raw = '2026-12-30;Direito Administrativo;Atos Administrativos;45';
    const parsed = parsePlanImport(raw, subjects, topics);

    expect(parsed.ok).toBe(true);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0]?.plannedDate).toBe('2026-12-30');
    expect(parsed.rows[0]?.plannedMinutes).toBe(45);
  });

  it('neutraliza e bloqueia fórmulas CSV (=, +, -, @) na importação e na exportação (SEC-03)', () => {
    expect(neutralizeFormulaDisplay('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(neutralizeFormulaDisplay('+1+1')).toBe("'+1+1");
    expect(neutralizeFormulaDisplay('@cmd')).toBe("'@cmd");

    const malicious = '2026-12-31,=HYPERLINK("https://evil.example"),Atos,60';
    const parsed = parsePlanImport(malicious, subjects, topics);

    expect(parsed.ok).toBe(false);
    expect(parsed.errorCount).toBe(1);
    expect(parsed.rows[0]?.formulaNeutralized).toBe(true);
    expect(parsed.rows[0]?.subjectName.startsWith("'=")).toBe(true);
    expect(parsed.rows[0]?.errors.join(' ')).toMatch(/fórmula/i);

    const csvOut = exportPlanBlocksCsv(
      [
        {
          id: 'b1',
          accountId: 'local',
          createdAt: '2026-12-31T10:00:00.000Z',
          updatedAt: '2026-12-31T10:00:00.000Z',
          deletedAt: null,
          revision: 1,
          examProfileId: 'exam-1',
          subjectId: 'subj-adm',
          title: '=cmd',
          plannedDate: '2026-12-31',
          plannedMinutes: 60,
          weight: 'high',
          status: 'pending',
          source: 'manual',
          orderIndex: 0,
        },
      ],
      new Map([['subj-adm', 'Direito Administrativo']]),
    );
    expect(csvOut).toContain('"\'=cmd"');
  });

  it('rejeita data inválida, minutos fora de 15..240 e mais de 200 linhas', () => {
    const invalidRows = [
      '2026-02-30,Direito Administrativo,Atos,60',
      '2026-12-31,Direito Administrativo,Atos,10',
      '2026-12-31,Direito Administrativo,Atos,300',
    ].join('\n');
    const parsedInvalid = parsePlanImport(invalidRows, subjects, topics);
    expect(parsedInvalid.ok).toBe(false);
    expect(parsedInvalid.errorCount).toBe(3);

    const manyRows = Array.from(
      { length: 201 },
      () => '2026-12-31,Direito Administrativo,Atos,30',
    ).join('\n');
    const parsedTooMany = parsePlanImport(manyRows, subjects, topics);
    expect(parsedTooMany.ok).toBe(false);
    expect(parsedTooMany.globalError).toMatch(/200/);
  });

  it('rejeita arquivo acima de 1 MB', () => {
    const oversized = 'a'.repeat(1024 * 1024 + 10);
    const parsed = parsePlanImport(oversized, subjects, topics);
    expect(parsed.ok).toBe(false);
    expect(parsed.globalError).toMatch(/1 MB/i);
  });
});

describe('study-plan: rescheduleBlock', () => {
  const baseBlock: StudyBlock = {
    id: 'blk-1',
    accountId: 'local',
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
    deletedAt: null,
    revision: 1,
    examProfileId: 'exam-trf',
    subjectId: 'subj-adm',
    title: 'Direito Administrativo: Atos',
    plannedDate: '2027-01-01', // sexta
    plannedMinutes: 60,
    weight: 'high',
    status: 'pending',
    source: 'generated_auto',
    orderIndex: 0,
  };

  it('marca concluído com completedAt e permite reabrir limpando completedAt', () => {
    const done = completeStudyBlock(baseBlock, '2027-01-01T15:00:00.000Z');
    expect(done.status).toBe('completed');
    expect(done.completedAt).toBe('2027-01-01T15:00:00.000Z');
    expect(done.revision).toBe(2);

    const reopened = reopenStudyBlock(done, '2027-01-01T16:00:00.000Z');
    expect(reopened.status).toBe('pending');
    expect(reopened.completedAt).toBeUndefined();
    expect(reopened.revision).toBe(3);
  });

  it('adia para o próximo dia de estudo preservando postponedFromDate sem culpa', () => {
    const moved = postponeStudyBlock(baseBlock, {
      studyDays: [1, 2, 3, 4, 5],
      nowIso: '2027-01-01T18:00:00.000Z',
    });
    expect(moved.plannedDate).toBe('2027-01-04'); // pula sáb/dom para segunda
    expect(moved.postponedFromDate).toBe('2027-01-01');
    expect(moved.status).toBe('pending');

    const movedAgain = postponeStudyBlock(moved, {
      studyDays: [1, 2, 3, 4, 5],
      nowIso: '2027-01-04T18:00:00.000Z',
    });
    expect(movedAgain.plannedDate).toBe('2027-01-05');
    expect(movedAgain.postponedFromDate).toBe('2027-01-01');

    const archived = postponeStudyBlock(baseBlock, {
      studyDays: [1, 2, 3, 4, 5],
      mode: 'archive',
      nowIso: '2027-01-01T18:00:00.000Z',
    });
    expect(archived.status).toBe('postponed');
    expect(archived.postponedFromDate).toBe('2027-01-01');
  });
});

describe('study-plan: use-cases e isolamento accountId / examProfileId', () => {
  async function seedSyllabus(
    deps: ReturnType<typeof createSyllabusTestDeps>,
    accountId: string,
    examProfileId: string,
  ) {
    const now = deps.clock.nowIso();
    await deps.storage.put('subjects', {
      id: `${accountId}-${examProfileId}-subj`,
      accountId,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      canonicalKey: `dir-adm-${examProfileId}`,
      name: 'Direito Administrativo',
      weight: 'high',
    });
    await deps.storage.put('topics', {
      id: `${accountId}-${examProfileId}-top`,
      accountId,
      subjectId: `${accountId}-${examProfileId}-subj`,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      canonicalKey: `dir-adm-${examProfileId}:atos`,
      name: 'Atos Administrativos',
      weight: 'high',
    });
    await deps.storage.put('exam_topic_links', {
      id: `${accountId}-${examProfileId}-lnk`,
      accountId,
      examProfileId,
      subjectId: `${accountId}-${examProfileId}-subj`,
      topicId: `${accountId}-${examProfileId}-top`,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      canonicalKey: `${examProfileId}:dir-adm:atos`,
      weight: 'high',
      decoupled: false,
      milestones: {
        theory: false,
        questions: false,
        review1: false,
        review2: false,
        review3: false,
      },
    });
  }

  it('isola blocos entre contas (local vs acc-2) e concursos (TRF vs TSE) e alimenta getTodayStudyBlocksUseCase', async () => {
    const deps = createSyllabusTestDeps('uc');
    await seedSyllabus(deps, 'local', 'trf');
    await seedSyllabus(deps, 'local', 'tse');
    await seedSyllabus(deps, 'acc-2', 'trf');

    const genTrf = await generateWeeklyPlanUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      examProfileId: 'trf',
      weekStartDate: '2026-12-28',
      dailyMinutes: 60,
      studyDays: [1, 2, 3, 4, 5],
    });
    expect(genTrf.ok).toBe(true);

    await saveManualStudyBlockUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      examProfileId: 'tse',
      input: {
        subjectId: 'local-tse-subj',
        topicId: 'local-tse-top',
        title: 'Direito Eleitoral: Ações',
        plannedDate: '2026-12-28',
        plannedMinutes: 45,
        weight: 'medium',
      },
    });

    await saveManualStudyBlockUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'acc-2',
      examProfileId: 'trf',
      input: {
        subjectId: 'acc-2-trf-subj',
        title: 'Outro usuário',
        plannedDate: '2026-12-28',
        plannedMinutes: 30,
        weight: 'low',
      },
    });

    const localTrfBlocks = await listStudyBlocksForWeekUseCase(
      deps.storage,
      'local',
      'trf',
      '2026-12-28',
    );
    const localTseBlocks = await listStudyBlocksForWeekUseCase(
      deps.storage,
      'local',
      'tse',
      '2026-12-28',
    );
    const acc2TrfBlocks = await listStudyBlocksForWeekUseCase(
      deps.storage,
      'acc-2',
      'trf',
      '2026-12-28',
    );

    // dailyMinutes = 60 gera 2 blocos de 30 min por dia ativo (5 dias = 10 blocos, soma 60 min/dia)
    expect(localTrfBlocks).toHaveLength(10);
    expect(
      localTrfBlocks
        .filter((b) => b.plannedDate === '2026-12-28')
        .reduce((acc, b) => acc + b.plannedMinutes, 0),
    ).toBe(60);
    expect(localTseBlocks).toHaveLength(1);
    expect(acc2TrfBlocks).toHaveLength(1);

    const todayBefore = await getTodayStudyBlocksUseCase(
      deps.storage,
      'local',
      'trf',
      '2026-12-28T10:00:00.000Z',
    );
    expect(todayBefore).toHaveLength(2);

    for (const block of todayBefore) {
      await completeStudyBlockUseCase({
        storage: deps.storage,
        clock: deps.clock,
        accountId: 'local',
        examProfileId: 'trf',
        blockId: block.id,
      });
    }
    const todayAfterComplete = await getTodayStudyBlocksUseCase(
      deps.storage,
      'local',
      'trf',
      '2026-12-28',
    );
    expect(todayAfterComplete).toHaveLength(0);

    // Adiar bloco de terça para quarta e verificar persistência
    const tuesdayBlock = localTrfBlocks.find((b) => b.plannedDate === '2026-12-29')!;
    const postponed = await postponeStudyBlockUseCase({
      storage: deps.storage,
      clock: deps.clock,
      accountId: 'local',
      examProfileId: 'trf',
      blockId: tuesdayBlock.id,
      studyDays: [1, 2, 3, 4, 5],
    });
    expect(postponed.plannedDate).toBe('2026-12-30');
    expect(postponed.postponedFromDate).toBe('2026-12-29');

    // Soft-delete remove da listagem ativa
    await deleteStudyBlockUseCase({
      storage: deps.storage,
      clock: deps.clock,
      accountId: 'local',
      examProfileId: 'tse',
      blockId: localTseBlocks[0]!.id,
    });
    expect(
      await listStudyBlocksForWeekUseCase(deps.storage, 'local', 'tse', '2026-12-28'),
    ).toHaveLength(0);

    // Importação via use-case bloqueia linha com fórmula e persiste válidas
    const badImport = await importPlanBlocksUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      examProfileId: 'trf',
      rows: [
        {
          plannedDate: '2026-12-31',
          subjectId: 'local-trf-subj',
          title: '=EVIL()',
          plannedMinutes: 30,
          weight: 'high',
        },
      ],
    });
    expect(badImport.ok).toBe(false);

    const goodImport = await importPlanBlocksUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      examProfileId: 'trf',
      rows: [
        {
          plannedDate: '2026-12-31',
          subjectId: 'local-trf-subj',
          topicId: 'local-trf-top',
          title: 'Revisão Atos Administrativos',
          plannedMinutes: 45,
          weight: 'high',
        },
      ],
    });
    expect(goodImport.ok).toBe(true);
    if (goodImport.ok) {
      expect(goodImport.blocks[0]?.source).toBe('imported');
    }
  });
});

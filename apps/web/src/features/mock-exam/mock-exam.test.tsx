import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryBlobAdapter, InMemoryStorageAdapter } from '@guara/adapters-storage';
import type { ExamPackage, MockExamRun, Question, Subject } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { ZenBar } from '../../shell/ZenBar';
import { MockExamConfigPage } from './MockExamConfigPage';
import { MockExamReportPage } from './MockExamReportPage';
import { MockExamZenPage } from './MockExamZenPage';

const BASE_ISO = '2027-01-01T12:00:00.000Z';

function makeHarness(initialMs: number = Date.now()) {
  let seq = 0;
  let nowMs = initialMs;
  const storage = new InMemoryStorageAdapter();
  const objectStorage = new InMemoryBlobAdapter();
  const clock: ClockPort & { advance(ms: number): void } = {
    nowMs: () => nowMs,
    nowIso: () => new Date(nowMs).toISOString(),
    advance(ms: number) {
      nowMs += ms;
    },
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `mock-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, objectStorage, clock, idGenerator, queryClient };
}

function renderMockRoutes(
  initialPath: string,
  pages: {
    readonly config?: () => React.ReactElement;
    readonly exam?: () => React.ReactElement;
    readonly report?: () => React.ReactElement;
  },
  queryClient: QueryClient,
) {
  const rootRoute = createRootRoute();
  const configRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar/simulado',
    component: pages.config ?? (() => <div>Stub T-25</div>),
  });
  const examRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar/simulado/prova',
    validateSearch: (search: Record<string, unknown>) => ({
      ...(typeof search.id === 'string' && search.id.trim().length > 0
        ? { id: search.id.trim() }
        : {}),
    }),
    component: () => (
      <div>
        <ZenBar pathname="/estudar/simulado/prova" />
        {pages.exam ? pages.exam() : <div>Stub T-26</div>}
      </div>
    ),
  });
  const reportRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar/simulado/boletim',
    validateSearch: (search: Record<string, unknown>) => ({
      ...(typeof search.id === 'string' && search.id.trim().length > 0
        ? { id: search.id.trim() }
        : {}),
    }),
    component: pages.report ?? (() => <div>Stub T-27</div>),
  });
  const importPdfRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/edital/provas/importar-pdf',
    component: () => <div>Stub T-40</div>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([configRoute, examRoute, reportRoute, importPdfRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });

  return {
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

async function seedMockExamData(
  storage: InMemoryStorageAdapter,
  options: { readonly cutoffScore?: number | null } = {},
) {
  await storage.put('exam_profiles', {
    id: 'exam-1',
    accountId: 'local',
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    revision: 1,
    name: 'PF Agente',
    category: 'Policial',
    questionFormat: 'cebraspe',
    targetExam: 'Agente',
    level: 'superior',
    aiGuidelines: '',
    radarArea: 'Policial',
    radarKeywords: [],
    cutoffScore: options.cutoffScore === undefined ? 60 : options.cutoffScore,
    scoringMode: 'cebraspe',
    status: 'active',
  });
  await storage.put('app_settings', {
    id: 'set-active',
    accountId: 'local',
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    revision: 1,
    key: 'active_exam_profile',
    value: 'exam-1',
  });
  const subjAdm: Subject = {
    id: 'subj-adm',
    accountId: 'local',
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    revision: 1,
    canonicalKey: 'dir-adm',
    name: 'Direito Administrativo',
    weight: 'high',
  };
  await storage.put('subjects', subjAdm);

  const pkgCebraspe: ExamPackage = {
    id: 'pkg-ceb',
    accountId: 'local',
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    revision: 1,
    title: 'PF 2025',
    board: 'CEBRASPE',
    year: 2025,
    agency: 'PF',
    role: 'Agente',
    level: 'superior',
    format: 'cebraspe_tf',
    source: 'pdf_import',
    enabled: true,
    isRemovable: true,
    questionCount: 3,
  };
  await storage.put('exam_packages', pkgCebraspe);

  const qList: Question[] = [
    {
      id: 'q-c1',
      accountId: 'local',
      createdAt: BASE_ISO,
      updatedAt: BASE_ISO,
      deletedAt: null,
      revision: 1,
      examPackageId: 'pkg-ceb',
      questionNumber: 1,
      statement: 'A autotutela permite à Administração anular seus atos ilegais.',
      alternatives: [
        { letter: 'C_TF', text: 'Certo' },
        { letter: 'E_TF', text: 'Errado' },
      ],
      officialAnswer: 'C_TF',
      answerStatus: 'valid',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'PF',
      role: 'Agente',
      subjectId: 'subj-adm',
      assetIds: [],
      contentHash: '1'.padStart(64, 'a'),
      origin: 'real_exam',
    },
    {
      id: 'q-c2',
      accountId: 'local',
      createdAt: BASE_ISO,
      updatedAt: BASE_ISO,
      deletedAt: null,
      revision: 1,
      examPackageId: 'pkg-ceb',
      questionNumber: 2,
      statement: 'O poder discricionário dispensa qualquer limite legal.',
      alternatives: [
        { letter: 'C_TF', text: 'Certo' },
        { letter: 'E_TF', text: 'Errado' },
      ],
      officialAnswer: 'E_TF',
      answerStatus: 'valid',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'PF',
      role: 'Agente',
      subjectId: 'subj-adm',
      assetIds: [],
      contentHash: '2'.padStart(64, 'a'),
      origin: 'real_exam',
    },
    {
      id: 'q-c3',
      accountId: 'local',
      createdAt: BASE_ISO,
      updatedAt: BASE_ISO,
      deletedAt: null,
      revision: 1,
      examPackageId: 'pkg-ceb',
      questionNumber: 3,
      statement: 'Item anulado pela banca após recurso.',
      alternatives: [
        { letter: 'C_TF', text: 'Certo' },
        { letter: 'E_TF', text: 'Errado' },
      ],
      officialAnswer: 'C_TF',
      answerStatus: 'annulled',
      board: 'CEBRASPE',
      year: 2025,
      agency: 'PF',
      role: 'Agente',
      subjectId: 'subj-adm',
      assetIds: [],
      contentHash: '3'.padStart(64, 'a'),
      origin: 'real_exam',
    },
  ];
  for (const q of qList) {
    await storage.put('questions', q);
  }
}

describe('MockExamConfigPage (T-25), MockExamZenPage (T-26) e MockExamReportPage (T-27)', () => {
  it('bloqueia início com role="alert" único quando quantidade solicitada excede o banco real e permite ajustar', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await seedMockExamData(storage);

    renderMockRoutes(
      '/estudar/simulado',
      {
        config: () => (
          <MockExamConfigPage storage={storage} clock={clock} idGenerator={idGenerator} />
        ),
      },
      queryClient,
    );

    await screen.findByText(/3 questões reais disponíveis/i);
    fireEvent.click(screen.getByRole('button', { name: '20' }));
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar simulado' }));

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain('3');
    expect(await storage.list<MockExamRun>('mock_exam_runs', { accountId: 'local' })).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Ajustar para 3' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('executa Prova real Cebraspe sem botão Pausar, sem vazar gabarito no DOM, permite Deixar em branco e entrega para T-27 com Caderno de Erros desacoplado', async () => {
    const { storage, objectStorage, clock, idGenerator, queryClient } = makeHarness();
    await seedMockExamData(storage, { cutoffScore: 50 });

    const errorNotebookPort = {
      sendWrongQuestions: vi.fn().mockResolvedValue({
        ok: true,
        queuedCount: 1,
        message: '1 questão errada separada para o Caderno de Erros.',
      }),
    };

    const { container } = renderMockRoutes(
      '/estudar/simulado',
      {
        config: () => (
          <MockExamConfigPage storage={storage} clock={clock} idGenerator={idGenerator} />
        ),
        exam: () => (
          <MockExamZenPage
            storage={storage}
            objectStorage={objectStorage}
            clock={clock}
            idGenerator={idGenerator}
          />
        ),
        report: () => (
          <MockExamReportPage
            storage={storage}
            errorNotebookPort={errorNotebookPort}
          />
        ),
      },
      queryClient,
    );

    await screen.findByText(/3 questões reais disponíveis/i);
    fireEvent.click(screen.getByRole('button', { name: /Prova real/i }));
    fireEvent.change(screen.getByLabelText('Quantidade personalizada'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar simulado' }));

    await screen.findByText(/A autotutela permite/i);
    expect(screen.getAllByTestId('zen-timer')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Pausar/i })).toBeNull();
    expect(container.querySelector('[data-answer]')).toBeNull();

    // Responder q1 errada (E_TF), marcar dúvida e avançar
    fireEvent.click(screen.getByRole('button', { name: /Errado/i }));
    fireEvent.click(screen.getByRole('button', { name: /Marcar como dúvida/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));

    // Deixar q2 em branco
    await screen.findByText(/O poder discricionário/i);
    fireEvent.click(screen.getByRole('button', { name: 'Deixar em branco' }));

    // Entregar prova com confirmação
    fireEvent.click(screen.getByRole('button', { name: 'Entregar prova' }));
    const confirmDialog = await screen.findByRole('dialog', { name: /Entregar simulado\?/i });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Confirmar entrega' }));

    // T-27 Boletim
    await screen.findByTestId('mock-report-summary');
    expect(screen.getByText(/Anuladas não penalizam/i)).toBeTruthy();
    expect(screen.queryByText(/NaN|Infinity/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Enviar erradas ao Caderno de Erros' }));
    await waitFor(() => {
      expect(errorNotebookPort.sendWrongQuestions).toHaveBeenCalledTimes(1);
    });
    await screen.findByText(/1 questão errada separada/i);
  });

  it('exibe fallback limpo para id inexistente em T-27 e mensagem neutra quando cutoffScore não existe', async () => {
    const { storage, queryClient } = makeHarness();
    await seedMockExamData(storage, { cutoffScore: null });

    // Caso 1: id inexistente
    const notFoundView = renderMockRoutes(
      '/estudar/simulado/boletim?id=nao-existe',
      { report: () => <MockExamReportPage storage={storage} /> },
      queryClient,
    );
    await screen.findByTestId('mock-report-not-found');
    expect(screen.getByRole('link', { name: 'Voltar para Simulado' }).getAttribute('href')).toBe(
      '/estudar/simulado',
    );
    notFoundView.unmount();

    // Caso 2: concurso sem nota de corte
    await storage.put('mock_exam_runs', {
      id: 'run-no-cutoff',
      accountId: 'local',
      createdAt: BASE_ISO,
      updatedAt: BASE_ISO,
      deletedAt: null,
      revision: 2,
      examProfileId: 'exam-1',
      format: 'cebraspe',
      mode: 'real_exam',
      status: 'completed',
      questionIds: ['q-c1'],
      answers: {
        'q-c1': {
          questionId: 'q-c1',
          selectedOption: 'C_TF',
          isBlank: false,
          flaggedForReview: false,
          answeredAt: BASE_ISO,
        },
      },
      durationMs: 1_800_000,
      startedAt: BASE_ISO,
      targetEndAtMs: Date.parse(BASE_ISO) + 1_800_000,
      finishedAt: BASE_ISO,
      score: {
        totalQuestions: 1,
        answeredCount: 1,
        correctCount: 1,
        wrongCount: 0,
        blankCount: 0,
        annulledCount: 0,
        netScore: 1,
        netPercent: 100,
        cutoffDiff: null,
        avgSecondsPerQuestion: 20,
      },
      idempotencyKey: 'mock-exam:run-no-cutoff',
    });

    renderMockRoutes(
      '/estudar/simulado/boletim?id=run-no-cutoff',
      { report: () => <MockExamReportPage storage={storage} /> },
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await screen.findByText('Nota de corte não definida neste concurso');
    expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
  });
});

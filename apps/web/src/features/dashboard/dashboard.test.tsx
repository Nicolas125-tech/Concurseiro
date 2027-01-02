import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  HOME_LAYOUT_PREFS_SETTING_KEY,
  type BackupSessionLogRecord,
  type DueReviewsSummaryPort,
  type MockExamRun,
  type QuestionAttempt,
  type Subject,
} from '@guara/core';
import type { ClockPort, EntityRecord, IdGeneratorPort } from '@guara/core/ports';
import { PerformancePage } from './PerformancePage';
import { TodayPage } from './TodayPage';

function makeHarness(nowIso = '2027-01-06T12:00:00.000Z') {
  let seq = 0;
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(nowIso),
    nowIso: () => nowIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `dash-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, clock, idGenerator, queryClient, nowIso };
}

function renderDashboard(
  ui: React.ReactElement,
  queryClient: QueryClient,
  initialEntry: '/hoje' | '/hoje/desempenho' = '/hoje',
) {
  const rootRoute = createRootRoute();
  const routes = [
    '/hoje',
    '/hoje/desempenho',
    '/revisar',
    '/estudar/aprender',
    '/estudar/questoes',
    '/estudar/simulado',
    '/estudar/simulado/boletim',
    '/edital/plano',
    '/mundo/minhas-provas',
    '/inicio-guiado/concurso',
  ].map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: path === initialEntry ? () => ui : () => <div>Stub {path}</div>,
    }),
  );

  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

async function seedExamAndData(storage: InMemoryStorageAdapter, nowIso: string) {
  await storage.put('exam_profiles', {
    id: 'exam-trf',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    name: 'TRF-3 Analista',
    category: 'Tribunais',
    questionFormat: 'cebraspe',
    targetExam: 'Analista',
    level: 'superior',
    aiGuidelines: '',
    radarArea: 'Tribunais',
    radarKeywords: ['trf'],
    examDate: '2027-01-16',
    cutoffScore: 60,
    status: 'active',
  });
  await storage.put('app_settings', {
    id: 'set-active-exam',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    key: 'active_exam_profile',
    value: 'exam-trf',
  } as EntityRecord);
  await storage.put('subjects', {
    id: 'subj-adm',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    canonicalKey: 'direito-adm',
    weight: 'high',
    name: 'Direito Administrativo',
  } as Subject);
  await storage.put('question_attempts', {
    id: 'att-1',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    sessionId: 's1',
    examProfileId: 'exam-trf',
    questionId: 'q1',
    subjectId: 'subj-adm',
    isCorrect: true,
    struckOptions: [],
    elapsedMs: 10000,
    idempotencyKey: 'att-1',
  } as QuestionAttempt);
  await storage.put('question_attempts', {
    id: 'att-2',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    sessionId: 's1',
    examProfileId: 'exam-trf',
    questionId: 'q2',
    subjectId: 'subj-adm',
    isCorrect: null,
    struckOptions: [],
    elapsedMs: 10000,
    idempotencyKey: 'att-2',
  } as QuestionAttempt);
  await storage.put('session_logs', {
    id: 'log-1',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    startedAt: nowIso,
    idempotencyKey: 'focus-study-1',
    totalQuestions: 0,
    correctQuestions: 0,
    subjectQuery: 'Estudo livre',
    mode: 'free_study',
    focusCategory: 'study',
    durationSeconds: 5400,
    durationMinutes: 90,
  } as BackupSessionLogRecord);
  await storage.put('session_logs', {
    id: 'log-2',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    startedAt: nowIso,
    idempotencyKey: 'focus-work-1',
    totalQuestions: 0,
    correctQuestions: 0,
    subjectQuery: 'Trabalho livre',
    mode: 'free_work',
    focusCategory: 'work',
    durationSeconds: 1800,
    durationMinutes: 30,
  } as BackupSessionLogRecord);
  await storage.put('mock_exam_runs', {
    id: 'mock-run-1',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    examProfileId: 'exam-trf',
    format: 'cebraspe',
    mode: 'real_exam',
    status: 'completed',
    questionIds: ['q1'],
    answers: {},
    durationMs: 600_000,
    startedAt: '2027-01-05T10:00:00.000Z',
    targetEndAtMs: 0,
    finishedAt: '2027-01-05T10:10:00.000Z',
    score: {
      totalQuestions: 20,
      answeredCount: 20,
      correctCount: 15,
      wrongCount: 5,
      blankCount: 0,
      annulledCount: 0,
      netScore: 10,
      netPercent: 50,
      cutoffDiff: -10,
      avgSecondsPerQuestion: 30,
    },
    idempotencyKey: 'mock-idem-1',
  } as MockExamRun);
}

describe('Dashboard T-18 (Hoje minimalista) e T-19 (Desempenho)', () => {
  afterEach(() => {
    cleanup();
  });

  it('T-18 mantém exatamente 1 Hero --surface-ink, permite ocultar/reordenar/restaurar blocos e persiste após remontagem', async () => {
    const h = makeHarness();
    await seedExamAndData(h.storage, h.nowIso);
    const dueReviewsPort: DueReviewsSummaryPort = { getDueCount: async () => 2 };

    const first = renderDashboard(
      <TodayPage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        dueReviewsPort={dueReviewsPort}
      />,
      h.queryClient,
      '/hoje',
    );

    await screen.findByTestId('daily-trail-section');
    expect(document.querySelectorAll('.guara-hero-surface')).toHaveLength(1);
    expect(await screen.findByTestId('home-block-consistency_28d')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Personalizar blocos/i }));
    const customizer = await screen.findByTestId('home-blocks-customizer');

    // Ocultar Contagem regressiva
    fireEvent.click(within(customizer).getByRole('switch', { name: /Exibir Contagem regressiva/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('home-block-exam_countdown')).toBeNull();
    });

    // Subir Acerto por matéria
    fireEvent.click(within(customizer).getByRole('button', { name: 'Subir Acerto por matéria' }));
    await waitFor(() => {
      expect(screen.getByTestId('home-blocks-live-status').textContent).toContain(
        'Acerto por matéria',
      );
    });

    // Remontar e confirmar persistência
    first.unmount();
    const freshClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderDashboard(
      <TodayPage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        dueReviewsPort={dueReviewsPort}
      />,
      freshClient,
      '/hoje',
    );

    await screen.findByTestId('home-block-subject_accuracy');
    expect(screen.queryByTestId('home-block-exam_countdown')).toBeNull();

    // Restaurar padrão devolve os 4 blocos visíveis na ordem inicial
    fireEvent.click(screen.getByRole('button', { name: /Personalizar blocos/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
    await waitFor(() => {
      expect(screen.getByTestId('home-block-exam_countdown')).toBeInTheDocument();
      expect(
        Array.from(document.querySelectorAll('[data-home-block-key]')).map((el) =>
          el.getAttribute('data-home-block-key'),
        ),
      ).toEqual(['consistency_28d', 'weekly_goals', 'exam_countdown', 'subject_accuracy']);
    });
  });

  it('T-18 mantém Hero e customizador acessíveis ao ocultar todos os blocos e recupera prefs corrompidas', async () => {
    const h = makeHarness();
    await seedExamAndData(h.storage, h.nowIso);
    await h.storage.put('app_settings', {
      id: 'bad-home-layout',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      key: HOME_LAYOUT_PREFS_SETTING_KEY,
      value: JSON.stringify({ blocks: [{ key: 'hack', order: 99 }] }),
    } as EntityRecord);

    renderDashboard(
      <TodayPage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        dueReviewsPort={{ getDueCount: async () => 0 }}
      />,
      h.queryClient,
      '/hoje',
    );

    await screen.findByTestId('home-block-consistency_28d');
    expect(document.querySelectorAll('[data-home-block-key]')).toHaveLength(4);

    fireEvent.click(screen.getByRole('button', { name: /Personalizar blocos/i }));
    const customizer = await screen.findByTestId('home-blocks-customizer');
    for (const label of [
      'Exibir Constância 28 dias',
      'Exibir Metas da semana',
      'Exibir Contagem regressiva',
      'Exibir Acerto por matéria',
    ]) {
      fireEvent.click(within(customizer).getByRole('switch', { name: label }));
    }

    await screen.findByTestId('home-blocks-all-hidden');
    expect(screen.getByTestId('daily-trail-section')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Personalizar blocos/i })).toBeInTheDocument();
    expect(
      within(screen.getByTestId('home-blocks-all-hidden')).getByRole('button', {
        name: 'Restaurar padrão',
      }),
    ).toBeInTheDocument();
  });

  it('T-19 exibe métricas reais consolidadas e isola falha parcial de listMockHistoryUseCase com role="alert" único', async () => {
    const h = makeHarness();
    await seedExamAndData(h.storage, h.nowIso);

    renderDashboard(
      <PerformancePage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        listMockHistory={async () => {
          throw new Error('Falha simulada');
        }}
      />,
      h.queryClient,
      '/hoje/desempenho',
    );

    expect(await screen.findByRole('heading', { name: 'Desempenho' })).toBeInTheDocument();
    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(within(screen.getByTestId('perf-mock-history')).getByRole('alert')).toBeInTheDocument();

    // Demais seções continuam funcionais com dados reais
    expect(screen.getByTestId('perf-subject-accuracy').textContent).toContain(
      'Direito Administrativo',
    );
    expect(screen.getByTestId('perf-subject-accuracy').textContent).toContain('1/1');
    expect(screen.getByTestId('perf-subject-accuracy').textContent).toContain('100%');
    expect(screen.getByTestId('perf-weekly-hours').textContent).toContain('1h 30min');
    expect(screen.getByTestId('perf-weekly-hours').textContent).toContain('30 min');
    expect(screen.getByTestId('gamification-grid-28d').children).toHaveLength(28);
    expect(screen.getAllByText(/Nível 1/).length).toBeGreaterThanOrEqual(1);

    const bodyText = document.body.textContent ?? '';
    expect(bodyText).not.toMatch(/NaN|Infinity|ranking|leaderboard|loja virtual|moedas|corações|vidas/i);
  });

  it('T-19 exibe estado vazio calmo sem NaN/-Infinity quando não há questões, horas ou simulados', async () => {
    const h = makeHarness();
    renderDashboard(
      <PerformancePage storage={h.storage} clock={h.clock} idGenerator={h.idGenerator} />,
      h.queryClient,
      '/hoje/desempenho',
    );

    expect(await screen.findByRole('heading', { name: 'Desempenho' })).toBeInTheDocument();
    await screen.findByTestId('perf-subject-accuracy-empty');
    expect(screen.getByTestId('perf-weekly-hours').textContent).toContain('0 min');
    expect(screen.getByTestId('perf-mock-history-empty')).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/NaN|-Infinity|Infinity/);
  });
});

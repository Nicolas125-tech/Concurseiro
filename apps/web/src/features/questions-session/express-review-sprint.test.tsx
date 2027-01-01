import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryBlobAdapter, InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  EXPRESS_REVIEW_DURATION_MS,
  buildActiveQuestionSessionKey,
  buildFinalSprintSettingKey,
  createCountdown,
  type ActiveQuestionSessionState,
  type BackupSessionLogRecord,
  type ExamPackage,
  type Question,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { ZenBar } from '../../shell/ZenBar';
import { TodayPage } from '../today-trail/TodayPage';
import { QuestionsFilterPage } from './QuestionsFilterPage';
import { QuestionsZenSessionPage } from './QuestionsZenSessionPage';
import { StudyHubOverviewPage } from './StudyHubOverviewPage';

const NOW_ISO = '2027-01-01T12:00:00.000Z';

function makeHarness(nowIso = NOW_ISO) {
  let seq = 0;
  let currentMs = Date.parse(nowIso);
  const storage = new InMemoryStorageAdapter();
  const objectStorage = new InMemoryBlobAdapter();
  const clock: ClockPort = {
    nowMs: () => currentMs,
    nowIso: () => new Date(currentMs).toISOString(),
  };
  const advanceMs = (delta: number) => {
    currentMs += delta;
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `er-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, objectStorage, clock, advanceMs, idGenerator, queryClient };
}

function renderWithRoutes(
  initialPath: string,
  views: {
    readonly today?: () => React.ReactElement;
    readonly hub?: () => React.ReactElement;
    readonly filter?: () => React.ReactElement;
    readonly session?: () => React.ReactElement;
  },
  queryClient: QueryClient,
) {
  const rootRoute = createRootRoute();
  const defs = [
    { path: '/hoje', fn: views.today },
    { path: '/hoje/desempenho', fn: undefined },
    { path: '/estudar', fn: views.hub },
    { path: '/estudar/questoes', fn: views.filter },
    { path: '/estudar/questoes/sessao', fn: views.session },
    { path: '/estudar/aprender', fn: undefined },
    { path: '/estudar/simulado', fn: undefined },
    { path: '/estudar/sala-de-aula', fn: undefined },
    { path: '/edital/plano', fn: undefined },
    { path: '/edital/provas/importar-pdf', fn: undefined },
    { path: '/inicio-guiado/concurso', fn: undefined },
  ].map(({ path, fn }) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: fn ?? (() => <div>Stub {path}</div>),
    }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(defs),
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

async function seedExam(
  storage: InMemoryStorageAdapter,
  examDate: string | null,
  withQuestions = true,
) {
  await storage.put('exam_profiles', {
    id: 'exam-1',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    name: 'TRF-3',
    category: 'Tribunais',
    questionFormat: 'a-e',
    targetExam: 'Analista',
    level: 'superior',
    aiGuidelines: '',
    radarArea: 'Tribunais',
    radarKeywords: [],
    examDate,
    status: 'active',
  });
  await storage.put('app_settings', {
    id: 'set-active',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    key: 'active_exam_profile',
    value: 'exam-1',
  });

  if (!withQuestions) {
    return;
  }

  const pkg: ExamPackage = {
    id: 'pkg-1',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    title: 'TRF-3 2025',
    board: 'FGV',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista',
    level: 'superior',
    format: 'multiple_choice_4',
    source: 'pdf_import',
    enabled: true,
    isRemovable: true,
    questionCount: 1,
  };
  await storage.put('exam_packages', pkg);

  const q1: Question = {
    id: 'q-1',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-1',
    questionNumber: 1,
    statement: 'Qual princípio exige transparência nos atos administrativos?',
    alternatives: [
      { letter: 'A', text: 'Publicidade.' },
      { letter: 'B', text: 'Sigilo irrestrito.' },
    ],
    officialAnswer: 'A',
    answerStatus: 'valid',
    board: 'FGV',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista',
    assetIds: [],
    contentHash: '1'.repeat(64),
    origin: 'real_exam',
  };
  await storage.put('questions', q1);
}

describe('Revisão Expressa (5 min) e Reta Final (NIC-63)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('mostra selo Reta Final automaticamente (<= 15 dias) em T-18', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await seedExam(storage, '2027-01-11', true); // 10 dias

    renderWithRoutes(
      '/hoje',
      {
        today: () => <TodayPage storage={storage} clock={clock} idGenerator={idGenerator} />,
      },
      queryClient,
    );
    const todayBadge = await screen.findByTestId('final-sprint-badge');
    expect(todayBadge.textContent).toContain('Reta Final · 10 dias');
  });

  it('mostra selo Reta Final automaticamente (<= 15 dias) em T-20', async () => {
    const { storage, clock, queryClient } = makeHarness();
    await seedExam(storage, '2027-01-11', true); // 10 dias

    renderWithRoutes(
      '/estudar',
      { hub: () => <StudyHubOverviewPage storage={storage} clock={clock} /> },
      queryClient,
    );
    const hubBadge = await screen.findByTestId('final-sprint-badge');
    expect(hubBadge.textContent).toContain('Reta Final · 10 dias');
  });

  it('permite ativar/desligar Reta Final manualmente (> 15 dias) e trata valor corrompido ou prova passada sem NaN', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await seedExam(storage, '2027-02-10', true); // 40 dias

    await storage.put('app_settings', {
      id: 'corrupt-fs',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      key: buildFinalSprintSettingKey('exam-1'),
      value: '{INVALID_VALUE',
    });

    renderWithRoutes(
      '/estudar/questoes',
      {
        filter: () => (
          <QuestionsFilterPage storage={storage} clock={clock} idGenerator={idGenerator} />
        ),
      },
      queryClient,
    );

    // Fallback seguro: desligada inicialmente
    const toggle = await screen.findByRole('switch', { name: /Reta Final/i });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByTestId('final-sprint-badge')).toBeNull();

    // Ativar manualmente
    fireEvent.click(toggle);
    await screen.findByText('Reta Final ativada manualmente');
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    // Desligar manualmente
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });
  });

  it('mantém estado vazio G-04 em T-23 ao selecionar Revisão Expressa sem questões reais', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await seedExam(storage, '2026-12-20', false); // passada + sem questões

    renderWithRoutes(
      '/estudar/questoes',
      {
        filter: () => (
          <QuestionsFilterPage storage={storage} clock={clock} idGenerator={idGenerator} />
        ),
      },
      queryClient,
    );

    const expressBtn = await screen.findByRole('button', { name: /Revisão Expressa \(5 min\)/i });
    fireEvent.click(expressBtn);
    await screen.findByTestId('questions-filter-empty');
    expect(screen.queryByTestId('final-sprint-badge')).toBeNull();
    expect(document.body.textContent ?? '').not.toContain('NaN');
    expect(screen.getByRole('link', { name: /Importar PDF de prova/i }).getAttribute('href')).toBe(
      '/edital/provas/importar-pdf',
    );
  });

  it('exibe exatamente 1 cronômetro regressivo na ZenBar, pausa/retoma, encerra no 00:00 com ExpressReviewBanner e grava mode express_5min', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const startMs = Date.parse(NOW_ISO);
    vi.setSystemTime(startMs);

    const { storage, objectStorage, idGenerator, queryClient } = makeHarness();
    const liveClock: ClockPort = {
      nowMs: () => Date.now(),
      nowIso: () => new Date(Date.now()).toISOString(),
    };
    await seedExam(storage, '2027-01-11', true);

    const session: ActiveQuestionSessionState = {
      sessionId: 'sess-express-ui',
      accountId: 'local',
      examProfileId: 'exam-1',
      mode: 'express_5min',
      questionIds: ['q-1'],
      currentIndex: 0,
      answersByQuestionId: {},
      startedAt: NOW_ISO,
      updatedAt: NOW_ISO,
      countdown: createCountdown(EXPRESS_REVIEW_DURATION_MS, startMs),
      finalSprintActive: true,
    };
    await storage.put('app_settings', {
      id: 'set-express-session',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      key: buildActiveQuestionSessionKey('exam-1'),
      value: JSON.stringify(session),
    });

    renderWithRoutes(
      '/estudar/questoes/sessao',
      {
        session: () => (
          <>
            <ZenBar pathname="/estudar/questoes/sessao" />
            <QuestionsZenSessionPage
              storage={storage}
              objectStorage={objectStorage}
              clock={liveClock}
              idGenerator={idGenerator}
            />
          </>
        ),
      },
      queryClient,
    );

    await waitFor(() => {
      expect(screen.getByText(/Qual princípio exige transparência/i)).toBeTruthy();
    });

    // Exatamente 1 cronômetro regressivo com aria-live="off"
    const timers = screen.getAllByTestId('zen-timer');
    expect(timers).toHaveLength(1);
    expect(timers[0]?.getAttribute('data-timer-mode')).toBe('countdown');
    expect(timers[0]?.getAttribute('aria-live')).toBe('off');
    expect(timers[0]?.textContent).toBe('05:00');

    // Responder questão 1 antes de pausar -> confirma tentativa
    fireEvent.click(screen.getByRole('button', { name: /^Alternativa A:/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar resposta' }));
    await screen.findByText(/Resposta correta/i);

    // Pausar e avançar relógio: não deve descontar
    fireEvent.click(screen.getByRole('button', { name: /Pausar cronômetro/i }));
    act(() => {
      vi.setSystemTime(startMs + 60_000);
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId('zen-timer').textContent).toBe('05:00');

    // Retomar e avançar até 1 minuto restante -> anúncio polite
    fireEvent.click(screen.getByRole('button', { name: /Retomar cronômetro/i }));
    act(() => {
      vi.setSystemTime(startMs + 60_000 + 240_000);
      vi.advanceTimersByTime(1000);
    });
    await waitFor(() => {
      expect(screen.getByTestId('zen-timer').textContent).toBe('01:00');
    });
    expect(screen.getByTestId('zen-timer-announcement').textContent).toBe('1 minuto restante');

    // Avançar até 00:00 -> encerra automaticamente e exibe ExpressReviewBanner
    act(() => {
      vi.setSystemTime(startMs + 60_000 + 300_000);
      vi.advanceTimersByTime(1000);
    });

    const banner = await screen.findByTestId('express-review-banner');
    expect(banner.textContent).toContain('Tempo encerrado');
    expect(screen.getByTestId('zen-timer-announcement').textContent).toBe('Tempo encerrado');
    expect(banner.textContent).toContain('1');
    expect(banner.textContent).toContain('100%');
    expect(screen.getByRole('link', { name: 'Voltar para Estudar' }).getAttribute('href')).toBe(
      '/estudar',
    );
    expect(screen.getByRole('link', { name: 'Voltar para Hoje' }).getAttribute('href')).toBe(
      '/hoje',
    );

    const logs = await storage.list<BackupSessionLogRecord>('session_logs', { accountId: 'local' });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.mode).toBe('express_5min');
  });

  it('recupera sem tela branca quando countdown em app_settings está corrompido', async () => {
    const { storage, objectStorage, clock, idGenerator, queryClient } = makeHarness();
    await seedExam(storage, '2027-01-11', true);

    await storage.put('app_settings', {
      id: 'set-corrupt-session',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      key: buildActiveQuestionSessionKey('exam-1'),
      value: JSON.stringify({
        sessionId: 'bad-sess',
        accountId: 'local',
        examProfileId: 'exam-1',
        mode: 'express_5min',
        questionIds: ['q-1'],
        currentIndex: 0,
        answersByQuestionId: {},
        startedAt: NOW_ISO,
        updatedAt: NOW_ISO,
        countdown: { durationMs: -1, remainingMs: 'oops', targetEndAtMs: null, status: 'weird' },
      }),
    });

    renderWithRoutes(
      '/estudar/questoes/sessao',
      {
        session: () => (
          <QuestionsZenSessionPage
            storage={storage}
            objectStorage={objectStorage}
            clock={clock}
            idGenerator={idGenerator}
          />
        ),
      },
      queryClient,
    );

    await screen.findByRole('heading', { name: 'Nenhuma sessão ativa' });
    expect(screen.getByRole('link', { name: 'Escolher questões' }).getAttribute('href')).toBe(
      '/estudar/questoes',
    );
  });

  it('exibe ExpressReviewBanner limpo em reload após o tempo expirar', async () => {
    const expiredHarness = makeHarness();
    await seedExam(expiredHarness.storage, '2027-01-11', true);
    const pastStart = Date.parse(NOW_ISO) - 400_000;
    const expiredSession: ActiveQuestionSessionState = {
      sessionId: 'sess-expired',
      accountId: 'local',
      examProfileId: 'exam-1',
      mode: 'express_5min',
      questionIds: ['q-1'],
      currentIndex: 0,
      answersByQuestionId: {},
      startedAt: new Date(pastStart).toISOString(),
      updatedAt: new Date(pastStart).toISOString(),
      countdown: createCountdown(EXPRESS_REVIEW_DURATION_MS, pastStart),
    };
    await expiredHarness.storage.put('app_settings', {
      id: 'set-expired',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      key: buildActiveQuestionSessionKey('exam-1'),
      value: JSON.stringify(expiredSession),
    });

    renderWithRoutes(
      '/estudar/questoes/sessao',
      {
        session: () => (
          <>
            <ZenBar pathname="/estudar/questoes/sessao" />
            <QuestionsZenSessionPage
              storage={expiredHarness.storage}
              objectStorage={expiredHarness.objectStorage}
              clock={expiredHarness.clock}
              idGenerator={expiredHarness.idGenerator}
            />
          </>
        ),
      },
      expiredHarness.queryClient,
    );

    const banner = await screen.findByTestId('express-review-banner');
    expect(banner.textContent).toContain('Tempo encerrado');
    expect(banner.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('pede confirmação ao clicar em Sair durante Revisão Expressa e encerra voltando para T-23', async () => {
    const startMs = Date.parse(NOW_ISO);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(startMs);
    const exitHarness = makeHarness();
    const liveClock: ClockPort = {
      nowMs: () => Date.now(),
      nowIso: () => new Date(Date.now()).toISOString(),
    };
    await seedExam(exitHarness.storage, '2027-01-11', true);
    const activeSession: ActiveQuestionSessionState = {
      sessionId: 'sess-exit',
      accountId: 'local',
      examProfileId: 'exam-1',
      mode: 'express_5min',
      questionIds: ['q-1'],
      currentIndex: 0,
      answersByQuestionId: {},
      startedAt: NOW_ISO,
      updatedAt: NOW_ISO,
      countdown: createCountdown(EXPRESS_REVIEW_DURATION_MS, startMs),
    };
    await exitHarness.storage.put('app_settings', {
      id: 'set-exit',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      key: buildActiveQuestionSessionKey('exam-1'),
      value: JSON.stringify(activeSession),
    });

    const view = renderWithRoutes(
      '/estudar/questoes/sessao',
      {
        session: () => (
          <>
            <ZenBar pathname="/estudar/questoes/sessao" />
            <QuestionsZenSessionPage
              storage={exitHarness.storage}
              objectStorage={exitHarness.objectStorage}
              clock={liveClock}
              idGenerator={exitHarness.idGenerator}
            />
          </>
        ),
      },
      exitHarness.queryClient,
    );

    const exitBtn = await view.findByRole('button', { name: 'Sair' });
    fireEvent.click(exitBtn);
    const dialog = await screen.findByRole('dialog', { name: 'Sair da Revisão Expressa?' });
    expect(dialog.textContent).toContain('Suas tentativas já respondidas ficam salvas');
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar e sair' }));
    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe('/estudar/questoes');
    });
  });
});

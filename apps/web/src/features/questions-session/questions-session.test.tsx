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
import type {
  ActiveQuestionSessionState,
  ExamPackage,
  Question,
  QuestionAttempt,
  QuestionReport,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { buildActiveQuestionSessionKey } from '@guara/core';
import { QuestionsFilterPage } from './QuestionsFilterPage';
import { QuestionsZenSessionPage } from './QuestionsZenSessionPage';
import { StudyHubOverviewPage } from './StudyHubOverviewPage';

const NOW_ISO = '2027-01-01T12:00:00.000Z';

function makeHarness() {
  let seq = 0;
  const storage = new InMemoryStorageAdapter();
  const objectStorage = new InMemoryBlobAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(NOW_ISO),
    nowIso: () => NOW_ISO,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `qs-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, objectStorage, clock, idGenerator, queryClient };
}

function renderWithRoutes(
  initialPath: string,
  routes: {
    readonly hub?: () => React.ReactElement;
    readonly filter?: () => React.ReactElement;
    readonly session?: () => React.ReactElement;
  },
  queryClient: QueryClient,
) {
  const rootRoute = createRootRoute();
  const defs = [
    { path: '/estudar', renderFn: routes.hub },
    { path: '/estudar/questoes', renderFn: routes.filter },
    { path: '/estudar/questoes/sessao', renderFn: routes.session },
    { path: '/estudar/aprender', renderFn: undefined },
    { path: '/estudar/simulado', renderFn: undefined },
    { path: '/estudar/sala-de-aula', renderFn: undefined },
    { path: '/edital/provas/importar-pdf', renderFn: undefined },
    { path: '/edital/topico/$id', renderFn: undefined },
    { path: '/inicio-guiado/concurso', renderFn: undefined },
    { path: '/config/ia', renderFn: undefined },
    { path: '/hoje', renderFn: undefined },
  ].map(({ path, renderFn }) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: renderFn ?? (() => <div>Stub {path}</div>),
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

async function seedRealExamData(storage: InMemoryStorageAdapter) {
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
  await storage.put('subjects', {
    id: 'subj-adm',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    canonicalKey: 'direito-administrativo',
    name: 'Direito Administrativo',
    weight: 'high',
  });
  await storage.put('topics', {
    id: 'top-atos',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    canonicalKey: 'direito-administrativo:atos',
    name: 'Atos Administrativos',
    weight: 'high',
  });
  await storage.put('exam_topic_links', {
    id: 'link-1',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    examProfileId: 'exam-1',
    subjectId: 'subj-adm',
    topicId: 'top-atos',
    canonicalKey: 'exam-1:direito-administrativo:atos',
    weight: 'high',
    decoupled: false,
    notes: 'Revisar atributos: presunção, autoexecutoriedade e imperatividade.',
    milestones: {
      theory: true,
      questions: false,
      review1: false,
      review2: false,
      review3: false,
    },
  });

  const pkgOn: ExamPackage = {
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
    role: 'Analista Judiciário',
    level: 'superior',
    format: 'multiple_choice_4',
    source: 'pdf_import',
    enabled: true,
    isRemovable: true,
    questionCount: 2,
  };
  await storage.put('exam_packages', pkgOn);

  const q1: Question = {
    id: 'q-1',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-1',
    questionNumber: 1,
    statement: 'Sobre os atributos do ato administrativo, assinale a correta.',
    alternatives: [
      { letter: 'A', text: 'Imperatividade está presente em todos os atos.' },
      { letter: 'B', text: 'Presunção de legitimidade é absoluta.' },
      { letter: 'C', text: 'Autoexecutoriedade depende sempre de lei ou urgência.' },
      { letter: 'D', text: 'Tipicidade permite atos inominados pela Administração.' },
    ],
    officialAnswer: 'C',
    answerStatus: 'valid',
    board: 'FGV',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista Judiciário',
    subjectId: 'subj-adm',
    topicId: 'top-atos',
    assetIds: [],
    contentHash: 'a'.repeat(64),
    origin: 'real_exam',
  };
  const q2: Question = {
    id: 'q-2',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-1',
    questionNumber: 2,
    statement: 'Item anulado pela banca examinadora após recursos.',
    alternatives: [
      { letter: 'C_TF', text: 'Certo' },
      { letter: 'E_TF', text: 'Errado' },
    ],
    answerStatus: 'annulled',
    board: 'FGV',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista Judiciário',
    subjectId: 'subj-adm',
    topicId: 'top-atos',
    assetIds: [],
    contentHash: 'b'.repeat(64),
    origin: 'real_exam',
  };
  await storage.put('questions', q1);
  await storage.put('questions', q2);
}

describe('StudyHubOverviewPage (T-20), QuestionsFilterPage (T-23) e QuestionsZenSessionPage (T-24)', () => {
  it('renderiza StudyHubOverviewPage com os 4 destinos de estudo', async () => {
    const { storage, queryClient } = makeHarness();
    await seedRealExamData(storage);

    renderWithRoutes(
      '/estudar',
      { hub: () => <StudyHubOverviewPage storage={storage} /> },
      queryClient,
    );

    const cta = await screen.findByRole('link', { name: 'Resolver questões' });
    expect(cta.getAttribute('href')).toBe('/estudar/questoes');
    expect(screen.getByRole('link', { name: /Aprender/i }).getAttribute('href')).toBe(
      '/estudar/aprender',
    );
    expect(screen.getByRole('link', { name: /Simulado/i }).getAttribute('href')).toBe(
      '/estudar/simulado',
    );
    expect(screen.getByRole('link', { name: /Sala de Aula/i }).getAttribute('href')).toBe(
      '/estudar/sala-de-aula',
    );
  });

  it('mostra estado vazio G-04 em T-23 quando não há questões reais correspondentes', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('exam_profiles', {
      id: 'exam-empty',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      name: 'Sem Provas',
      category: 'Geral',
      questionFormat: 'a-e',
      targetExam: 'Analista',
      level: 'superior',
      aiGuidelines: '',
      radarArea: 'Geral',
      radarKeywords: [],
      status: 'active',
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

    await screen.findByTestId('questions-filter-empty');
    expect(screen.getByRole('link', { name: /Importar PDF de prova/i }).getAttribute('href')).toBe(
      '/edital/provas/importar-pdf',
    );
  });

  it('resolve questão via teclado, risca alternativa, bloqueia atalhos em Reportar questão (4 motivos + role="alert" único) e trata anulada sem NaN%', async () => {
    const { storage, objectStorage, clock, idGenerator, queryClient } = makeHarness();
    await seedRealExamData(storage);

    const activeSession: ActiveQuestionSessionState = {
      sessionId: 'sess-ui-1',
      accountId: 'local',
      examProfileId: 'exam-1',
      mode: 'weighted',
      questionIds: ['q-1', 'q-2'],
      currentIndex: 0,
      answersByQuestionId: {},
      startedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    };
    await storage.put('app_settings', {
      id: 'set-session',
      accountId: 'local',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
      deletedAt: null,
      revision: 1,
      key: buildActiveQuestionSessionKey('exam-1'),
      value: JSON.stringify(activeSession),
    });

    const explainMock = vi.fn().mockResolvedValue({
      ok: false as const,
      code: 'NO_AVAILABLE_PROVIDER' as const,
      message: 'Nenhum provedor ativo.',
      attempts: [],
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
            aiRouter={{ execute: explainMock }}
          />
        ),
      },
      queryClient,
    );

    await screen.findByText(/Sobre os atributos do ato administrativo/i);

    // Riscar alternativa B
    fireEvent.click(screen.getByRole('button', { name: /Riscar alternativa B/i }));
    expect(screen.getByRole('button', { name: /Riscar alternativa B/i }).getAttribute('aria-pressed')).toBe('true');

    // Abrir Reportar questão: validar 4 motivos e role="alert" único
    fireEvent.click(screen.getByRole('button', { name: 'Reportar questão' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reportar questão' });
    const radios = within(dialog).getAllByRole('radio');
    expect(radios).toHaveLength(4);

    // Atalhos de teclado NÃO disparam dentro do textarea do diálogo
    const textarea = within(dialog).getByLabelText(/Observações adicionais/i);
    textarea.focus();
    fireEvent.keyDown(textarea, { key: 'a' });
    fireEvent.keyDown(textarea, { key: 'c' });
    fireEvent.keyDown(textarea, { key: 'e' });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(
      screen.getByRole('button', { name: /^Alternativa A:/i, hidden: true }).getAttribute('aria-pressed'),
    ).toBe('false');

    // Envio sem motivo mostra role="alert" único e não grava
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar reporte' }));
    const alerts = within(dialog).getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(await storage.list<QuestionReport>('question_reports', { accountId: 'local' })).toHaveLength(0);

    // Selecionar motivo válido e enviar
    fireEvent.click(within(dialog).getByLabelText('Gabarito errado'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar reporte' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Reportar questão' })).toBeNull();
    });
    expect(await storage.list<QuestionReport>('question_reports', { accountId: 'local' })).toHaveLength(1);

    // Explicar melhor com falha -> mantém questão intacta e link para /config/ia
    fireEvent.click(screen.getByRole('button', { name: 'Explicar melhor' }));
    const explainLink = await screen.findByRole('link', { name: /Configurar IA/i });
    expect(explainLink.getAttribute('href')).toBe('/config/ia');
    expect(screen.getByText(/Sobre os atributos do ato administrativo/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Riscar alternativa B/i }).getAttribute('aria-pressed')).toBe('true');

    // Abrir painel de Material (desktop split) e salvar anotação do tópico
    fireEvent.click(screen.getByRole('button', { name: 'Material' }));
    const notesInput = await screen.findByLabelText('Anotações do tópico');
    fireEvent.change(notesInput, { target: { value: 'Atributos: PATI.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar anotações' }));
    await screen.findByText('Anotações salvas localmente.');
    // Atalho 'a' dentro das anotações não seleciona alternativa A
    notesInput.focus();
    fireEvent.keyDown(notesInput, { key: 'a' });
    expect(
      screen.getByRole('button', { name: /^Alternativa A:/i }).getAttribute('aria-pressed'),
    ).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar painel de material' }));

    // Responder via teclado: 'c' seleciona C, 'Enter' confirma, 'Enter' avança para q-2 (anulada)
    fireEvent.keyDown(window, { key: 'c' });
    expect(
      screen.getByRole('button', { name: /^Alternativa C:/i }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.keyDown(window, { key: 'Enter' });
    await screen.findByText(/Resposta correta/i);
    fireEvent.keyDown(window, { key: 'Enter' });

    await screen.findByTestId('question-annulled-notice');
    fireEvent.click(screen.getByRole('button', { name: 'Finalizar sessão' }));
    const summary = await screen.findByTestId('question-session-summary');
    expect(summary.textContent).toContain('100%');
    expect(summary.textContent).not.toMatch(/NaN|Infinity/);

    const attempts = await storage.list<QuestionAttempt>('question_attempts', { accountId: 'local' });
    expect(attempts).toHaveLength(2);
    expect(attempts.find((a) => a.questionId === 'q-1')?.isCorrect).toBe(true);
    expect(attempts.find((a) => a.questionId === 'q-2')?.isCorrect).toBeNull();
  });
});

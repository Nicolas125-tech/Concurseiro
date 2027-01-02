import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryBlobAdapter, InMemoryStorageAdapter } from '@guara/adapters-storage';
import type { ExamPackage, Question } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { useUiStore } from '../../stores/ui.store';
import { QuestionsFilterPage } from '../questions-session/QuestionsFilterPage';
import { ExamBankPage } from './ExamBankPage';
import { QuestionSearchBar } from './QuestionSearchBar';

const NOW_ISO = '2027-01-02T12:00:00.000Z';
const FORBIDDEN_COPY_REGEX =
  /\b(Onda(\s+[123])?|protótipo|placeholder|mock|demonstração|amostra|simular|REQ-|AC-|NIC-|BYOK|sandbox)\b/i;

function makeDeps() {
  let seq = 0;
  const clock: ClockPort = {
    nowMs: () => Date.parse(NOW_ISO),
    nowIso: () => NOW_ISO,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `qs-search-${seq}`;
    },
  };
  const storage = new InMemoryStorageAdapter({ clock });
  const objectStorage = new InMemoryBlobAdapter({ clock });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return { storage, objectStorage, clock, idGenerator, queryClient };
}

function renderInRouter(initialPath: string, component: () => React.ReactElement, queryClient: QueryClient) {
  const rootRoute = createRootRoute();
  const routes = [
    '/edital/provas',
    '/edital/provas/importar-pdf',
    '/estudar',
    '/estudar/questoes',
    '/estudar/questoes/sessao',
    '/inicio-guiado/concurso',
  ].map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component:
        path === initialPath.split('?')[0]
          ? component
          : () => <div>Destino {path}</div>,
    }),
  );

  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

async function seedSearchFixtures(storage: InMemoryStorageAdapter) {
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
    targetExam: 'Analista Judiciário',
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
    id: 'top-lic',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    canonicalKey: 'direito-administrativo:licitacoes',
    name: 'Licitações',
    weight: 'high',
  });

  const pkg1: ExamPackage = {
    id: 'pkg-cebraspe',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    title: 'TRF-3 Analista 2025',
    board: 'CEBRASPE',
    year: 2025,
    agency: 'TRF-3',
    role: 'Analista Judiciário',
    level: 'superior',
    format: 'cebraspe_tf',
    source: 'pdf_import',
    enabled: true,
    isRemovable: true,
    questionCount: 2,
  };
  const pkg2: ExamPackage = {
    id: 'pkg-fgv',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    deletedAt: null,
    revision: 1,
    title: 'PF Agente 2022',
    board: 'FGV',
    year: 2022,
    agency: 'PF',
    role: 'Agente',
    level: 'superior',
    format: 'multiple_choice_4',
    source: 'pdf_import',
    enabled: false,
    isRemovable: true,
    questionCount: 1,
  };
  await storage.putMany('exam_packages', [pkg1, pkg2]);

  const qReal1: Question = {
    id: 'q-real-1',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: '2027-01-02T12:00:02.000Z',
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-cebraspe',
    questionNumber: 1,
    statement: 'Sobre licitação e termo exclusivo garantido em prova real, julgue o item.',
    alternatives: [
      { letter: 'C_TF', text: 'Certo' },
      { letter: 'E_TF', text: 'Errado' },
    ],
    officialAnswer: 'C_TF',
    answerStatus: 'valid',
    board: 'CEBRASPE',
    boardKey: 'cebraspe',
    year: 2025,
    agency: 'TRF-3',
    agencyKey: 'trf-3',
    role: 'Analista Judiciário',
    roleKey: 'analista-judiciario',
    subjectId: 'subj-adm',
    topicId: 'top-lic',
    assetIds: [],
    contentHash: '1'.repeat(64),
    origin: 'real_exam',
  };
  const qReal2: Question = {
    id: 'q-real-2',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: '2027-01-02T12:00:01.000Z',
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-cebraspe',
    questionNumber: 2,
    statement: 'Questão alterada após recurso sobre contratos administrativos.',
    alternatives: [
      { letter: 'C_TF', text: 'Certo' },
      { letter: 'E_TF', text: 'Errado' },
    ],
    officialAnswer: 'E_TF',
    answerStatus: 'changed',
    board: 'CEBRASPE',
    boardKey: 'cebraspe',
    year: 2025,
    agency: 'TRF-3',
    agencyKey: 'trf-3',
    role: 'Analista Judiciário',
    roleKey: 'analista-judiciario',
    subjectId: 'subj-adm',
    topicId: 'top-lic',
    assetIds: [],
    contentHash: '2'.repeat(64),
    origin: 'real_exam',
  };
  const qRealDisabledPkg: Question = {
    id: 'q-real-3',
    accountId: 'local',
    createdAt: NOW_ISO,
    updatedAt: '2027-01-02T12:00:00.000Z',
    deletedAt: null,
    revision: 1,
    examPackageId: 'pkg-fgv',
    questionNumber: 1,
    statement: 'Questão anulada em pacote inativo sobre improbidade.',
    alternatives: [
      { letter: 'A', text: 'Alfa' },
      { letter: 'B', text: 'Beta' },
    ],
    answerStatus: 'annulled',
    board: 'FGV',
    boardKey: 'fgv',
    year: 2022,
    agency: 'PF',
    agencyKey: 'pf',
    role: 'Agente',
    roleKey: 'agente',
    assetIds: [],
    contentHash: '3'.repeat(64),
    origin: 'real_exam',
  };
  const dirtyFixation = {
    ...qReal1,
    id: 'q-fixation-dirty',
    contentHash: '9'.repeat(64),
    statement: 'Exercício sintético contendo termo exclusivo garantido que não pode aparecer.',
    origin: 'learning_fixation',
  } as unknown as Question;

  await storage.putMany('questions', [qReal1, qReal2, qRealDisabledPkg, dirtyFixation]);
}

describe('QuestionSearchBar, T-23 e T-39', () => {
  beforeEach(() => {
    useUiStore.getState().resetForAccount('local');
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('valida intervalo inválido em QuestionSearchBar exibindo exatamente 1 role="alert"', async () => {
    let lastValidState: { yearFrom?: number; yearTo?: number } | null = null;

    render(
      <QuestionSearchBar
        query=""
        boardKeys={[]}
        agencyKeys={[]}
        roleKeys={[]}
        answerStatuses={[]}
        yearFromRaw="2024"
        yearToRaw="2025"
        facets={{
          boards: [{ key: 'cebraspe', label: 'CEBRASPE', count: 2 }],
          agencies: [{ key: 'trf-3', label: 'TRF-3', count: 2 }],
          roles: [{ key: 'analista-judiciario', label: 'Analista Judiciário', count: 2 }],
          years: [{ year: 2025, count: 2 }],
          statuses: [{ valid: 1, annulled: 0, changed: 1 }],
        }}
        total={2}
        hasActiveFilters
        onQueryChange={() => {}}
        onBoardChange={() => {}}
        onAgencyChange={() => {}}
        onRoleChange={() => {}}
        onAnswerStatusChange={() => {}}
        onYearRangeChange={(from, to) => {
          lastValidState = {
            ...(from !== undefined ? { yearFrom: from } : {}),
            ...(to !== undefined ? { yearTo: to } : {}),
          };
        }}
        onClearFilters={() => {}}
      />,
    );

    expect(screen.getByText('2 questões reais encontradas')).toBeInTheDocument();
    const fromInput = screen.getByLabelText('Ano inicial');
    fireEvent.change(fromInput, { target: { value: '2026' } });

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(lastValidState).toBeNull();
  });

  it('integra busca avançada, isolamento de questões reais, estado vazio G-04 e URL corrompida em T-39', async () => {
    const user = userEvent.setup();
    const { storage, objectStorage, clock, idGenerator, queryClient } = makeDeps();
    await seedSearchFixtures(storage);

    window.history.replaceState(null, '', '/edital/provas?year=xyz&status=invalido&cursor=$$$');

    const { container } = renderInRouter(
      '/edital/provas',
      () => (
        <ExamBankPage
          storage={storage}
          objectStorage={objectStorage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
      queryClient,
    );

    expect(await screen.findByText('TRF-3 Analista 2025')).toBeInTheDocument();
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    const searchInput = screen.getByLabelText(/Buscar questões reais/i);
    await user.type(searchInput, 'termo exclusivo garantido');

    await waitFor(() => {
      const resultsList = screen.getByTestId('exam-bank-search-results');
      expect(within(resultsList).getByText(/1 questão real encontrada/i)).toBeInTheDocument();
      expect(within(resultsList).getByText(/Sobre licitação e termo exclusivo garantido/i)).toBeInTheDocument();
      expect(within(resultsList).queryByText(/Exercício sintético contendo termo exclusivo/i)).not.toBeInTheDocument();
    });

    // Ano inválido exibe role="alert" único mantendo lista anterior
    const yearFromInput = screen.getByLabelText('Ano inicial');
    fireEvent.change(yearFromInput, { target: { value: '1800' } });
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(within(screen.getByTestId('exam-bank-search-results')).getByText(/Sobre licitação e termo exclusivo/i)).toBeInTheDocument();

    // Limpar filtros e buscar termo inexistente -> estado vazio calmo + Limpar filtros
    fireEvent.change(yearFromInput, { target: { value: '' } });
    await user.clear(searchInput);
    await user.type(searchInput, 'zzzinexistentexxx');

    const empty = await screen.findByTestId('exam-bank-search-empty');
    expect(within(empty).getByRole('button', { name: 'Limpar filtros' })).toBeInTheDocument();
    await user.click(within(empty).getByRole('button', { name: 'Limpar filtros' }));

    await waitFor(() => {
      expect(screen.getByText('TRF-3 Analista 2025')).toBeInTheDocument();
      expect(screen.getByText('PF Agente 2022')).toBeInTheDocument();
    });
  });

  it('integra busca avançada, isolamento de questões reais, alerta de ano inválido e URL corrompida em T-23', async () => {
    const user = userEvent.setup();
    const { storage, clock, idGenerator, queryClient } = makeDeps();
    await seedSearchFixtures(storage);

    window.history.replaceState(
      null,
      '',
      '/estudar/questoes?yearFrom=abc&status=invalido&cursor=$$$',
    );

    const { container } = renderInRouter(
      '/estudar/questoes',
      () => (
        <QuestionsFilterPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
      queryClient,
    );

    expect(await screen.findByText(/2 questões reais encontradas/i)).toBeInTheDocument();
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    const searchInput = screen.getByLabelText(/Buscar questões reais/i);
    await user.type(searchInput, 'termo exclusivo garantido');

    await waitFor(() => {
      expect(screen.getByText(/1 questão real encontrada/i)).toBeInTheDocument();
    });
    expect(container.textContent).not.toContain('Exercício sintético contendo termo exclusivo');

    const yearFromInput = screen.getByLabelText('Ano inicial');
    const yearToInput = screen.getByLabelText('Ano final');
    fireEvent.change(yearToInput, { target: { value: '2025' } });
    fireEvent.change(yearFromInput, { target: { value: '2026' } });

    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(screen.getByText(/1 questão real encontrada/i)).toBeInTheDocument();

    // Limpar filtros restaura total elegível (2 de pacotes ativos; exclui pkg-fgv inativo e learning_fixation)
    await user.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    await waitFor(() => {
      expect(screen.getByText(/2 questões reais encontradas/i)).toBeInTheDocument();
    });
  });
});

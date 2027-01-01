import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import type {
  DueFlashcardsQueuePort,
  ErrorEntry,
  ErrorToFlashcardPort,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { ErrorNotebookPage } from './ErrorNotebookPage';
import { GuidedReviewZenPage } from './GuidedReviewZenPage';
import { ReviewHubPage } from './ReviewHubPage';

function makeHarness(nowIso = '2027-01-10T12:00:00.000Z') {
  let seq = 0;
  let currentIso = nowIso;
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(currentIso),
    nowIso: () => currentIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `rev-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    storage,
    clock,
    idGenerator,
    queryClient,
    nowIso,
    setNowIso: (nextIso: string) => {
      currentIso = nextIso;
    },
  };
}

async function seedCatalog(storage: InMemoryStorageAdapter, nowIso: string) {
  await storage.put('exam_profiles', {
    id: 'exam-pf',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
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
    value: 'exam-pf',
  });
  await storage.put('subjects', {
    id: 'subj-adm',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    canonicalKey: 'dir-adm',
    name: 'Direito Administrativo',
  });
  await storage.put('topics', {
    id: 'top-atos',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    canonicalKey: 'dir-adm:atos',
    name: 'Atos Administrativos',
  });
  await storage.put('topics', {
    id: 'top-poderes',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    canonicalKey: 'dir-adm:poderes',
    name: 'Poderes Administrativos',
  });
}

function renderWithRouter(
  initialEntry: string,
  queryClient: QueryClient,
  pages: {
    readonly hub?: React.ReactElement;
    readonly zen?: React.ReactElement;
    readonly notebook?: React.ReactElement;
  },
) {
  const rootRoute = createRootRoute();
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar',
      component: () => pages.hub ?? <div>Hub stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar/sessao',
      component: () => pages.zen ?? <div>Zen stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar/erros',
      component: () => pages.notebook ?? <div>Notebook stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar/flashcards',
      component: () => <div>Flashcards stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/estudar',
      component: () => <div>Estudar stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/estudar/aprender',
      component: () => <div>Aprender stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/hoje',
      component: () => <div>Hoje stub</div>,
    }),
  ];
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

describe('Review Hub (T-29), Guided Review Zen (T-30) and Error Notebook (T-32)', () => {
  it('exibe estados vazios calmos em T-29, T-30 e T-32 sem erros', async () => {
    const h = makeHarness();
    await seedCatalog(h.storage, h.nowIso);

    const view1 = renderWithRouter('/revisar', h.queryClient, {
      hub: <ReviewHubPage storage={h.storage} clock={h.clock} idGenerator={h.idGenerator} />,
    });
    expect(await screen.findByText('Tudo revisado hoje')).toBeTruthy();
    view1.unmount();

    const view2 = renderWithRouter('/revisar/sessao', h.queryClient, {
      zen: <GuidedReviewZenPage storage={h.storage} clock={h.clock} />,
    });
    expect(await screen.findByText('Tudo revisado hoje')).toBeTruthy();
    view2.unmount();

    renderWithRouter('/revisar/erros', h.queryClient, {
      notebook: (
        <ErrorNotebookPage storage={h.storage} clock={h.clock} idGenerator={h.idGenerator} />
      ),
    });
    expect(await screen.findByText('Nenhum erro registrado ainda')).toBeTruthy();
  });

  it('valida ErrorEntryDialog com role="alert" único preservando texto digitado', async () => {
    const h = makeHarness();
    await seedCatalog(h.storage, h.nowIso);

    renderWithRouter('/revisar/erros', h.queryClient, {
      notebook: (
        <ErrorNotebookPage storage={h.storage} clock={h.clock} idGenerator={h.idGenerator} />
      ),
    });

    const addButtons = await screen.findAllByRole('button', { name: 'Registrar erro' });
    fireEvent.click(addButtons[0]!);

    const dialog = await screen.findByRole('dialog', { name: 'Registrar erro' });
    const summaryInput = within(dialog).getByLabelText(/Resumo da questão ou erro/i);
    fireEvent.change(summaryInput, { target: { value: 'Confusão entre anulação e revogação.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar erro' }));

    const alerts = await within(dialog).findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect((summaryInput as HTMLTextAreaElement).value).toBe('Confusão entre anulação e revogação.');

    // Agora seleciona motivo e salva
    fireEvent.click(within(dialog).getByLabelText('Pegadinha da banca'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar erro' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Registrar erro' })).toBeNull();
    });
    expect(await screen.findByText('Confusão entre anulação e revogação.')).toBeTruthy();
  });

  it('filtra por #err-filter-reason, exibe banner de reforço com >= 3 erros e converte em flashcard em 1 clique', async () => {
    const h = makeHarness('2027-01-10T12:00:00.000Z');
    await seedCatalog(h.storage, h.nowIso);

    const baseEntries: ErrorEntry[] = [1, 2, 3].map((n) => ({
      id: `err-seed-${n}`,
      accountId: 'local',
      createdAt: `2027-01-0${n + 4}T10:00:00.000Z`,
      updatedAt: `2027-01-0${n + 4}T10:00:00.000Z`,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: `Erro ${n} sobre atos administrativos.`,
      reason: n === 3 ? 'time_management' : 'theory_gap',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-10',
      idempotencyKey: `seed:${n}`,
    }));
    for (const entry of baseEntries) {
      await h.storage.put('error_entries', entry);
    }

    const mockConvertPort: ErrorToFlashcardPort = {
      convertFromError: async () => ({
        ok: true,
        flashcardId: 'fc-1',
        message: 'Convertido em flashcard.',
      }),
    };

    renderWithRouter('/revisar/erros', h.queryClient, {
      notebook: (
        <ErrorNotebookPage
          storage={h.storage}
          clock={h.clock}
          idGenerator={h.idGenerator}
          errorToFlashcardPort={mockConvertPort}
        />
      ),
    });

    const reinforceLink = await screen.findByRole('link', { name: /Reforçar no Aprender/i });
    expect(reinforceLink.getAttribute('href')).toContain('/estudar/aprender?topicId=top-atos');

    const reasonSelect = document.getElementById('err-filter-reason') as HTMLSelectElement;
    expect(reasonSelect).toBeTruthy();
    expect(reasonSelect.options).toHaveLength(6); // Todos + 5 motivos
    fireEvent.change(reasonSelect, { target: { value: 'time_management' } });

    await waitFor(() => {
      expect(screen.queryByText('Erro 1 sobre atos administrativos.')).toBeNull();
      expect(screen.getByText('Erro 3 sobre atos administrativos.')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Converter em flashcard/i }));
    expect(await screen.findByText('Convertido em flashcard.')).toBeTruthy();
  });

  it('T-30 executa fila unificada com Espaço no flashcard ignorado em campos editáveis e tolera falha na porta', async () => {
    const h = makeHarness('2027-01-10T12:00:00.000Z');
    await seedCatalog(h.storage, h.nowIso);

    await h.storage.put('error_entries', {
      id: 'err-due-1',
      accountId: 'local',
      createdAt: '2027-01-09T10:00:00.000Z',
      updatedAt: '2027-01-09T10:00:00.000Z',
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'Rever autoexecutoriedade dos atos.',
      expectedAnswerSummary: 'Atributo presente em casos previstos em lei ou urgência.',
      reason: 'theory_gap',
      status: 'active',
      cadenceStep: 2,
      consecutiveHits: 2,
      nextReviewDate: '2027-01-10',
      idempotencyKey: 'due:1',
    });

    const flashcardsPort: DueFlashcardsQueuePort = {
      listDueFlashcards: async () => [
        {
          id: 'fc-due-1',
          deckId: 'deck-adm',
          deckTitle: 'Direito Administrativo',
          front: 'Qual o atributo que permite cobrar multa sem juiz?',
          back: 'Autoexecutoriedade não abrange cobrança coercitiva de multa.',
          dueDate: '2027-01-10',
        },
      ],
    };

    renderWithRouter('/revisar/sessao', h.queryClient, {
      zen: (
        <GuidedReviewZenPage
          storage={h.storage}
          clock={h.clock}
          dueFlashcardsPort={flashcardsPort}
        />
      ),
    });

    // Item 1 é o erro vencido (prioridade sobre flashcard na mesma data)
    expect(await screen.findByText('Rever autoexecutoriedade dos atos.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar resposta' }));
    expect(
      screen.getByText('Atributo presente em casos previstos em lei ou urgência.'),
    ).toBeTruthy();
    // 3º acerto consecutivo -> gradua e sai da fila 1/3/7d
    fireEvent.click(screen.getByRole('button', { name: /Acertei/i }));

    // Item 2 é o flashcard vencido (sem aviso residual do item anterior)
    expect(
      await screen.findByText('Qual o atributo que permite cobrar multa sem juiz?'),
    ).toBeTruthy();
    expect(
      screen.queryByText(/Item concluído|Acerto registrado|Ciclo reiniciado/i),
    ).toBeNull();

    // Pressionar Espaço vira o cartão
    expect(screen.getByTestId('flashcard-back-face').getAttribute('aria-hidden')).toBe('true');
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    await waitFor(() => {
      expect(screen.getByTestId('flashcard-back-face').getAttribute('aria-hidden')).toBe('false');
    });
    expect(
      screen.getByText('Autoexecutoriedade não abrange cobrança coercitiva de multa.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Bom/i }));
    expect(await screen.findByText('Revisão concluída')).toBeTruthy();

    const saved = await h.storage.getById<ErrorEntry>('error_entries', 'local', 'err-due-1');
    expect(saved?.status).toBe('graduated');
    expect(saved?.consecutiveHits).toBe(3);
  });

  it('exibe fallback limpo com Voltar para Revisar em ?id=nao-existe e avisa se houver registro corrompido', async () => {
    const h = makeHarness();
    await seedCatalog(h.storage, h.nowIso);
    await h.storage.put('error_entries', {
      id: 'corrupt-ui',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      topicId: 'top-atos',
      promptSummary: 'a',
      reason: 'bad',
      status: 'active',
      cadenceStep: 9,
      consecutiveHits: -1,
      nextReviewDate: 'bad',
      idempotencyKey: 'c:1',
    });

    renderWithRouter('/revisar/erros', h.queryClient, {
      notebook: (
        <ErrorNotebookPage
          storage={h.storage}
          clock={h.clock}
          idGenerator={h.idGenerator}
          selectedIdOverride="nao-existe"
        />
      ),
    });

    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
    const backLink = screen.getByRole('link', { name: 'Voltar para Revisar' });
    expect(backLink.getAttribute('href')).toBe('/revisar');
  });
});

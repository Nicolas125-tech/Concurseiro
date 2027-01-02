import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import type { AiRouterResult, MicroLesson, TopicMasteryState } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { useZenSessionStore } from '../../stores/zen-session.store';
import { ZenBar } from '../../shell/ZenBar';
import { FillBlankChipsExercise } from './FillBlankChipsExercise';
import { LearnCatalogPage } from './LearnCatalogPage';
import { LearnFeedbackPanel } from './LearnFeedbackPanel';
import { LearnZenPlayerPage } from './LearnZenPlayerPage';

const NOW = '2027-01-06T12:00:00.000Z';

function makeHarness() {
  let seq = 0;
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(NOW),
    nowIso: () => NOW,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `lm-t72-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, clock, idGenerator, queryClient };
}

function makeFullLesson(overrides: Partial<MicroLesson> = {}): MicroLesson {
  return {
    id: overrides.id ?? 'lesson-full-1',
    accountId: 'local',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    revision: 1,
    subjectId: overrides.subjectId ?? 'subj-adm',
    topicId: overrides.topicId ?? 'top-limpe',
    kind: overrides.kind ?? 'core',
    title: overrides.title ?? 'Princípios da Administração Pública (LIMPE)',
    estimatedMinutes: overrides.estimatedMinutes ?? 4,
    cacheKey: overrides.cacheKey ?? 'core:subj-adm:top-limpe:v1',
    cards: overrides.cards ?? [
      {
        id: 'card-1',
        title: 'Núcleo do art. 37',
        body: 'Legalidade, Impessoalidade, Moralidade, Publicidade e Eficiência.',
      },
    ],
    exercises: overrides.exercises ?? [
      {
        id: 'ex-mcq',
        origin: 'learning_fixation',
        format: 'mcq_commented',
        prompt: 'Qual princípio proíbe promoção pessoal de autoridade?',
        options: ['Impessoalidade', 'Eficiência', 'Publicidade', 'Autotutela'],
        correctAnswer: 'Impessoalidade',
        hint: 'Pense na finalidade pública acima do nome do gestor.',
        explanationDetailed: 'Detalhado: a impessoalidade veda promoção pessoal.',
        explanationConcise: 'Conciso: impessoalidade veda promoção pessoal.',
      },
      {
        id: 'ex-tf',
        origin: 'learning_fixation',
        format: 'true_false',
        prompt: 'A publicidade é a regra na Administração Pública.',
        options: ['Certo', 'Errado'],
        correctAnswer: 'Certo',
        hint: 'Sigilo apenas nas hipóteses legais.',
        explanationDetailed: 'Detalhado: publicidade permite controle social.',
        explanationConcise: 'Conciso: publicidade é regra.',
      },
      {
        id: 'ex-chips',
        origin: 'learning_fixation',
        format: 'fill_blank_chips',
        prompt: 'O princípio da ___ busca economicidade nos serviços.',
        chips: ['eficiência', 'omissão', 'sigilo'],
        correctAnswer: 'eficiência',
        hint: 'Entrou no art. 37 com a EC 19/1998.',
        explanationDetailed: 'Detalhado: eficiência busca resultado e economia.',
        explanationConcise: 'Conciso: eficiência exige economicidade.',
      },
    ],
  };
}

function renderWithLearnRouter(
  params: {
    readonly initialEntry: string;
    readonly queryClient: QueryClient;
    readonly catalogElement?: React.ReactElement;
    readonly playerElement?: React.ReactElement;
    readonly withZenBar?: boolean;
  },
) {
  const rootRoute = createRootRoute();
  const catalogRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar/aprender',
    validateSearch: (search: Record<string, unknown>) => ({
      ...(typeof search.topicId === 'string' && search.topicId.trim().length > 0
        ? { topicId: search.topicId.trim() }
        : {}),
    }),
    component: () => params.catalogElement ?? <div>Catálogo</div>,
  });
  const playerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar/aprender/$licaoId',
    component: () => (
      <div className="flex flex-col">
        {params.withZenBar ? <ZenBar pathname={params.initialEntry} /> : null}
        {params.playerElement ?? <div>Player</div>}
      </div>
    ),
  });
  const aiConfigRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/config/ia',
    component: () => <div>Config IA</div>,
  });
  const studyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar',
    component: () => <div>Hub Estudar</div>,
  });
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/hoje',
    component: () => <div>Hub Hoje</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      catalogRoute,
      playerRoute,
      aiConfigRoute,
      studyRoute,
      homeRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [params.initialEntry] }),
  });

  return {
    router,
    ...render(
      <QueryClientProvider client={params.queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

describe('FillBlankChipsExercise', () => {
  afterEach(() => {
    cleanup();
  });

  it('insere, remove e troca chips por mouse e teclado preservando normalização de espaços', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <FillBlankChipsExercise
        prompt="O princípio da ___ busca economicidade."
        chips={['  eficiência  ', 'omissão', 'sigilo']}
        selectedChips={[]}
        onChange={onChange}
      />,
    );

    const omissaoBtn = screen.getByRole('button', { name: 'omissão' });
    expect(omissaoBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(omissaoBtn);
    expect(onChange).toHaveBeenLastCalledWith(['omissão']);

    // Troca por outro chip em lacuna única
    rerender(
      <FillBlankChipsExercise
        prompt="O princípio da ___ busca economicidade."
        chips={['  eficiência  ', 'omissão', 'sigilo']}
        selectedChips={['omissão']}
        onChange={onChange}
      />,
    );
    const eficienciaBtn = screen.getByRole('button', { name: 'eficiência' });
    fireEvent.keyDown(eficienciaBtn, { key: 'Enter' });
    fireEvent.click(eficienciaBtn);
    expect(onChange).toHaveBeenLastCalledWith(['  eficiência  ']);

    // Remoção pelo chip selecionado na lacuna
    rerender(
      <FillBlankChipsExercise
        prompt="O princípio da ___ busca economicidade."
        chips={['  eficiência  ', 'omissão', 'sigilo']}
        selectedChips={['  eficiência  ']}
        onChange={onChange}
      />,
    );
    const selectedChip = screen.getByRole('button', { name: /Remover chip eficiência/i });
    fireEvent.click(selectedChip);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('combina múltiplos chips quando allowMultiple está ativo', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <FillBlankChipsExercise
        prompt="Conceito: ___"
        chips={['ato', 'vinculado', 'nulo']}
        selectedChips={['ato']}
        allowMultiple
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'vinculado' }));
    expect(onChange).toHaveBeenLastCalledWith(['ato', 'vinculado']);

    rerender(
      <FillBlankChipsExercise
        prompt="Conceito: ___"
        chips={['ato', 'vinculado', 'nulo']}
        selectedChips={['ato', 'vinculado']}
        allowMultiple
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'ato' }));
    expect(onChange).toHaveBeenLastCalledWith(['vinculado']);
  });
});

describe('LearnFeedbackPanel', () => {
  afterEach(() => {
    cleanup();
  });

  it('exibe reação do mascote, combo, explicação e botão 1 clique ao Caderno de Erros', () => {
    const onSend = vi.fn();
    const onAdvance = vi.fn();

    render(
      <LearnFeedbackPanel
        isCorrect={false}
        explanation="Revise o conceito de publicidade como regra."
        comboCount={0}
        sentToErrorNotebook={false}
        sendingToErrorNotebook={false}
        errorNotebookMessage={null}
        isFinalExercise={false}
        onSendToErrorNotebook={onSend}
        onAdvance={onAdvance}
      />,
    );

    const img = screen.getByRole('img');
    expect(img.getAttribute('alt')?.length ?? 0).toBeLessThanOrEqual(125);
    expect(screen.getByText(/Combo: 0/)).toBeInTheDocument();
    expect(screen.getByText('Revise o conceito de publicidade como regra.')).toBeInTheDocument();
    expect(screen.getByText(/voltará ao final da lição/i)).toBeInTheDocument();
    expect(screen.queryByText(/\bvidas\b|\bcorações\b/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Enviar ao Caderno de Erros' }));
    expect(onSend).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Próximo exercício' }));
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it('exibe celebração no acerto e desabilita reenvio após salvar no Caderno de Erros', () => {
    render(
      <LearnFeedbackPanel
        isCorrect
        explanation="Impessoalidade veda promoção pessoal."
        comboCount={2}
        sentToErrorNotebook
        sendingToErrorNotebook={false}
        errorNotebookMessage="Salvo no Caderno de Erros."
        isFinalExercise
        onSendToErrorNotebook={vi.fn()}
        onAdvance={vi.fn()}
      />,
    );

    const img = screen.getByRole('img');
    expect(img.getAttribute('alt')?.length ?? 0).toBeLessThanOrEqual(125);
    expect(screen.getByText(/Combo: 2/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvo no Caderno de Erros' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Concluir lição' })).toBeInTheDocument();
  });
});

describe('LearnCatalogPage (T-21)', () => {
  afterEach(() => {
    cleanup();
  });

  it('exibe estado vazio calmo com mascote e CTAs para /config/ia e /estudar', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();

    renderWithLearnRouter({
      initialEntry: '/estudar/aprender',
      queryClient,
      catalogElement: (
        <LearnCatalogPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
    });

    expect(await screen.findByTestId('learning-empty-state')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Configurar IA' })).toHaveAttribute(
      'href',
      '/config/ia',
    );
    expect(screen.getByRole('link', { name: 'Voltar para Estudar' })).toHaveAttribute(
      'href',
      '/estudar',
    );
  });

  it('agrupa trilhas por matéria/tópico, filtra ?topicId, destaca >=3 erros recentes e exibe maestria e selo offline', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('subjects', {
      id: 'subj-adm',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      canonicalKey: 'adm',
      name: 'Direito Administrativo',
    });
    await storage.put('topics', {
      id: 'top-limpe',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      canonicalKey: 'adm:limpe',
      name: 'Princípios LIMPE',
    });
    await storage.put('learning_lesson_cache', makeFullLesson({ id: 'l-limpe', topicId: 'top-limpe' }));
    await storage.put(
      'learning_lesson_cache',
      makeFullLesson({
        id: 'l-other',
        topicId: 'top-other',
        cacheKey: 'core:other',
        title: 'Outro Tópico',
      }),
    );
    const mastery: TopicMasteryState = {
      id: 'm-limpe',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      topicId: 'top-limpe',
      subjectId: 'subj-adm',
      masteryLevel: 'practicing',
      completedLessonsCount: 2,
      firstTryAccuracyPercent: 75,
      lastCompletedAt: NOW,
    };
    await storage.put('learning_progress', mastery);
    for (let i = 1; i <= 3; i += 1) {
      await storage.put('error_entries', {
        id: `err-${i}`,
        accountId: 'local',
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        revision: 1,
        subjectId: 'subj-adm',
        topicId: 'top-limpe',
        promptSummary: `Erro recente ${i} em LIMPE`,
        reason: 'theory_gap',
        status: 'active',
        cadenceStep: 0,
        consecutiveHits: 0,
        nextReviewDate: '2027-01-06',
        idempotencyKey: `err-${i}`,
      });
    }

    renderWithLearnRouter({
      initialEntry: '/estudar/aprender?topicId=top-limpe',
      queryClient,
      catalogElement: (
        <LearnCatalogPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
    });

    expect(await screen.findByTestId('learning-open-lesson-l-limpe')).toHaveAttribute(
      'href',
      '/estudar/aprender/l-limpe',
    );
    expect(screen.queryByTestId('learning-open-lesson-l-other')).toBeNull();
    expect(screen.getByText('Direito Administrativo')).toBeInTheDocument();
    expect(screen.getByText('Praticando')).toBeInTheDocument();
    expect(screen.getByText('Disponível offline')).toBeInTheDocument();
    expect(screen.getByTestId('reinforcement-highlight-top-limpe')).toBeInTheDocument();
    expect(screen.getByText(/3 erros recentes/i)).toBeInTheDocument();
  });

  it('descarta cache corrompido/real_exam, neutraliza XSS e mantém cache acessível quando IA falha', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', {
      ...makeFullLesson({ id: 'bad-real-exam', cacheKey: 'core:bad' }),
      exercises: [
        {
          id: 'bad-ex',
          origin: 'real_exam',
          format: 'true_false',
          prompt: 'Inválida',
          options: ['Certo', 'Errado'],
          correctAnswer: 'Certo',
          hint: 'H',
          explanationDetailed: 'D',
          explanationConcise: 'C',
        },
      ],
    });
    const xssTitle = 'Lição <script>window.__xssCat=1</script>';
    await storage.put(
      'learning_lesson_cache',
      makeFullLesson({ id: 'safe-xss', cacheKey: 'core:xss', title: xssTitle }),
    );
    await storage.put('error_entries', {
      id: 'err-1',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-adm',
      topicId: 'top-limpe',
      promptSummary: 'Dúvida em publicidade',
      reason: 'theory_gap',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-06',
      idempotencyKey: 'err-1',
    });

    const execute = vi.fn(async (): Promise<AiRouterResult> => ({
      ok: false,
      code: 'PROVIDER_ERROR',
      message: 'Serviço indisponível (500).',
      attempts: [],
    }));

    renderWithLearnRouter({
      initialEntry: '/estudar/aprender',
      queryClient,
      catalogElement: (
        <LearnCatalogPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
          aiRouter={{ execute }}
        />
      ),
    });

    expect(await screen.findByTestId('learning-corrupted-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('learning-open-lesson-bad-real-exam')).toBeNull();
    expect(screen.getByText(xssTitle)).toBeInTheDocument();
    expect((window as unknown as { __xssCat?: number }).__xssCat).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Gerar reforço com meus erros' }));
    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });
    expect(screen.getByRole('link', { name: 'Configurar IA' })).toHaveAttribute(
      'href',
      '/config/ia',
    );
    expect(screen.getByTestId('learning-open-lesson-safe-xss')).toBeInTheDocument();
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);
  });
});

describe('LearnZenPlayerPage (T-22)', () => {
  afterEach(() => {
    cleanup();
    useZenSessionStore.getState().resetZenSession();
  });

  it('resolve os 3 formatos por teclado e mouse, ignora atalho em input, usa dica, re-pratica erro, envia 1 clique ao Caderno de Erros e conclui', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', makeFullLesson({ id: 'l-play' }));

    renderWithLearnRouter({
      initialEntry: '/estudar/aprender/l-play',
      queryClient,
      withZenBar: true,
      playerElement: (
        <LearnZenPlayerPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
    });

    // Fase de cards -> inicia exercícios
    expect(await screen.findByText('Núcleo do art. 37')).toBeInTheDocument();
    expect(screen.getAllByTestId('zen-timer')).toHaveLength(1);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemin', '0');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '100');

    fireEvent.click(screen.getByRole('button', { name: 'Começar exercícios' }));

    // Selo AC-72 visível e zero vidas/corações
    expect(
      await screen.findByText('Exercício de fixação — não é questão oficial de prova'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\bvidas\b|\bcorações\b/i)).toBeNull();

    // Confirmar sem selecionar -> role="alert" único
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    // Dica progressiva não revela gabarito nem zera combo
    fireEvent.click(screen.getByRole('button', { name: 'Ver dica' }));
    const hintPanel = screen.getByTestId('learn-hint-panel');
    expect(hintPanel).toHaveTextContent('Pense na finalidade pública acima do nome do gestor.');
    expect(hintPanel).not.toHaveTextContent('Impessoalidade');

    // Atalho dentro de <input> deve ser ignorado
    const tempInput = document.createElement('input');
    document.body.appendChild(tempInput);
    fireEvent.keyDown(tempInput, { key: 'a' });
    expect(screen.getByRole('button', { name: /Impessoalidade/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    tempInput.remove();

    // 1. Múltipla escolha: erra com 'b' + Enter -> combo zera, re-enfileira, 1 clique Caderno de Erros
    fireEvent.keyDown(window, { key: 'b' });
    expect(screen.getByRole('button', { name: /Eficiência/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(await screen.findByTestId('learn-feedback-panel')).toBeInTheDocument();
    expect(screen.getByText(/Combo: 0/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar ao Caderno de Erros' }));
    expect(
      await screen.findByRole('button', { name: 'Salvo no Caderno de Erros' }),
    ).toBeDisabled();
    expect(await storage.list('error_entries', { accountId: 'local' })).toHaveLength(1);
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);

    fireEvent.keyDown(window, { key: 'Enter' });

    // 2. Certo/Errado: 'c' + Enter -> acerta, combo 1
    expect(
      await screen.findByText('A publicidade é a regra na Administração Pública.'),
    ).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'c' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(await screen.findByText(/Combo: 1/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Enter' });

    // 3. Completar lacuna com chips: confirmar vazio bloqueia, troca omissão -> eficiência
    expect(
      await screen.findByText(/busca economicidade nos serviços/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'omissão' }));
    fireEvent.click(screen.getByRole('button', { name: 'eficiência' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText(/Combo: 2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo exercício' }));

    // 4. Re-prática do item errado ('ex-mcq') -> 'a' + Enter -> conclui
    expect(await screen.findByTestId('learn-repractice-badge')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(await screen.findByText(/Combo: 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Concluir lição' }));

    expect(await screen.findByTestId('learn-completed-screen')).toBeInTheDocument();
    expect(await storage.list('learning_progress', { accountId: 'local' })).toHaveLength(1);
    expect(await storage.list('xp_events', { accountId: 'local' })).toHaveLength(1);
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);
  });

  it('exibe explicação concisa quando tópico está Dominado e fallback PT-BR para ID inexistente', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', makeFullLesson({ id: 'l-mastered' }));
    await storage.put('learning_progress', {
      id: 'm-1',
      accountId: 'local',
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
      revision: 3,
      topicId: 'top-limpe',
      subjectId: 'subj-adm',
      masteryLevel: 'mastered',
      completedLessonsCount: 4,
      firstTryAccuracyPercent: 92,
      lastCompletedAt: NOW,
    });

    const first = renderWithLearnRouter({
      initialEntry: '/estudar/aprender/l-mastered',
      queryClient,
      playerElement: (
        <LearnZenPlayerPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Começar exercícios' }));
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(
      await screen.findByText('Conciso: impessoalidade veda promoção pessoal.'),
    ).toBeInTheDocument();
    first.unmount();

    const secondHarness = makeHarness();
    renderWithLearnRouter({
      initialEntry: '/estudar/aprender/inexistente',
      queryClient: secondHarness.queryClient,
      playerElement: (
        <LearnZenPlayerPage
          storage={secondHarness.storage}
          accountId="local"
          clock={secondHarness.clock}
          idGenerator={secondHarness.idGenerator}
        />
      ),
    });

    expect(await screen.findByTestId('learn-not-found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar para Aprender' })).toHaveAttribute(
      'href',
      '/estudar/aprender',
    );
  });

  it('aciona diálogo de confirmação ao sair com lição em andamento preservando estado', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', makeFullLesson({ id: 'l-exit' }));

    renderWithLearnRouter({
      initialEntry: '/estudar/aprender/l-exit',
      queryClient,
      withZenBar: true,
      playerElement: (
        <LearnZenPlayerPage
          storage={storage}
          accountId="local"
          clock={clock}
          idGenerator={idGenerator}
        />
      ),
    });

    await screen.findByText('Núcleo do art. 37');
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));
    expect(await screen.findByRole('dialog', { name: 'Sair da micro-lição?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar lição' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Sair da micro-lição?' })).toBeNull();
    });
    expect(screen.getByText('Núcleo do art. 37')).toBeInTheDocument();
  });
});

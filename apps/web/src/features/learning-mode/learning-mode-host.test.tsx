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
import type { AiRouterResult, MicroLesson } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { LearnRuntimeHostPage } from './LearnRuntimeHostPage';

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
      return `lm-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, clock, idGenerator, queryClient };
}

function renderLearnHost(ui: React.ReactElement, queryClient: QueryClient, entry = '/estudar/aprender') {
  const rootRoute = createRootRoute();
  const learnRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/estudar/aprender',
    validateSearch: (search: Record<string, unknown>) => ({
      ...(typeof search.topicId === 'string' && search.topicId.trim().length > 0
        ? { topicId: search.topicId.trim() }
        : {}),
    }),
    component: () => ui,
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

  const router = createRouter({
    routeTree: rootRoute.addChildren([learnRoute, aiConfigRoute, studyRoute]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function makeCachedLesson(overrides: Partial<MicroLesson> = {}): MicroLesson {
  return {
    id: overrides.id ?? 'lesson-cache-1',
    accountId: 'local',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    topicId: overrides.topicId ?? 'top-limpe',
    kind: overrides.kind ?? 'core',
    title: overrides.title ?? 'Princípios LIMPE (Cache local)',
    estimatedMinutes: 4,
    cacheKey: overrides.cacheKey ?? 'core:subj-adm:top-limpe:v1',
    cards: overrides.cards ?? [
      { id: 'c1', title: 'Art. 37', body: 'Legalidade e Impessoalidade.' },
    ],
    exercises: overrides.exercises ?? [
      {
        id: 'e1',
        origin: 'learning_fixation',
        format: 'true_false',
        prompt: 'A publicidade é a regra.',
        options: ['Certo', 'Errado'],
        correctAnswer: 'Certo',
        hint: 'Sigilo é exceção.',
        explanationDetailed: 'Detalhado',
        explanationConcise: 'Conciso',
      },
    ],
  };
}

describe('LearnRuntimeHostPage (NIC-71 minimal host)', () => {
  afterEach(() => {
    cleanup();
  });

  it('abre lição cacheada offline com 0 chamadas ao AiRouter e exibe selo AC-72', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', makeCachedLesson());
    const execute = vi.fn<() => Promise<AiRouterResult>>();

    renderLearnHost(
      <LearnRuntimeHostPage
        storage={storage}
        accountId="local"
        clock={clock}
        idGenerator={idGenerator}
        aiRouter={{ execute }}
        isOffline
      />,
      queryClient,
    );

    const openBtn = await screen.findByTestId('learning-open-lesson-lesson-cache-1');
    fireEvent.click(openBtn);

    expect(
      await screen.findByText('Exercício de fixação — não é questão oficial de prova'),
    ).toBeInTheDocument();
    expect(screen.getByText('A publicidade é a regra.')).toBeInTheDocument();
    expect(execute).not.toHaveBeenCalled();
  });

  it('descarta cache corrompido ou origin real_exam sem contaminar questions e neutraliza XSS em JSX', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', {
      ...makeCachedLesson({ id: 'bad-real-exam', cacheKey: 'core:bad' }),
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
    const xssTitle = 'Lição <script>window.__xss=1</script>';
    const xssBody = '<img src=x onerror="window.__xss=2">';
    await storage.put(
      'learning_lesson_cache',
      makeCachedLesson({
        id: 'safe-xss',
        cacheKey: 'core:xss',
        title: xssTitle,
        cards: [{ id: 'c-xss', title: 'Card', body: xssBody }],
      }),
    );

    renderLearnHost(
      <LearnRuntimeHostPage
        storage={storage}
        accountId="local"
        clock={clock}
        idGenerator={idGenerator}
      />,
      queryClient,
    );

    expect(await screen.findByTestId('learning-corrupted-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('learning-open-lesson-bad-real-exam')).toBeNull();

    fireEvent.click(screen.getByTestId('learning-open-lesson-safe-xss'));
    expect(await screen.findByText(xssBody)).toBeInTheDocument();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    expect(await storage.list('questions', { accountId: 'local' })).toHaveLength(0);
  });

  it('exibe erro amigável único com link /config/ia quando AiRouter falha mantendo cache acessível', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();
    await storage.put('learning_lesson_cache', makeCachedLesson({ id: 'kept-1' }));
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
      message: 'Serviço de IA indisponível (500).',
      attempts: [],
    }));

    renderLearnHost(
      <LearnRuntimeHostPage
        storage={storage}
        accountId="local"
        clock={clock}
        idGenerator={idGenerator}
        aiRouter={{ execute }}
      />,
      queryClient,
      '/estudar/aprender?topicId=top-limpe',
    );

    await screen.findByTestId('learning-open-lesson-kept-1');
    fireEvent.click(screen.getByRole('button', { name: 'Gerar reforço com meus erros' }));

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts).toHaveLength(1);
    });
    expect(screen.getByRole('link', { name: 'Configurar IA' })).toHaveAttribute(
      'href',
      '/config/ia',
    );
    expect(screen.getByTestId('learning-open-lesson-kept-1')).toBeInTheDocument();
  });
});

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
import type { DueReviewsSummaryPort } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { TodayPage } from './TodayPage';

function makeHarness(nowIso = '2026-12-30T12:00:00.000Z') {
  let seq = 0;
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(nowIso),
    nowIso: () => nowIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `today-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, clock, idGenerator, queryClient, nowIso };
}

function renderToday(ui: React.ReactElement, queryClient: QueryClient) {
  const rootRoute = createRootRoute({ component: () => ui });
  const stubRoutes = [
    '/hoje',
    '/hoje/desempenho',
    '/revisar',
    '/estudar/aprender',
    '/estudar/questoes',
    '/edital/plano',
    '/inicio-guiado/concurso',
  ].map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: path === '/hoje' ? () => ui : () => <div>Stub {path}</div>,
    }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(stubRoutes),
    history: createMemoryHistory({ initialEntries: ['/hoje'] }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

async function seedActiveExam(storage: InMemoryStorageAdapter, nowIso: string) {
  await storage.put('exam_profiles', {
    id: 'exam-trf',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    name: 'TRF-3',
    category: 'Tribunais',
    questionFormat: 'a-e',
    targetExam: 'Analista',
    level: 'superior',
    aiGuidelines: '',
    radarArea: 'Tribunais',
    radarKeywords: ['trf'],
    examDate: '2027-01-10',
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
  });
}

describe('TodayPage (T-18) e DayClosingView (G-06)', () => {
  it('exibe estado vazio calmo sem concurso ativo', async () => {
    const { storage, clock, idGenerator, queryClient } = makeHarness();

    renderToday(
      <TodayPage storage={storage} clock={clock} idGenerator={idGenerator} />,
      queryClient,
    );

    await screen.findByTestId('today-empty-state');
    expect(screen.getByRole('heading', { name: 'Hoje' })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Configurar concurso' });
    expect(link.getAttribute('href')).toBe('/inicio-guiado/concurso');
  });

  it('inicia em Revisões com dueReviews=3, avança para Micro-lição e retoma após remontagem', async () => {
    const { storage, clock, idGenerator, queryClient, nowIso } = makeHarness();
    await seedActiveExam(storage, nowIso);
    const dueReviewsPort: DueReviewsSummaryPort = { getDueCount: async () => 3 };

    const firstMount = renderToday(
      <TodayPage
        storage={storage}
        clock={clock}
        idGenerator={idGenerator}
        dueReviewsPort={dueReviewsPort}
      />,
      queryClient,
    );

    await screen.findByText('3 itens vencidos para começar');
    const step1 = screen.getByTestId('trail-step-reviews');
    expect(step1.getAttribute('aria-current')).toBe('step');

    fireEvent.click(screen.getByRole('button', { name: 'Concluir etapa' }));

    await waitFor(() => {
      expect(screen.getByTestId('trail-step-micro_lesson').getAttribute('aria-current')).toBe(
        'step',
      );
    });

    firstMount.unmount();
    const freshClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderToday(
      <TodayPage
        storage={storage}
        clock={clock}
        idGenerator={idGenerator}
        dueReviewsPort={dueReviewsPort}
      />,
      freshClient,
    );

    await waitFor(() => {
      expect(screen.getByTestId('trail-step-micro_lesson').getAttribute('aria-current')).toBe(
        'step',
      );
    });
  });

  it('conclui passo 1 automaticamente quando dueReviews=0 e exibe blocos de hoje responsivos', async () => {
    const { storage, clock, idGenerator, queryClient, nowIso } = makeHarness();
    await seedActiveExam(storage, nowIso);
    await storage.put('study_blocks', {
      id: 'blk-hoje-1',
      accountId: 'local',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      examProfileId: 'exam-trf',
      subjectId: 'subj-adm',
      title: 'Direito Administrativo: Licitações e contratos',
      plannedDate: '2026-12-30',
      plannedMinutes: 60,
      weight: 'high',
      status: 'pending',
      source: 'generated_auto',
      orderIndex: 0,
    });

    renderToday(
      <TodayPage
        storage={storage}
        clock={clock}
        idGenerator={idGenerator}
        dueReviewsPort={{ getDueCount: async () => 0 }}
      />,
      queryClient,
    );

    await screen.findByText('Próxima etapa: Micro-lição');
    expect(screen.getByTestId('trail-step-reviews').textContent).toContain('Sem pendências');
    expect(screen.getByTestId('trail-step-micro_lesson').getAttribute('aria-current')).toBe(
      'step',
    );

    const row = await screen.findByTestId('today-block-row-blk-hoje-1');
    expect(row.className).toContain('flex-col');
    expect(row.className).toContain('sm:flex-row');
    expect(within(row).getByText('60 min')).toBeTruthy();

    fireEvent.click(within(row).getByRole('button', { name: /Concluir/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('today-block-row-blk-hoje-1')).toBeNull();
    });
  });

  it('exibe role="alert" único quando DueReviewsSummaryPort falha sem bloquear passos 2..4 e abre G-06 com 0 sessões', async () => {
    const { storage, clock, idGenerator, queryClient, nowIso } = makeHarness();
    await seedActiveExam(storage, nowIso);

    renderToday(
      <TodayPage
        storage={storage}
        clock={clock}
        idGenerator={idGenerator}
        dueReviewsPort={{
          getDueCount: async () => {
            throw new Error('timeout');
          },
        }}
      />,
      queryClient,
    );

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(screen.getByTestId('trail-step-micro_lesson').getAttribute('aria-current')).toBe(
      'step',
    );

    fireEvent.click(screen.getByRole('button', { name: /Concluir etapa/i }));
    await waitFor(() => {
      expect(screen.getByTestId('trail-step-real_questions').getAttribute('aria-current')).toBe(
        'step',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Fechar o dia/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Fechamento do dia' });
    expect(dialog.textContent).toContain('0 min');
    expect(dialog.textContent).toContain('0/0 (0%)');
    expect(dialog.textContent).toContain('0 XP');
    expect(dialog.textContent).not.toMatch(/NaN|Infinity/);

    const mascot = within(dialog).getByRole('img');
    const alt = mascot.getAttribute('alt') ?? '';
    expect(alt.length).toBeGreaterThan(0);
    expect(alt.length).toBeLessThanOrEqual(125);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Voltar para Hoje' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Fechamento do dia' })).toBeNull();
    });
  });
});

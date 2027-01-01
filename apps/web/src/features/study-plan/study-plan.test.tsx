import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import { containsWeekdayLabel } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { WeeklyPlanPage } from './WeeklyPlanPage';

function makeTestHarness() {
  let seq = 0;
  const nowIso = '2026-12-30T12:00:00.000Z'; // Quarta, semana 2026-12-28..2027-01-03
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(nowIso),
    nowIso: () => nowIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `ui-blk-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, clock, idGenerator, queryClient, nowIso };
}

function renderWithRouter(ui: React.ReactElement, queryClient: QueryClient) {
  const rootRoute = createRootRoute({ component: () => ui });
  const planRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/edital/plano',
    component: () => ui,
  });
  const editalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/edital',
    component: () => <div>Edital stub</div>,
  });
  const onboardingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/inicio-guiado/concurso',
    component: () => <div>Onboarding stub</div>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([planRoute, editalRoute, onboardingRoute]),
    history: createMemoryHistory({ initialEntries: ['/edital/plano'] }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

async function seedExamWithTopics(storage: InMemoryStorageAdapter, nowIso: string) {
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
    status: 'active',
  });
  await storage.put('app_settings', {
    id: 'set-active',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    key: 'active_exam_profile',
    value: 'exam-trf',
  });
  await storage.put('app_settings', {
    id: 'set-routine',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    key: 'study_routine',
    value: JSON.stringify({
      dailyMinutes: 120,
      studyDays: [1, 2, 3, 4, 5],
      updatedAt: nowIso,
    }),
  });
  await storage.put('subjects', {
    id: 'subj-adm',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    canonicalKey: 'direito-administrativo',
    name: 'Direito Administrativo',
    weight: 'high',
  });
  await storage.put('subjects', {
    id: 'subj-port',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    canonicalKey: 'lingua-portuguesa',
    name: 'Língua Portuguesa',
    weight: 'medium',
  });
  await storage.put('topics', {
    id: 'top-atos',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-adm',
    canonicalKey: 'direito-administrativo:atos',
    name: 'Atos Administrativos',
    weight: 'high',
  });
  await storage.put('topics', {
    id: 'top-crase',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    subjectId: 'subj-port',
    canonicalKey: 'lingua-portuguesa:crase',
    name: 'Crase',
    weight: 'medium',
  });
  await storage.put('exam_topic_links', {
    id: 'lnk-1',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    examProfileId: 'exam-trf',
    subjectId: 'subj-adm',
    topicId: 'top-atos',
    canonicalKey: 'exam-trf:adm:atos',
    weight: 'high',
    decoupled: false,
    milestones: { theory: false, questions: false, review1: false, review2: false, review3: false },
  });
  await storage.put('exam_topic_links', {
    id: 'lnk-2',
    accountId: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    examProfileId: 'exam-trf',
    subjectId: 'subj-port',
    topicId: 'top-crase',
    canonicalKey: 'exam-trf:port:crase',
    weight: 'medium',
    decoupled: false,
    milestones: { theory: false, questions: false, review1: false, review2: false, review3: false },
  });
}

describe('WeeklyPlanPage (T-37)', () => {
  it('gera plano respeitando limite diário, conclui e adia bloco sem rótulos de dia no título', async () => {
    const { storage, clock, idGenerator, queryClient, nowIso } = makeTestHarness();
    await seedExamWithTopics(storage, nowIso);

    renderWithRouter(
      <WeeklyPlanPage storage={storage} clock={clock} idGenerator={idGenerator} />,
      queryClient,
    );

    await screen.findByText('Nenhum bloco planejado nesta semana');
    fireEvent.click(screen.getByRole('button', { name: 'Gerar plano' }));

    const dialog = await screen.findByRole('dialog', { name: 'Gerar plano semanal' });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar geração' }));

    await waitFor(() => {
      expect(screen.getByTestId('weekly-plan-days')).toBeTruthy();
    });

    const titles = screen.getAllByTestId(/^study-block-title-/);
    expect(titles.length).toBe(10);
    for (const el of titles) {
      expect(containsWeekdayLabel(el.textContent ?? '')).toBe(false);
    }

    const completeBtns = screen.getAllByRole('button', { name: /^Concluir / });
    fireEvent.click(completeBtns[0]!);

    await waitFor(() => {
      expect(screen.getByTestId('weekly-completed-count').textContent).toContain('1 concluídos');
    });

    const postponeBtns = screen.getAllByRole('button', { name: /^Adiar / });
    fireEvent.click(postponeBtns[0]!);

    await waitFor(() => {
      expect(screen.getByTestId('study-plan-status').textContent).toMatch(/movido para/i);
    });
  });

  it('bloqueia geração sem tópicos e bloqueia fórmula CSV com role="alert" único', async () => {
    const { storage, clock, idGenerator, queryClient, nowIso } = makeTestHarness();
    await storage.put('exam_profiles', {
      id: 'exam-empty',
      accountId: 'local',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      name: 'Sem tópicos',
      category: 'Geral',
      questionFormat: 'a-e',
      targetExam: 'Teste',
      level: 'superior',
      aiGuidelines: '',
      radarArea: 'Geral',
      radarKeywords: [],
      status: 'active',
    });
    await storage.put('app_settings', {
      id: 'set-active',
      accountId: 'local',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      key: 'active_exam_profile',
      value: 'exam-empty',
    });

    renderWithRouter(
      <WeeklyPlanPage storage={storage} clock={clock} idGenerator={idGenerator} />,
      queryClient,
    );

    await screen.findByText('Nenhum bloco planejado nesta semana');
    fireEvent.click(screen.getByRole('button', { name: 'Gerar plano' }));
    await screen.findByRole('dialog', { name: 'Gerar plano semanal' });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar geração' }));

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toMatch(/tópico|edital/i);

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Importar cronograma' }));
    const textarea = await screen.findByLabelText('Ou cole as linhas abaixo');
    fireEvent.change(textarea, {
      target: { value: '2026-12-31,=SUM(A1:A2),Atos,60' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Analisar cronograma' }));

    const formulaAlerts = await screen.findAllByRole('alert');
    expect(formulaAlerts).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar importação' }));
    const confirmAlerts = await screen.findAllByRole('alert');
    expect(confirmAlerts).toHaveLength(1);
    expect(screen.getAllByText(/prefixo de fórmula/i)).toHaveLength(1);
    expect(await storage.list('study_blocks', { accountId: 'local' })).toHaveLength(0);
  });

  it('empilha coluna de texto sobre ações no mobile em StudyBlockRow (QA-011)', async () => {
    const { storage, clock, idGenerator, queryClient, nowIso } = makeTestHarness();
    await seedExamWithTopics(storage, nowIso);

    renderWithRouter(
      <WeeklyPlanPage storage={storage} clock={clock} idGenerator={idGenerator} />,
      queryClient,
    );

    await screen.findByText('Nenhum bloco planejado nesta semana');
    fireEvent.click(screen.getByRole('button', { name: 'Gerar plano' }));
    await screen.findByRole('dialog', { name: 'Gerar plano semanal' });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar geração' }));

    const rows = await screen.findAllByTestId(/^study-block-row-/);
    const firstRow = rows[0]!;
    expect(firstRow.className).toContain('flex-col');
    expect(firstRow.className).toContain('sm:flex-row');
    expect(firstRow.className).toContain('sm:flex-wrap');
    expect(firstRow.className).toContain('sm:items-start');
    expect(firstRow.className).toContain('sm:justify-between');
    expect(firstRow.className).toContain('border-b');
    expect(firstRow.className).toContain('border-border');

    const textCol = firstRow.firstElementChild as HTMLElement;
    const actionsCol = firstRow.lastElementChild as HTMLElement;
    expect(textCol.className).toContain('w-full');
    expect(textCol.className).toContain('min-w-0');
    expect(textCol.className).toContain('sm:w-auto');
    expect(textCol.className).toContain('sm:flex-1');
    expect(actionsCol.className).toContain('flex-wrap');
    expect(actionsCol.className).toContain('w-full');
    expect(actionsCol.className).toContain('sm:w-auto');
    expect(actionsCol.className).toContain('sm:shrink-0');
  });
});

import * as React from 'react';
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
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import { createDeckUseCase, createCardUseCase, type Flashcard } from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import {
  createDefaultDueFlashcardsQueuePort,
  createDefaultErrorToFlashcardPort,
} from '../../lib/flashcards-client';
import { FlashcardFlipCard } from './FlashcardFlipCard';
import { FlashcardsPage } from './FlashcardsPage';

function makeHarness(nowIso = '2027-01-10T12:00:00.000Z') {
  let seq = 0;
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => Date.parse(nowIso),
    nowIso: () => nowIso,
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `fc-ui-${seq}`;
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { storage, clock, idGenerator, queryClient, nowIso };
}

function renderFlashcards(ui: React.ReactElement, queryClient: QueryClient, initialEntry = '/revisar/flashcards') {
  const rootRoute = createRootRoute();
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar',
      component: () => <div>Revisar stub</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar/flashcards',
      component: () => ui,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/revisar/sessao',
      component: () => <div>Sessão stub</div>,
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

describe('FlashcardFlipCard (3D GPU-only, A11y, shortcuts)', () => {
  it('gerencia aria-pressed, aria-hidden, Espaço e bloqueia 1–4 antes de virar ou em campos editáveis', () => {
    const onRate = vi.fn();

    function ControlledCard() {
      const [flipped, setFlipped] = React.useState(false);
      return (
        <div>
          <input aria-label="Campo teste" />
          <FlashcardFlipCard
            deckTitle="Direito Administrativo"
            front="O que é imperatividade?"
            back="Poder de impor obrigações unilateralmente ao administrado."
            flipped={flipped}
            onToggleFlip={() => setFlipped((prev) => !prev)}
            onRate={onRate}
          />
        </div>
      );
    }

    render(<ControlledCard />);

    const flipBtn = screen.getByRole('button', { name: /Mostrar verso/i });
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('flashcard-front-face').getAttribute('aria-hidden')).toBe('false');
    expect(screen.getByTestId('flashcard-back-face').getAttribute('aria-hidden')).toBe('true');

    // Tecla 3 antes de virar não avalia
    fireEvent.keyDown(window, { key: '3' });
    expect(onRate).not.toHaveBeenCalled();

    // Espaço dentro do input não vira cartão
    const input = screen.getByLabelText('Campo teste');
    input.focus();
    fireEvent.keyDown(input, { key: ' ', code: 'Space' });
    expect(flipBtn.getAttribute('aria-pressed')).toBe('false');

    // Espaço fora de input vira cartão
    input.blur();
    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    const unflipBtn = screen.getByRole('button', { name: /Mostrar frente/i });
    expect(unflipBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('flashcard-front-face').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('flashcard-back-face').getAttribute('aria-hidden')).toBe('false');

    // Tecla 3 dentro do input não avalia
    input.focus();
    fireEvent.keyDown(input, { key: '3' });
    expect(onRate).not.toHaveBeenCalled();

    // Tecla 3 fora do input avalia como 'good'
    input.blur();
    fireEvent.keyDown(window, { key: '3' });
    expect(onRate).toHaveBeenCalledWith('good');
  });
});

describe('FlashcardsPage (T-31)', () => {
  it('exibe estado vazio calmo e valida modais com role="alert" único preservando texto', async () => {
    const h = makeHarness();
    renderFlashcards(
      <FlashcardsPage storage={h.storage} clock={h.clock} idGenerator={h.idGenerator} />,
      h.queryClient,
    );

    expect(await screen.findByText('Nenhum baralho criado ainda')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Criar baralho' })[0]!);

    const deckDialog = await screen.findByRole('dialog', { name: 'Criar baralho' });
    const nameInput = within(deckDialog).getByLabelText('Nome do baralho');
    fireEvent.change(nameInput, { target: { value: 'A' } });
    fireEvent.click(within(deckDialog).getByRole('button', { name: 'Salvar baralho' }));
    expect(await within(deckDialog).findAllByRole('alert')).toHaveLength(1);
    expect((nameInput as HTMLInputElement).value).toBe('A');

    fireEvent.change(nameInput, { target: { value: 'Direito Constitucional' } });
    fireEvent.click(within(deckDialog).getByRole('button', { name: 'Salvar baralho' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Criar baralho' })).toBeNull();
    });

    expect(await screen.findByText('Direito Constitucional')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Abrir baralho/i }));
    expect(await screen.findByText('Nenhum cartão neste baralho')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Adicionar cartão' })[0]!);
    const cardDialog = await screen.findByRole('dialog', { name: 'Adicionar cartão' });
    const frontInput = within(cardDialog).getByLabelText('Frente');
    fireEvent.change(frontInput, { target: { value: 'Art. 5º caput' } });
    fireEvent.click(within(cardDialog).getByRole('button', { name: 'Salvar cartão' }));
    expect(await within(cardDialog).findAllByRole('alert')).toHaveLength(1);
    expect((frontInput as HTMLTextAreaElement).value).toBe('Art. 5º caput');

    const backInput = within(cardDialog).getByLabelText('Verso');
    fireEvent.change(backInput, { target: { value: 'Todos são iguais perante a lei.' } });
    fireEvent.click(within(cardDialog).getByRole('button', { name: 'Salvar cartão' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Adicionar cartão' })).toBeNull();
    });
    expect(await screen.findByText('Art. 5º caput')).toBeTruthy();
  });

  it('cancela exclusão preservando cartões e normaliza sm2 corrompido sem NaN', async () => {
    const h = makeHarness();
    const deck = await createDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { name: 'Português' },
    });
    if (!deck.ok) throw new Error('failed to create deck');
    await h.storage.put('flashcards', {
      id: 'fc-corrupt-ui',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      deckId: deck.deck.id,
      front: 'Regência de assistir',
      back: 'Ver = transitivo indireto (a).',
      sm2: {
        repetitions: -1,
        intervalDays: Number.NaN,
        easeFactor: 0.2,
        nextReviewDate: 'invalida',
      },
      nextReviewDate: 'invalida',
      idempotencyKey: 'corrupt-ui:1',
    });

    renderFlashcards(
      <FlashcardsPage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        deckIdOverride={deck.deck.id}
      />,
      h.queryClient,
    );

    expect(await screen.findByText('Regência de assistir')).toBeTruthy();
    expect(screen.queryByText(/NaN/)).toBeNull();
    expect(await screen.findByTestId('flashcards-normalized-notice')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Excluir baralho' }));
    const confirmDlg = await screen.findByRole('dialog', { name: 'Excluir baralho?' });
    fireEvent.click(within(confirmDlg).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Excluir baralho?' })).toBeNull();
    });
    expect(screen.getByText('Regência de assistir')).toBeTruthy();
  });

  it('exibe fallback limpo em ?deckId=nao-existe e integra portas ErrorToFlashcard / DueFlashcardsQueue', async () => {
    const h = makeHarness();
    renderFlashcards(
      <FlashcardsPage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        deckIdOverride="nao-existe"
      />,
      h.queryClient,
    );

    expect(await screen.findByText('Baralho não encontrado')).toBeTruthy();
    const back = screen.getByRole('link', { name: 'Voltar para Flashcards' });
    expect(back.getAttribute('href')).toBe('/revisar/flashcards');

    // Testa portas reais de composição
    const convertPort = createDefaultErrorToFlashcardPort(h.storage, h.clock, h.idGenerator);
    const conv1 = await convertPort.convertFromError({
      accountId: 'local',
      entry: {
        id: 'err-port-1',
        accountId: 'local',
        createdAt: h.nowIso,
        updatedAt: h.nowIso,
        deletedAt: null,
        revision: 1,
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        promptSummary: 'Diferença entre licença e autorização.',
        expectedAnswerSummary: 'Licença é vinculada; autorização é discricionária.',
        reason: 'theory_gap',
        status: 'active',
        cadenceStep: 0,
        consecutiveHits: 0,
        nextReviewDate: '2027-01-10',
        idempotencyKey: 'manual:err-port-1',
      },
    });
    expect(conv1.ok).toBe(true);
    const conv2 = await convertPort.convertFromError({
      accountId: 'local',
      entry: {
        id: 'err-port-1',
        accountId: 'local',
        createdAt: h.nowIso,
        updatedAt: h.nowIso,
        deletedAt: null,
        revision: 1,
        subjectId: 'subj-adm',
        topicId: 'top-atos',
        promptSummary: 'Diferença entre licença e autorização.',
        reason: 'theory_gap',
        status: 'active',
        cadenceStep: 0,
        consecutiveHits: 0,
        nextReviewDate: '2027-01-10',
        idempotencyKey: 'manual:err-port-1',
      },
    });
    expect(conv2.ok).toBe(true);
    if (conv1.ok && conv2.ok) {
      expect(conv2.flashcardId).toBe(conv1.flashcardId);
    }

    const deckRes = await createDeckUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { name: 'Limite diário' },
    });
    if (!deckRes.ok) throw new Error('deck failed');
    await createCardUseCase({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      input: { deckId: deckRes.deck.id, front: 'F2', back: 'B2' },
    });
    await h.storage.put('app_settings', {
      id: 'sm2-lim',
      accountId: 'local',
      createdAt: h.nowIso,
      updatedAt: h.nowIso,
      deletedAt: null,
      revision: 1,
      key: 'sm2_daily_limit',
      value: '1',
    });

    const queuePort = createDefaultDueFlashcardsQueuePort(h.storage, h.clock);
    const due = await queuePort.listDueFlashcards({
      accountId: 'local',
      civilDate: '2027-01-10',
    });
    expect(due).toHaveLength(1);

    await queuePort.gradeFlashcard!({
      accountId: 'local',
      flashcardId: due[0]!.id,
      quality: 'easy',
      civilDate: '2027-01-10',
    });
    const graded = await h.storage.getById<Flashcard>('flashcards', 'local', due[0]!.id);
    expect(graded?.sm2.intervalDays).toBe(4);
    expect(graded?.nextReviewDate).toBe('2027-01-14');
  });
});

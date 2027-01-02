import * as React from 'react';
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
  GAMIFICATION_PREFS_SETTING_KEY,
  type BackupSessionLogRecord,
  type ErrorEntry,
  type ExamPackage,
  type Flashcard,
  type FlashcardDeck,
  type Question,
  type StudyBlock,
  type Subject,
  type XpEvent,
} from '@guara/core';
import type { ClockPort, EntityRecord, IdGeneratorPort } from '@guara/core/ports';
import { completeTodayStudyBlock } from '../../lib/daily-trail-client';
import { reviewErrorEntry } from '../../lib/error-notebook-client';
import { createDefaultDueFlashcardsQueuePort, reviewFlashcard } from '../../lib/flashcards-client';
import { fetchGamificationSnapshot } from '../../lib/gamification-client';
import { finishMockExam, startMockExam } from '../../lib/mock-exam-client';
import { submitQuestionAttempt } from '../../lib/question-session-client';
import { recordQuickLog } from '../../lib/storage-client';
import { completeBlock } from '../../lib/study-plan-client';
import { GamificationOverviewSection } from './GamificationOverviewSection';
import { GamificationSummaryStrip } from './GamificationSummaryStrip';

function makeHarness(initialIso = '2027-01-06T12:00:00.000Z') {
  let nowMs = Date.parse(initialIso);
  let seq = 0;
  const storage = new InMemoryStorageAdapter();
  const clock: ClockPort = {
    nowMs: () => nowMs,
    nowIso: () => new Date(nowMs).toISOString(),
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `gm-ui-${seq}`;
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
    advanceMs: (ms: number) => {
      nowMs += ms;
    },
  };
}

function renderWithRouter(ui: React.ReactElement, queryClient: QueryClient, initialEntry = '/hoje/desempenho') {
  const rootRoute = createRootRoute();
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/hoje',
      component: () => <div>Página Hoje</div>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/hoje/desempenho',
      component: () => ui,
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

describe('gamification UI e emissores idempotentes', () => {
  afterEach(() => {
    cleanup();
  });

  it('renderiza estado inicial zero XP / zero dias sem NaN e sem termos proibidos (Q18)', async () => {
    const h = makeHarness();
    renderWithRouter(
      <>
        <GamificationSummaryStrip
          storage={h.storage}
          clock={h.clock}
          accountId="local"
          variant="inline"
        />
        <GamificationOverviewSection
          storage={h.storage}
          clock={h.clock}
          idGenerator={h.idGenerator}
          accountId="local"
        />
      </>,
      h.queryClient,
    );

    expect(await screen.findByRole('heading', { name: 'Desempenho' })).toBeInTheDocument();
    expect(screen.getAllByText(/Nível 1/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/0 XP/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/0 dias/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('progressbar')[0]).toHaveAttribute('aria-valuenow', '0');

    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/NaN|Infinity|ranking|leaderboard|loja virtual|moedas|corações|vidas/i);
    expect(screen.getByTestId('gamification-grid-28d').children).toHaveLength(28);
  });

  it('valida preferências inválidas com role="alert" único preservando valores e recupera storage corrompido', async () => {
    const h = makeHarness();
    await h.storage.put('app_settings', {
      id: 'bad-gm-prefs',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      key: GAMIFICATION_PREFS_SETTING_KEY,
      value: '{quebrado',
    } as EntityRecord);
    await h.storage.put('xp_events', {
      id: 'bad-xp-1',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      source: 'quick_log',
      amount: -50,
      civilDate: '2027-01-06',
      idempotencyKey: 'bad-neg-ui',
    } as XpEvent);

    renderWithRouter(
      <GamificationOverviewSection
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        accountId="local"
      />,
      h.queryClient,
    );

    await screen.findByRole('heading', { name: 'Desempenho' });
    expect(await screen.findByTestId('gamification-corrupted-notice')).toBeInTheDocument();

    const shieldsInput = screen.getByRole('spinbutton', {
      name: /Escudos semanais/i,
    }) as HTMLInputElement;
    const questionsInput = screen.getByRole('spinbutton', {
      name: /Meta diária de questões/i,
    }) as HTMLInputElement;
    expect(shieldsInput.value).toBe('2');
    expect(questionsInput.value).toBe('20');

    fireEvent.change(shieldsInput, { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar metas' }));

    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });
    expect(shieldsInput.value).toBe('99');

    fireEvent.change(shieldsInput, { target: { value: '3' } });
    fireEvent.change(questionsInput, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar metas' }));
    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });
    expect(questionsInput.value).toBe('0');

    fireEvent.change(questionsInput, { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar metas' }));
    expect(await screen.findByText(/Metas e escudos salvos/i)).toBeInTheDocument();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });

  it('permite resgatar bônus de missão exatamente 1 vez mesmo com duplo clique rápido', async () => {
    const h = makeHarness('2027-01-06T12:00:00.000Z');
    await h.storage.put('session_logs', {
      id: 'sess-goal-ok',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      startedAt: h.clock.nowIso(),
      idempotencyKey: 'quick-log:sess-goal-ok',
      totalQuestions: 20,
      correctQuestions: 16,
      subjectQuery: 'Direito Administrativo',
    } as BackupSessionLogRecord);

    renderWithRouter(
      <GamificationOverviewSection
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
        accountId="local"
      />,
      h.queryClient,
    );

    const missionCard = await screen.findByTestId('mission-row-daily_questions');
    const claimBtn = within(missionCard).getByRole('button', { name: 'Resgatar bônus' });
    fireEvent.click(claimBtn);
    fireEvent.click(claimBtn);

    expect(await within(missionCard).findByText('Bônus creditado')).toBeInTheDocument();
    const snap = await fetchGamificationSnapshot({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
    });
    expect(snap.level.totalXp).toBe(40);
  });

  it('conecta emissão idempotente de xp_events em G-01, questões, simulado, erros, flashcards e blocos', async () => {
    const h = makeHarness('2027-01-06T12:00:00.000Z');
    const now = h.clock.nowIso();

    const subject: Subject = {
      id: 'subj-1',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      canonicalKey: 'direito-administrativo',
      weight: 'high',
      name: 'Direito Administrativo',
    };
    await h.storage.put('subjects', subject);

    // 1. G-01 quick_log (22 acertos -> 15 + 44 = 59 XP)
    const quick = await recordQuickLog(
      { totalQuestions: 30, correctQuestions: 22, subjectQuery: 'adm', board: 'cebraspe' },
      h.storage,
      'local',
    );
    expect(quick.xpPoints).toBe(59);

    // 2. NIC-62 question_answered (+10 acerto, idempotente)
    const pkg: ExamPackage = {
      id: 'pkg-1',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      title: 'TRF 2026',
      board: 'FGV',
      year: 2026,
      agency: 'TRF',
      role: 'Analista',
      level: 'superior',
      format: 'multiple_choice_4',
      source: 'pdf_import',
      enabled: true,
      isRemovable: true,
      questionCount: 1,
    };
    const question: Question = {
      id: 'q-1',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      examPackageId: 'pkg-1',
      questionNumber: 1,
      statement: 'Enunciado de teste válido.',
      alternatives: [{ letter: 'A', text: 'Alt A' }],
      officialAnswer: 'A',
      answerStatus: 'valid',
      board: 'FGV',
      year: 2026,
      agency: 'TRF',
      role: 'Analista',
      subjectId: 'subj-1',
      assetIds: [],
      contentHash: 'a'.repeat(64),
      canonicalKey: `exam:${'a'.repeat(64)}`,
      origin: 'real_exam',
    };
    await h.storage.put('exam_packages', pkg);
    await h.storage.put('questions', question);
    await submitQuestionAttempt({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      sessionId: 'qs-1',
      examProfileId: 'exam-1',
      question,
      selectedOption: 'A',
      struckOptions: [],
      elapsedMs: 5000,
    });
    await submitQuestionAttempt({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      sessionId: 'qs-1',
      examProfileId: 'exam-1',
      question,
      selectedOption: 'A',
      struckOptions: [],
      elapsedMs: 5000,
    });

    // 3. NIC-64 mock_exam_completed (+100 XP, idempotente)
    const started = await startMockExam({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      config: {
        examProfileId: 'exam-1',
        format: 'standard',
        mode: 'training',
        questionCount: 1,
        durationMinutes: 10,
        subjectIds: [],
      },
      availableQuestions: [question],
      availablePackages: [pkg],
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    await finishMockExam({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      runId: started.run.id,
    });
    await finishMockExam({
      storage: h.storage,
      clock: h.clock,
      idGenerator: h.idGenerator,
      accountId: 'local',
      runId: started.run.id,
    });

    // 4. NIC-65 error_reviewed (+10 hit 1, +10 hit 2, +30 hit 3 graduated; extra call grants 0)
    const errEntry: ErrorEntry = {
      id: 'err-1',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      subjectId: 'subj-1',
      topicId: 'top-1',
      promptSummary: 'Diferença entre anulação e revogação',
      reason: 'theory_gap',
      status: 'active',
      cadenceStep: 0,
      consecutiveHits: 0,
      nextReviewDate: '2027-01-06',
      idempotencyKey: 'err-xp-1',
    };
    await h.storage.put('error_entries', errEntry);
    await reviewErrorEntry({ storage: h.storage, clock: h.clock, accountId: 'local', id: 'err-1', hit: true });
    await reviewErrorEntry({ storage: h.storage, clock: h.clock, accountId: 'local', id: 'err-1', hit: true });
    await reviewErrorEntry({ storage: h.storage, clock: h.clock, accountId: 'local', id: 'err-1', hit: true });
    await reviewErrorEntry({ storage: h.storage, clock: h.clock, accountId: 'local', id: 'err-1', hit: true });

    // 5. NIC-66 flashcard_reviewed (+5 XP via T-31 e +5 XP via T-30 port)
    const deck: FlashcardDeck = {
      id: 'deck-1',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      name: 'Adm',
    };
    const card: Flashcard = {
      id: 'fc-1',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      deckId: 'deck-1',
      front: 'Frente',
      back: 'Verso',
      sm2: { repetitions: 0, intervalDays: 0, easeFactor: 2.5, nextReviewDate: '2027-01-06' },
      nextReviewDate: '2027-01-06',
      idempotencyKey: 'fc-xp-1',
    };
    await h.storage.put('flashcard_decks', deck);
    await h.storage.put('flashcards', card);
    await reviewFlashcard({ storage: h.storage, clock: h.clock, accountId: 'local', id: 'fc-1', rating: 'good' });
    const queuePort = createDefaultDueFlashcardsQueuePort(h.storage, h.clock);
    await queuePort.gradeFlashcard?.({
      accountId: 'local',
      flashcardId: 'fc-1',
      quality: 'good',
      civilDate: '2027-01-06',
    });

    // 6. NIC-60 / NIC-61 study_block_completed (+25 XP cada bloco distinto, idempotente)
    const blockA: StudyBlock = {
      id: 'blk-a',
      accountId: 'local',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      examProfileId: 'exam-1',
      subjectId: 'subj-1',
      title: 'Bloco A',
      plannedDate: '2027-01-06',
      plannedMinutes: 45,
      weight: 'high',
      status: 'pending',
      source: 'manual',
      orderIndex: 0,
    };
    const blockB: StudyBlock = { ...blockA, id: 'blk-b', title: 'Bloco B', orderIndex: 1 };
    await h.storage.putMany('study_blocks', [blockA, blockB]);
    await completeTodayStudyBlock({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      examProfileId: 'exam-1',
      blockId: 'blk-a',
    });
    await completeTodayStudyBlock({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      examProfileId: 'exam-1',
      blockId: 'blk-a',
    });
    await completeBlock({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
      examProfileId: 'exam-1',
      blockId: 'blk-b',
    });

    const snap = await fetchGamificationSnapshot({
      storage: h.storage,
      clock: h.clock,
      accountId: 'local',
    });
    // 59 (quick_log) + 10 (question) + 100 (mock) + 10 + 10 + 30 (errors) + 5 + 5 (flashcards) + 25 + 25 (blocks) = 279 XP
    expect(snap.level.totalXp).toBe(279);
  });
});

import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  FOCUS_TIMER_ACTIVE_SETTING_KEY,
  STUDY_FOCUS_PREFS_SETTING_KEY,
  startTimer,
  type BackupSessionLogRecord,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import { fetchSm2DailyLimit } from '../../lib/flashcards-client';
import { useUiStore } from '../../stores/ui.store';
import { FocusFooterChip } from './FocusFooterChip';
import { FocusPopover } from './FocusPopover';
import { StudyFocusSettingsPage } from './StudyFocusSettingsPage';
import { useFocusTimerStore } from './focus-timer.store';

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
      return `ft-ui-${seq}`;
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
    advanceMs: (deltaMs: number) => {
      nowMs += deltaMs;
    },
  };
}

function renderWithRouter(ui: React.ReactElement, queryClient: QueryClient, initialEntry = '/config/estudo') {
  const rootRoute = createRootRoute();
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/config/estudo',
      component: () => ui,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/hoje',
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

afterEach(() => {
  useFocusTimerStore.getState().resetForAccount('local');
  useUiStore.getState().resetForAccount('local');
  vi.restoreAllMocks();
});

describe('FocusPopover (G-02) & FocusFooterChip', () => {
  it('mantém chip silencioso quando idle, destaca ao iniciar, descarta < 1 min e grava >= 1 min', async () => {
    const h = makeHarness();

    renderWithRouter(
      <div>
        <FocusFooterChip />
        <FocusPopover
          open
          onClose={() => {}}
          storage={h.storage}
          clock={h.clock}
          idGenerator={h.idGenerator}
        />
      </div>,
      h.queryClient,
      '/hoje',
    );

    const chip = await screen.findByTestId('focus-footer-chip');
    expect(chip.getAttribute('data-focus-status')).toBe('idle');
    expect(screen.queryByTestId('focus-footer-elapsed')).toBeNull();
    expect(screen.getByTestId('focus-popover-clock').getAttribute('aria-live')).toBe('off');
    expect(screen.getByTestId('focus-timer-announcement').getAttribute('aria-live')).toBe(
      'polite',
    );

    // Iniciar e encerrar com < 60s -> não grava em session_logs
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar' }));
    await waitFor(() => {
      expect(chip.getAttribute('data-focus-status')).toBe('running');
      expect(chip.className).toContain('guara-focus-chip-active');
    });

    h.advanceMs(30_000);
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar' }));
    await waitFor(() => {
      expect(chip.getAttribute('data-focus-status')).toBe('idle');
    });
    expect(
      useUiStore.getState().activeToastQueue.some((t) => t.text.includes('menor que 1 minuto')),
    ).toBe(true);
    expect(await h.storage.list('session_logs', { accountId: 'local' })).toHaveLength(0);

    // Aba Livre -> Trabalho -> >= 60s -> grava em session_logs
    fireEvent.click(screen.getByRole('tab', { name: 'Livre' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trabalho' }));
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar' }));
    await waitFor(() => {
      expect(chip.getAttribute('data-focus-status')).toBe('running');
    });
    h.advanceMs(120_000);
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar' }));
    await waitFor(async () => {
      const logs = await h.storage.list<BackupSessionLogRecord>('session_logs', {
        accountId: 'local',
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]?.mode).toBe('free_work');
      expect(logs[0]?.durationMinutes).toBe(2);
    });
  });

  it('valida lançamento manual com role="alert" único e recupera timer corrompido com fallback idle', async () => {
    const h = makeHarness();

    await h.storage.put('app_settings', {
      id: 'corrupt-active-timer',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      key: FOCUS_TIMER_ACTIVE_SETTING_KEY,
      value: '{"startedAtMs":"abc"}',
    });

    await act(async () => {
      await useFocusTimerStore.getState().hydrateFromStorage('local', h.storage);
    });
    expect(useFocusTimerStore.getState().timer.status).toBe('idle');

    // Simula timer ativo salvo no reload
    const running = startTimer({
      mode: 'free_study',
      nowMs: h.clock.nowMs() - 90_000,
      idempotencyKey: 'reload-1',
    });
    await h.storage.put('app_settings', {
      id: 'corrupt-active-timer',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 2,
      key: FOCUS_TIMER_ACTIVE_SETTING_KEY,
      value: JSON.stringify(running),
    });
    await act(async () => {
      await useFocusTimerStore.getState().hydrateFromStorage('local', h.storage);
    });
    expect(useFocusTimerStore.getState().timer.status).toBe('running');
    expect(useFocusTimerStore.getState().timer.idempotencyKey).toBe('reload-1');

    renderWithRouter(
      <FocusPopover
        open
        onClose={() => {}}
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
      />,
      h.queryClient,
      '/hoje',
    );

    const dialog = await screen.findByRole('dialog', { name: 'Foco e cronômetro' });
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Manual' }));
    const minInput = within(dialog).getByLabelText('Minutos') as HTMLInputElement;

    for (const bad of ['0', '-10', '999']) {
      fireEvent.change(minInput, { target: { value: bad } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Registrar tempo' }));
      expect(await within(dialog).findAllByRole('alert')).toHaveLength(1);
      expect(minInput.value).toBe(bad);
    }

    fireEvent.change(minInput, { target: { value: '45' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trabalho' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Registrar tempo' }));

    await waitFor(async () => {
      const logs = await h.storage.list<BackupSessionLogRecord>('session_logs', {
        accountId: 'local',
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]?.mode).toBe('manual_external');
      expect(logs[0]?.focusCategory).toBe('work');
      expect(logs[0]?.durationMinutes).toBe(45);
    });
  });
});

describe('StudyFocusSettingsPage (C-04)', () => {
  it('rejeita faixas inválidas com role="alert" único, persiste valores válidos e integra sm2DailyLimit', async () => {
    const h = makeHarness();

    await h.storage.put('app_settings', {
      id: 'bad-prefs',
      accountId: 'local',
      createdAt: h.clock.nowIso(),
      updatedAt: h.clock.nowIso(),
      deletedAt: null,
      revision: 1,
      key: STUDY_FOCUS_PREFS_SETTING_KEY,
      value: '{quebrado',
    });

    renderWithRouter(
      <StudyFocusSettingsPage
        storage={h.storage}
        clock={h.clock}
        idGenerator={h.idGenerator}
      />,
      h.queryClient,
    );

    const focusInput = (await screen.findByLabelText(/Foco \(15–90 min\)/i)) as HTMLInputElement;
    const sm2Input = screen.getByLabelText(/Limite diário de cartões novos/i) as HTMLInputElement;
    await waitFor(() => {
      expect(focusInput.value).toBe('25');
    });

    // Valores inválidos -> 1 único role="alert", mantendo texto digitado
    fireEvent.change(sm2Input, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar preferências' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(sm2Input.value).toBe('0');

    fireEvent.change(focusInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar preferências' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(focusInput.value).toBe('5');

    // Salva valores válidos e verifica leitura via fetchSm2DailyLimit (NIC-66)
    fireEvent.change(focusInput, { target: { value: '50' } });
    fireEvent.change(sm2Input, { target: { value: '42' } });
    fireEvent.change(screen.getByLabelText('Formato padrão'), {
      target: { value: 'standard' },
    });
    fireEvent.change(screen.getByLabelText('Modo padrão'), {
      target: { value: 'training' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar preferências' }));
    expect(
      await screen.findByText('Preferências de estudo e foco salvas neste dispositivo.'),
    ).toBeTruthy();

    expect(await fetchSm2DailyLimit(h.storage, 'local')).toBe(42);
  });
});

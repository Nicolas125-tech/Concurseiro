import { create } from 'zustand';
import {
  FOCUS_TIMER_ACTIVE_SETTING_KEY,
  createIdleFocusTimerState,
  getActiveFocusTimerUseCase,
  normalizeActiveFocusTimerState,
  saveActiveFocusTimerUseCase,
  type ActiveFocusTimerState,
  type FocusTimerMode,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  DEFAULT_LOCAL_ACCOUNT_ID,
  registerAccountResetListener,
  storageAdapter,
} from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';

const STORE_SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let storeSeq = 0;
const STORE_ID_GEN: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    storeSeq += 1;
    return `fts-${Date.now()}-${storeSeq}`;
  },
};

interface FocusTimerStoreState {
  readonly timer: ActiveFocusTimerState;
  readonly popoverOpen: boolean;
  readonly selectedTab: 'pomodoro' | 'free' | 'manual';
  readonly hydratedAccountId: string | null;
  readonly announcement: string;
  setPopoverOpen: (open: boolean) => void;
  setSelectedTab: (tab: 'pomodoro' | 'free' | 'manual') => void;
  setAnnouncement: (message: string) => void;
  hydrateFromStorage: (accountId?: string, storage?: StoragePort) => Promise<void>;
  setTimer: (
    next: ActiveFocusTimerState,
    options?: {
      readonly accountId?: string;
      readonly storage?: StoragePort;
      readonly clock?: ClockPort;
      readonly idGenerator?: IdGeneratorPort;
      readonly persist?: boolean;
    },
  ) => Promise<void>;
  resetToIdle: (
    mode?: FocusTimerMode,
    options?: {
      readonly accountId?: string;
      readonly storage?: StoragePort;
      readonly clock?: ClockPort;
      readonly idGenerator?: IdGeneratorPort;
    },
  ) => Promise<void>;
  resetForAccount: (accountId: string) => void;
}

function syncUiRunningFlag(timer: ActiveFocusTimerState): void {
  useUiStore.getState().setActiveTimerRunning(timer.status === 'running' || timer.status === 'paused');
}

export const useFocusTimerStore = create<FocusTimerStoreState>((set) => ({
  timer: createIdleFocusTimerState(''),
  popoverOpen: false,
  selectedTab: 'pomodoro',
  hydratedAccountId: null,
  announcement: '',

  setPopoverOpen: (popoverOpen) => set({ popoverOpen }),
  setSelectedTab: (selectedTab) => set({ selectedTab }),
  setAnnouncement: (announcement) => set({ announcement }),

  hydrateFromStorage: async (
    accountId: string = DEFAULT_LOCAL_ACCOUNT_ID,
    storage: StoragePort = storageAdapter,
  ) => {
    try {
      const recovered = await getActiveFocusTimerUseCase({
        storage,
        accountId,
        validator: (raw) => ({ ok: true, data: normalizeActiveFocusTimerState(raw) }),
      });
      syncUiRunningFlag(recovered);
      set({
        timer: recovered,
        hydratedAccountId: accountId,
        selectedTab: recovered.mode === 'pomodoro' ? 'pomodoro' : 'free',
      });
    } catch {
      const idle = createIdleFocusTimerState(FOCUS_TIMER_ACTIVE_SETTING_KEY);
      syncUiRunningFlag(idle);
      set({ timer: idle, hydratedAccountId: accountId });
    }
  },

  setTimer: async (next, options = {}) => {
    syncUiRunningFlag(next);
    set({ timer: next });
    if (options.persist === false) {
      return;
    }
    const accountId = options.accountId ?? useUiStore.getState().activeAccountId;
    try {
      await saveActiveFocusTimerUseCase({
        storage: options.storage ?? storageAdapter,
        clock: options.clock ?? STORE_SYSTEM_CLOCK,
        idGenerator: options.idGenerator ?? STORE_ID_GEN,
        accountId,
        timer: next,
      });
    } catch {
      // Estado em memória permanece utilizável; próxima interação retenta persistência.
    }
  },

  resetToIdle: async (mode = 'pomodoro', options = {}) => {
    const idle = createIdleFocusTimerState('', mode);
    syncUiRunningFlag(idle);
    set({ timer: idle });
    const accountId = options.accountId ?? useUiStore.getState().activeAccountId;
    try {
      await saveActiveFocusTimerUseCase({
        storage: options.storage ?? storageAdapter,
        clock: options.clock ?? STORE_SYSTEM_CLOCK,
        idGenerator: options.idGenerator ?? STORE_ID_GEN,
        accountId,
        timer: idle,
      });
    } catch {
      // Sem exceção não tratada na UI.
    }
  },

  resetForAccount: (accountId) => {
    const idle = createIdleFocusTimerState('');
    syncUiRunningFlag(idle);
    set({
      timer: idle,
      popoverOpen: false,
      selectedTab: 'pomodoro',
      hydratedAccountId: accountId,
      announcement: '',
    });
  },
}));

registerAccountResetListener((accountId) => {
  useFocusTimerStore.getState().resetForAccount(accountId);
});

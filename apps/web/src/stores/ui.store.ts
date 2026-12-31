import { create } from 'zustand';

export interface ToastMessage {
  readonly id: string;
  readonly text: string;
  readonly tone: 'default' | 'success' | 'danger';
}

interface UiState {
  readonly activeAccountId: string;
  readonly activeExamProfileId: string | null;
  readonly sidebarCollapsed: boolean;
  readonly mobileDrawerOpen: boolean;
  readonly quickModalOpen: boolean;
  readonly activityPopoverOpen: boolean;
  readonly activeTimerRunning: boolean;
  readonly syncError: string | null;
  readonly activeToastQueue: readonly ToastMessage[];
  setActiveExamProfileId: (examProfileId: string | null) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  setMobileDrawerOpen: (open: boolean) => void;
  setQuickModalOpen: (open: boolean) => void;
  setActivityPopoverOpen: (open: boolean) => void;
  setActiveTimerRunning: (running: boolean) => void;
  setSyncError: (message: string | null) => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  resetForAccount: (accountId: string) => void;
}

const MAX_VISIBLE_TOASTS = 3;
let toastSequence = 0;

export const useUiStore = create<UiState>((set) => ({
  activeAccountId: 'local',
  activeExamProfileId: null,
  sidebarCollapsed: false,
  mobileDrawerOpen: false,
  quickModalOpen: false,
  activityPopoverOpen: false,
  activeTimerRunning: false,
  syncError: null,
  activeToastQueue: [],

  setActiveExamProfileId: (activeExamProfileId) => set({ activeExamProfileId }),
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setMobileDrawerOpen: (open) => set({ mobileDrawerOpen: open }),
  setQuickModalOpen: (open) => set({ quickModalOpen: open }),
  setActivityPopoverOpen: (open) => set({ activityPopoverOpen: open }),
  setActiveTimerRunning: (running) => set({ activeTimerRunning: running }),
  setSyncError: (message) => set({ syncError: message }),

  pushToast: (toast) =>
    set((state) => {
      toastSequence += 1;
      const next: ToastMessage = {
        ...toast,
        id: `toast-${toastSequence}`,
      };
      return {
        activeToastQueue: [...state.activeToastQueue, next].slice(-MAX_VISIBLE_TOASTS),
      };
    }),

  dismissToast: (id) =>
    set((state) => ({
      activeToastQueue: state.activeToastQueue.filter((item) => item.id !== id),
    })),

  resetForAccount: (accountId) =>
    set({
      activeAccountId: accountId,
      activeExamProfileId: null,
      mobileDrawerOpen: false,
      quickModalOpen: false,
      activityPopoverOpen: false,
      activeTimerRunning: false,
      syncError: null,
      activeToastQueue: [],
    }),
}));

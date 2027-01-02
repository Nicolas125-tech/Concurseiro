import { useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, type ReactNode } from 'react';
import { useFocusTimerStore } from '../features/focus-timer/focus-timer.store';
import { SIDEBAR_NAV_ITEMS, isZenRoute } from '../lib/routes-catalog';
import { useUiStore } from '../stores/ui.store';
import { MobileHeader } from './MobileHeader';
import { QuickLaunchModal } from './QuickLaunchModal';
import { Sidebar } from './Sidebar';
import { SyncErrorBanner } from './SyncErrorBanner';
import { ToastViewport } from './ToastViewport';
import { ZenBar } from './ZenBar';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName.toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
}

export interface AppShellProps {
  readonly children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const accountId = useUiStore((state) => state.activeAccountId);
  const quickModalOpen = useUiStore((state) => state.quickModalOpen);
  const setQuickModalOpen = useUiStore((state) => state.setQuickModalOpen);
  const focusPopoverOpen = useFocusTimerStore((state) => state.popoverOpen);
  const setFocusPopoverOpen = useFocusTimerStore((state) => state.setPopoverOpen);
  const hydratedFocusAccountId = useFocusTimerStore((state) => state.hydratedAccountId);
  const zenMode = isZenRoute(location.pathname);

  useEffect(() => {
    if (hydratedFocusAccountId !== accountId) {
      void useFocusTimerStore.getState().hydrateFromStorage(accountId);
    }
  }, [accountId, hydratedFocusAccountId]);

  useEffect(() => {
    if (zenMode && focusPopoverOpen) {
      setFocusPopoverOpen(false);
    }
  }, [focusPopoverOpen, setFocusPopoverOpen, zenMode]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      const isCtrlK = (event.ctrlKey || event.metaKey) && key === 'k';
      const isAltQ = event.altKey && !event.ctrlKey && !event.metaKey && key === 'q';

      if (isCtrlK || isAltQ) {
        event.preventDefault();
        setQuickModalOpen(!quickModalOpen);
        return;
      }

      if (
        quickModalOpen ||
        focusPopoverOpen ||
        zenMode ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]') !== null) {
        return;
      }
      if (
        document.querySelector('[data-testid="flashcard-flip-card"]') !== null &&
        event.key >= '1' &&
        event.key <= '4'
      ) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }

      const matched = SIDEBAR_NAV_ITEMS.find((item) => item.shortcut === event.key);
      if (matched) {
        event.preventDefault();
        void navigate({ to: matched.to });
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [focusPopoverOpen, navigate, quickModalOpen, setQuickModalOpen, zenMode]);

  return (
    <div className="min-h-screen w-full bg-background text-foreground">
      <a href="#conteudo-principal" className="guara-skip-link">
        Pular para o conteúdo principal
      </a>

      {zenMode ? (
        <div className="flex min-h-screen w-full flex-col">
          <ZenBar pathname={location.pathname} />
          <main
            id="conteudo-principal"
            tabIndex={-1}
            className="min-w-0 flex-1 focus:outline-none"
          >
            {children}
          </main>
        </div>
      ) : (
        <div className="flex min-h-screen w-full flex-col md:flex-row">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <MobileHeader />
            <SyncErrorBanner />
            <main
              id="conteudo-principal"
              tabIndex={-1}
              className="min-w-0 flex-1 focus:outline-none"
            >
              {children}
            </main>
          </div>
        </div>
      )}

      <QuickLaunchModal />
      <ToastViewport />
    </div>
  );
}

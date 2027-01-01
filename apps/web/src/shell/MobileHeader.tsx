import { Link, useLocation } from '@tanstack/react-router';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Globe2,
  Home,
  Menu,
  Moon,
  RotateCcw,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import {
  GuaraLogo,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  cn,
} from '@guara/design-system';
import { FocusFooterChip } from '../features/focus-timer/FocusFooterChip';
import { ExamSwitcherSync } from '../features/syllabus/ExamSwitcherSync';
import { SIDEBAR_NAV_ITEMS, type SidebarNavItem } from '../lib/routes-catalog';
import { useAppearanceStore } from '../stores/appearance.store';
import { useUiStore } from '../stores/ui.store';
import { isNavItemActive } from './Sidebar';

function renderMobileIcon(icon: SidebarNavItem['icon']) {
  switch (icon) {
    case 'home':
      return <Home className="size-4 shrink-0" aria-hidden="true" />;
    case 'study':
      return <BookOpen className="size-4 shrink-0" aria-hidden="true" />;
    case 'review':
      return <RotateCcw className="size-4 shrink-0" aria-hidden="true" />;
    case 'syllabus':
      return <ClipboardList className="size-4 shrink-0" aria-hidden="true" />;
    case 'world':
      return <Globe2 className="size-4 shrink-0" aria-hidden="true" />;
    case 'stats':
      return <BarChart3 className="size-4 shrink-0" aria-hidden="true" />;
    case 'settings':
      return <Settings className="size-4 shrink-0" aria-hidden="true" />;
  }
}

export function MobileHeader() {
  const location = useLocation();
  const drawerOpen = useUiStore((state) => state.mobileDrawerOpen);
  const setDrawerOpen = useUiStore((state) => state.setMobileDrawerOpen);
  const setQuickModalOpen = useUiStore((state) => state.setQuickModalOpen);
  const theme = useAppearanceStore((state) => state.resolvedTheme);
  const toggleTheme = useAppearanceStore((state) => state.toggleResolvedTheme);

  function handleThemeToggle() {
    toggleTheme();
  }

  return (
    <header
      data-testid="mobile-header"
      className="guara-mobile-header flex items-center justify-between gap-2 border-b border-border bg-card px-3 md:hidden"
    >
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetTrigger
          aria-label="Abrir menu"
          className="guara-pressable inline-flex size-9 shrink-0 items-center justify-center rounded-md text-foreground cursor-pointer hover:bg-secondary"
        >
          <Menu className="size-5" aria-hidden="true" />
        </SheetTrigger>
        <SheetContent side="left" className="gap-4 p-4">
          <SheetHeader>
            <SheetTitle>
              <GuaraLogo size="sm" />
            </SheetTitle>
            <SheetDescription>Navegação principal do aplicativo.</SheetDescription>
          </SheetHeader>

          <ExamSwitcherSync />

          <nav aria-label="Menu principal móvel" className="flex flex-col gap-1">
            {SIDEBAR_NAV_ITEMS.map((item) => {
              const active = isNavItemActive(item.to, location.pathname);
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setDrawerOpen(false)}
                  className={cn(
                    'guara-pressable flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium',
                    active
                      ? 'bg-accent text-accent-foreground font-semibold'
                      : 'text-foreground hover:bg-secondary',
                  )}
                >
                  {renderMobileIcon(item.icon)}
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto border-t border-border pt-3">
            <button
              type="button"
              onClick={handleThemeToggle}
              aria-label={theme === 'light' ? 'Ativar tema escuro' : 'Ativar tema claro'}
              className="guara-pressable flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground"
            >
              {theme === 'light' ? (
                <Moon className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <Sun className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span>{theme === 'light' ? 'Tema escuro' : 'Tema claro'}</span>
            </button>
          </div>
        </SheetContent>
      </Sheet>

      <Link to="/hoje" aria-label="Ir para Hoje" className="inline-flex min-w-0 items-center">
        <GuaraLogo size="sm" />
      </Link>

      <div className="flex shrink-0 items-center gap-1">
        <FocusFooterChip placement="mobile" />
        <button
          type="button"
          aria-label="Abrir busca rápida"
          onClick={() => setQuickModalOpen(true)}
          className="guara-pressable inline-flex size-9 shrink-0 items-center justify-center rounded-md text-foreground cursor-pointer hover:bg-secondary"
        >
          <Search className="size-5" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

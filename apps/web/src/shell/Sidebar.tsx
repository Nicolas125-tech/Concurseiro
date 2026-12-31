import { Link, useLocation } from '@tanstack/react-router';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Globe2,
  Home,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Settings,
  Sun,
  Timer,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { GuaraLogo, cn } from '@guara/design-system';
import { SIDEBAR_NAV_ITEMS, type SidebarNavItem } from '../lib/routes-catalog';
import {
  ACTIVE_EXAM_SETTING_KEY,
  DEFAULT_EXAM_OPTIONS,
  getAppSetting,
  listExamProfiles,
  setAppSetting,
  storageAdapter,
  type ExamOption,
} from '../lib/storage-client';
import { useAppearanceStore } from '../stores/appearance.store';
import { useUiStore } from '../stores/ui.store';
import { ActivityPopover } from './ActivityPopover';

function renderNavIcon(icon: SidebarNavItem['icon']) {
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

export function isNavItemActive(itemTo: string, pathname: string): boolean {
  if (itemTo === '/hoje') {
    return pathname === '/hoje' || pathname === '/';
  }
  if (itemTo === '/config/perfil') {
    return pathname.startsWith('/config');
  }
  return pathname === itemTo || pathname.startsWith(`${itemTo}/`);
}

export function Sidebar() {
  const location = useLocation();
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);
  const setQuickModalOpen = useUiStore((state) => state.setQuickModalOpen);
  const activeTimerRunning = useUiStore((state) => state.activeTimerRunning);
  const accountId = useUiStore((state) => state.activeAccountId);

  const theme = useAppearanceStore((state) => state.resolvedTheme);
  const toggleTheme = useAppearanceStore((state) => state.toggleResolvedTheme);
  const [examOptions, setExamOptions] = useState<readonly ExamOption[]>(DEFAULT_EXAM_OPTIONS);
  const [selectedExam, setSelectedExam] = useState<string>('geral');

  useEffect(() => {
    let active = true;
    void Promise.all([
      getAppSetting(storageAdapter, accountId, ACTIVE_EXAM_SETTING_KEY),
      listExamProfiles(storageAdapter, accountId),
    ]).then(([saved, profiles]) => {
      if (!active) {
        return;
      }
      const activeProfiles = profiles
        .filter((profile) => profile.status === 'active')
        .map((profile) => ({ id: profile.id, label: profile.name }));
      const options = activeProfiles.length > 0 ? activeProfiles : DEFAULT_EXAM_OPTIONS;
      setExamOptions(options);
      if (saved && options.some((option) => option.id === saved)) {
        setSelectedExam(saved);
      } else {
        setSelectedExam(options[0]?.id ?? 'geral');
      }
    });
    return () => {
      active = false;
    };
  }, [accountId, location.pathname]);

  function handleThemeToggle() {
    toggleTheme();
  }

  function handleExamChange(nextExamId: string) {
    setSelectedExam(nextExamId);
    void setAppSetting(storageAdapter, accountId, ACTIVE_EXAM_SETTING_KEY, nextExamId);
  }

  return (
    <aside
      aria-label="Barra lateral"
      data-testid="desktop-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      className="guara-sidebar hidden min-h-screen flex-col justify-between border-r border-border bg-card p-3 md:flex"
    >
      <div className="flex flex-col gap-4">
        <div
          className={cn(
            'flex items-center px-1 py-1',
            collapsed ? 'justify-center' : 'justify-between',
          )}
        >
          <Link
            to="/hoje"
            aria-label="Ir para Hoje"
            className="inline-flex min-w-0 items-center rounded-md"
          >
            <GuaraLogo size="sm" showWordmark={!collapsed} />
          </Link>
        </div>

        {!collapsed ? (
          <div className="flex flex-col gap-1">
            <label
              htmlFor="guara-exam-selector"
              className="px-1 text-xs font-semibold text-muted-foreground"
            >
              Concurso ativo
            </label>
            <select
              id="guara-exam-selector"
              aria-label="Selecionar concurso ativo"
              value={selectedExam}
              onChange={(event) => handleExamChange(event.target.value)}
              className="guara-native-select min-h-9 w-full px-2.5 text-sm font-medium"
            >
              {examOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <nav aria-label="Menu principal" className="flex flex-col gap-1">
          {SIDEBAR_NAV_ITEMS.map((item) => {
            const active = isNavItemActive(item.to, location.pathname);
            return (
              <Link
                key={item.id}
                to={item.to}
                aria-label={collapsed ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? `${item.label} (${item.shortcut})` : undefined}
                className={cn(
                  'guara-pressable flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium',
                  active
                    ? 'bg-accent text-accent-foreground font-semibold'
                    : 'text-foreground hover:bg-secondary',
                  collapsed && 'justify-center px-0',
                )}
              >
                {renderNavIcon(item.icon)}
                {!collapsed ? (
                  <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <span className="truncate">{item.label}</span>
                    <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                      {item.shortcut}
                    </kbd>
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-1 border-t border-border pt-3">
        <button
          type="button"
          onClick={() => setQuickModalOpen(true)}
          aria-label={collapsed ? 'Busca rápida' : undefined}
          title={collapsed ? 'Busca rápida (Ctrl+K)' : undefined}
          className={cn(
            'guara-pressable flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          {!collapsed ? (
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span className="truncate">Ação rápida</span>
              <span className="font-mono text-xs">Ctrl+K</span>
            </span>
          ) : null}
        </button>

        <Link
          to="/estudar/questoes/sessao"
          aria-label={collapsed ? 'Abrir foco' : undefined}
          className={cn(
            'guara-pressable flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm',
            activeTimerRunning
              ? 'bg-accent text-accent-foreground font-semibold'
              : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
        >
          <Timer className="size-4 shrink-0" aria-hidden="true" />
          {!collapsed ? (
            <span className="truncate">
              {activeTimerRunning ? 'Foco ativo' : 'Modo foco'}
            </span>
          ) : null}
        </Link>

        <ActivityPopover collapsed={collapsed} />

        <button
          type="button"
          onClick={handleThemeToggle}
          aria-label={
            theme === 'light' ? 'Ativar tema escuro' : 'Ativar tema claro'
          }
          className={cn(
            'guara-pressable flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
        >
          {theme === 'light' ? (
            <Moon className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <Sun className="size-4 shrink-0" aria-hidden="true" />
          )}
          {!collapsed ? (
            <span className="truncate">
              {theme === 'light' ? 'Tema escuro' : 'Tema claro'}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          data-testid="sidebar-collapse-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
          onClick={toggleSidebar}
          className={cn(
            'guara-pressable flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="size-4 shrink-0" aria-hidden="true" />
          )}
          {!collapsed ? <span className="truncate">Recolher</span> : null}
        </button>
      </div>
    </aside>
  );
}

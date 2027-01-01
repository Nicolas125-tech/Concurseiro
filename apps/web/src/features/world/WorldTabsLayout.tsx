import { Link } from '@tanstack/react-router';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@guara/design-system';

export type WorldTabId = 'radar' | 'news' | 'my-exams';

interface WorldTabItem {
  readonly id: WorldTabId;
  readonly label: string;
  readonly to: '/mundo' | '/mundo/atualidades' | '/mundo/minhas-provas';
  readonly elementId: string;
}

const WORLD_TABS: readonly WorldTabItem[] = [
  {
    id: 'radar',
    label: 'Radar de Concursos',
    to: '/mundo',
    elementId: 'world-tab-radar',
  },
  {
    id: 'news',
    label: 'Atualidades',
    to: '/mundo/atualidades',
    elementId: 'world-tab-news',
  },
  {
    id: 'my-exams',
    label: 'Minhas Provas',
    to: '/mundo/minhas-provas',
    elementId: 'world-tab-my-exams',
  },
];

export interface WorldTabsLayoutProps {
  readonly activeTab: WorldTabId;
  readonly subtitle?: string | undefined;
  readonly children: ReactNode;
}

export function WorldTabsLayout({ activeTab, subtitle, children }: WorldTabsLayoutProps) {
  const tabRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const activeTabMeta = WORLD_TABS.find((tab) => tab.id === activeTab) ?? WORLD_TABS[0]!;

  function handleTabKeyDown(event: KeyboardEvent<HTMLAnchorElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % WORLD_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + WORLD_TABS.length) % WORLD_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = WORLD_TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
          Mundo
        </h1>
        {subtitle ? (
          <p className="prose-measure text-sm text-muted-foreground">{subtitle}</p>
        ) : null}
      </header>

      <div
        role="tablist"
        aria-label="Áreas de Mundo"
        className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-border"
      >
        {WORLD_TABS.map((tab, index) => {
          const isSelected = tab.id === activeTab;
          return (
            <Link
              key={tab.id}
              id={tab.elementId}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              to={tab.to}
              role="tab"
              aria-selected={isSelected}
              aria-controls="world-tabpanel"
              aria-current={isSelected ? 'page' : undefined}
              tabIndex={isSelected ? 0 : -1}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                'guara-pressable -mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-1 text-sm',
                isSelected
                  ? 'border-primary font-semibold text-foreground'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>

      <section
        id="world-tabpanel"
        role="tabpanel"
        aria-labelledby={activeTabMeta.elementId}
        className="min-w-0"
      >
        {children}
      </section>
    </div>
  );
}

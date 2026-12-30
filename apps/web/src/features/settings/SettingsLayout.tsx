import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { cn } from '@guara/design-system';
import { SETTINGS_CATEGORIES } from '../../lib/routes-catalog';

export function SettingsLayout() {
  const location = useLocation();

  return (
    <div className="guara-page flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-4">
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
          Configurações
        </h1>
        <p className="text-sm text-muted-foreground">
          Organize preferências da conta, estudo, aparência e dados locais.
        </p>
      </div>

      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <nav
          aria-label="Categorias de configurações"
          className="guara-settings-nav flex flex-col divide-y divide-border rounded-lg border border-border bg-card p-1 md:divide-y-0 md:gap-0.5"
        >
          {SETTINGS_CATEGORIES.map((category) => {
            const active = location.pathname === category.path;
            return (
              <Link
                key={category.id}
                to={category.path}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'guara-pressable flex min-h-10 items-center justify-between gap-2 rounded-md px-3 text-sm font-medium',
                  active
                    ? 'bg-accent text-accent-foreground font-semibold'
                    : 'text-foreground hover:bg-secondary',
                )}
              >
                <span className="truncate">{category.label}</span>
              </Link>
            );
          })}
        </nav>

        <section className="min-w-0 flex-1 rounded-lg border border-border bg-card p-5 sm:p-6">
          <Outlet />
        </section>
      </div>
    </div>
  );
}

export default SettingsLayout;

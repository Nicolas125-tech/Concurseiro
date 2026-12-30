import { Link } from '@tanstack/react-router';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import type { RouteMeta } from '../../lib/routes-catalog';

export interface RoutePlaceholderProps {
  readonly route: RouteMeta;
}

export function RoutePlaceholder({ route }: RoutePlaceholderProps) {
  if (route.zen) {
    return (
      <div className="guara-page-narrow flex flex-col items-center gap-6 py-12 text-center">
        <GuaraMascot
          state="focus"
          alt="Lobo-guará em postura de atenção para sessão focada."
          size="md"
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            {route.title}
          </h1>
          <p className="prose-measure text-base text-muted-foreground">
            {route.description}
          </p>
        </div>
        <p className="max-w-md rounded-md border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          Use o cronômetro único no topo para controlar o tempo desta sessão. Para encerrar o modo
          foco, clique em Sair.
        </p>
      </div>
    );
  }

  return (
    <div className="guara-page flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {route.group}
        </span>
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
          {route.title}
        </h1>
        <p className="prose-measure text-base text-muted-foreground">
          {route.description}
        </p>
      </div>

      <section className="flex flex-col items-start gap-5 rounded-xl border border-border bg-card p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-3">
          <p className="prose-measure text-sm text-foreground">
            {route.path === '/hoje'
              ? 'Modo local pronto neste dispositivo. Pressione Ctrl+K para buscar qualquer tela ou lançar uma sessão em 1 linha, como 30 22 adm cebraspe.'
              : 'Esta área já está organizada na navegação e pronta para receber os próximos dados locais.'}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {route.primaryCta ? (
              <Link
                to={route.primaryCta.to}
                className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
              >
                {route.primaryCta.label}
              </Link>
            ) : null}
            {route.secondaryCta ? (
              <Link
                to={route.secondaryCta.to}
                className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
              >
                {route.secondaryCta.label}
              </Link>
            ) : null}
          </div>
        </div>

        <GuaraMascot
          state={route.path === '/hoje' ? 'welcome' : 'empty'}
          alt={
            route.path === '/hoje'
              ? 'Lobo-guará em postura serena pronto para iniciar o dia.'
              : 'Lobo-guará em repouso aguardando novos registros.'
          }
          size="md"
        />
      </section>
    </div>
  );
}

import { Link } from '@tanstack/react-router';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import { WorldTabsLayout } from './WorldTabsLayout';

export function NewsPlaceholderPage() {
  return (
    <WorldTabsLayout
      activeTab="news"
      subtitle="Resumos curtos conectados às matérias do seu edital."
    >
      <div className="flex flex-col items-center gap-5 py-10 text-center">
        <GuaraMascot
          state="empty"
          alt="Lobo-guará em repouso aguardando resumos de atualidades."
          size="md"
        />
        <div className="flex flex-col gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
            Atualidades
          </h2>
          <p className="prose-measure text-sm text-muted-foreground">
            As atualidades ligadas ao seu edital aparecerão aqui para revisão rápida.
          </p>
        </div>
        <Link
          to="/mundo/minhas-provas"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Ir para Minhas Provas
        </Link>
      </div>
    </WorldTabsLayout>
  );
}

export default NewsPlaceholderPage;

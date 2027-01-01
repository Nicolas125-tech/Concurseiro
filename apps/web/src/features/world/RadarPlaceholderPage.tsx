import { Link } from '@tanstack/react-router';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import { WorldTabsLayout } from './WorldTabsLayout';

export function RadarPlaceholderPage() {
  return (
    <WorldTabsLayout
      activeTab="radar"
      subtitle="Acompanhe editais e oportunidades filtrados pela sua área."
    >
      <div className="flex flex-col items-center gap-5 py-10 text-center">
        <GuaraMascot
          state="empty"
          alt="Lobo-guará em repouso aguardando oportunidades do radar."
          size="md"
        />
        <div className="flex flex-col gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
            Radar de Concursos
          </h2>
          <p className="prose-measure text-sm text-muted-foreground">
            O Radar de Concursos aparecerá aqui com editais filtrados pela sua área.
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

export default RadarPlaceholderPage;

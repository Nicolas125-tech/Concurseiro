import { Link } from '@tanstack/react-router';
import { Trash2 } from 'lucide-react';
import { buttonVariants, cn } from '@guara/design-system';
import type { SettingsCategoryMeta } from '../../lib/routes-catalog';

export interface SettingsCategoryPageProps {
  readonly category: SettingsCategoryMeta;
}

export function SettingsCategoryPage({ category }: SettingsCategoryPageProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          {category.label}
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          {category.description}
        </p>
      </div>
      {category.id === 'C-02' ? (
        <section aria-labelledby="titulo-seguranca-local" className="flex flex-col gap-3">
          <h3
            id="titulo-seguranca-local"
            className="font-display text-lg font-bold tracking-tight text-destructive"
          >
            Apagar dados locais
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Exclua todos os registros, concursos e preferências salvos neste navegador.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/conta/excluir"
              className={cn(
                buttonVariants({ variant: 'outline', size: 'md' }),
                'text-destructive',
              )}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Apagar dados locais
            </Link>
          </div>
        </section>
      ) : (
        <p className="prose-measure text-sm text-foreground">
          Os controles desta categoria serão carregados aqui sem sair do menu lateral.
        </p>
      )}
    </div>
  );
}

export default SettingsCategoryPage;

import type { SettingsCategoryMeta } from '../../lib/routes-catalog';

export interface SettingsCategoryPageProps {
  readonly category: SettingsCategoryMeta;
}

export function SettingsCategoryPage({ category }: SettingsCategoryPageProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          {category.label}
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          {category.description}
        </p>
      </div>
      <p className="prose-measure text-sm text-foreground">
        Os controles desta categoria serão carregados aqui sem sair do menu lateral.
      </p>
    </div>
  );
}

export default SettingsCategoryPage;

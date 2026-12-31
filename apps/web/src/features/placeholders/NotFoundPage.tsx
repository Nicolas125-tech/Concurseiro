import { Link } from '@tanstack/react-router';
import { GuaraLogo, GuaraMascot, buttonVariants, cn } from '@guara/design-system';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3 sm:px-6">
        <Link to="/hoje" aria-label="Ir para Hoje" className="inline-flex items-center">
          <GuaraLogo size="sm" />
        </Link>
      </header>
      <main
        id="conteudo-principal"
        tabIndex={-1}
        className="flex flex-1 items-center justify-center px-4 py-10"
      >
        <section className="flex w-full max-w-lg flex-col items-center gap-5 rounded-xl border border-border bg-card p-8 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso indicando página não encontrada."
            size="md"
          />
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              Página não encontrada
            </h1>
            <p className="prose-measure text-sm text-muted-foreground">
              Este endereço não existe ou foi movido. Volte para a tela inicial para continuar.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link to="/hoje" className={cn(buttonVariants({ variant: 'default', size: 'md' }))}>
              Ir para Hoje
            </Link>
            <Link
              to="/acesso"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Voltar para boas-vindas
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}

export function SettingsNotFoundPage() {
  return (
    <div className="flex flex-col items-start gap-4">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Categoria não encontrada
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          A seção solicitada não está disponível. Escolha uma categoria no menu lateral.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/config/aparencia"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Abrir Aparência e acessibilidade
        </Link>
        <Link
          to="/config/perfil"
          className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
        >
          Voltar para Perfil
        </Link>
      </div>
    </div>
  );
}

export function RouteErrorFallback({ reset }: { readonly reset?: () => void }) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3 sm:px-6">
        <GuaraLogo size="sm" />
      </header>
      <main
        id="conteudo-principal"
        tabIndex={-1}
        className="flex flex-1 items-center justify-center px-4 py-10"
      >
        <section
          role="alert"
          className="flex w-full max-w-lg flex-col items-center gap-4 rounded-xl border border-destructive-border bg-card p-8 text-center"
        >
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Algo deu errado nesta tela
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            Não foi possível exibir o conteúdo agora. Tente recarregar ou volte para Hoje.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => (reset ? reset() : window.location.reload())}
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Tentar novamente
            </button>
            <Link
              to="/hoje"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Ir para Hoje
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}

import { Link } from '@tanstack/react-router';
import { GuaraLogo, GuaraMascot, buttonVariants, cn } from '@guara/design-system';

export function AccountClosedPage() {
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
        <section className="flex w-full max-w-lg flex-col items-center gap-5 rounded-xl border border-border bg-card p-8 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso confirmando que os dados locais foram apagados."
            size="md"
          />
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              Dados locais apagados
            </h1>
            <p className="prose-measure text-sm text-muted-foreground">
              Todos os registros locais e preferências de aparência foram removidos deste
              navegador. Você pode começar novamente quando quiser.
            </p>
          </div>
          <Link to="/acesso" className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}>
            Voltar para boas-vindas
          </Link>
        </section>
      </main>
    </div>
  );
}

export default AccountClosedPage;

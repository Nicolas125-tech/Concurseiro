import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  GuaraLogo,
  GuaraMascot,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { getOnboardingStatus } from '../../lib/onboarding-client';
import { setLocalModeAccepted, storageAdapter } from '../../lib/storage-client';
import { useAppearanceStore } from '../../stores/appearance.store';
import { useUiStore } from '../../stores/ui.store';

export function WelcomeAccessPage() {
  const navigate = useNavigate();
  const accountId = useUiStore((state) => state.activeAccountId);
  const theme = useAppearanceStore((state) => state.resolvedTheme);
  const toggleTheme = useAppearanceStore((state) => state.toggleResolvedTheme);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function handleToggleTheme() {
    toggleTheme();
  }

  async function handleContinueLocal() {
    setErrorMessage(null);
    setIsSaving(true);
    try {
      await setLocalModeAccepted(true, storageAdapter, accountId);
      const status = await getOnboardingStatus(storageAdapter, accountId);
      const target =
        status?.completed || status?.skipped ? '/hoje' : '/inicio-guiado/concurso';
      await navigate({ to: target, replace: true });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível ativar o modo local neste navegador.',
      );
      setIsSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-4 border-b border-border bg-card px-4 py-3 sm:px-6">
        <GuaraLogo size="md" />
        <button
          type="button"
          onClick={handleToggleTheme}
          aria-label={theme === 'light' ? 'Ativar tema escuro' : 'Ativar tema claro'}
          className="guara-pressable inline-flex size-10 items-center justify-center rounded-md border border-border bg-background text-foreground cursor-pointer hover:bg-secondary"
        >
          {theme === 'light' ? (
            <Moon className="size-4" aria-hidden="true" />
          ) : (
            <Sun className="size-4" aria-hidden="true" />
          )}
        </button>
      </header>

      <main
        id="conteudo-principal"
        tabIndex={-1}
        className="flex flex-1 items-center justify-center px-4 py-8"
      >
        <section className="grid w-full max-w-4xl grid-cols-1 items-center gap-8 rounded-xl border border-border bg-card p-6 sm:p-10 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-foreground">
                Comece seus estudos no seu ritmo
              </h1>
              <p className="prose-measure text-base text-muted-foreground">
                Use todos os recursos locais agora mesmo, sem criar conta. Quando quiser
                sincronizar entre dispositivos, você pode conectar uma conta.
              </p>
            </div>

            {errorMessage ? (
              <p role="alert" className="text-sm font-medium text-destructive">
                {errorMessage}
              </p>
            ) : null}

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Button
                variant="default"
                size="lg"
                disabled={isSaving}
                onClick={handleContinueLocal}
              >
                {isSaving ? 'Abrindo…' : 'Continuar sem conta no modo local'}
                <ArrowRight data-icon="inline-end" className="size-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              <Link
                to="/acesso/entrar"
                className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
              >
                Entrar
              </Link>
              <Link
                to="/acesso/criar-conta"
                className={cn(buttonVariants({ variant: 'ghost', size: 'md' }))}
              >
                Criar conta
              </Link>
            </div>
          </div>

          <div className="flex justify-center">
            <GuaraMascot
              state="welcome"
              alt="Lobo-guará sereno representando o início dos estudos no Guará."
              size="lg"
            />
          </div>
        </section>
      </main>
    </div>
  );
}

export default WelcomeAccessPage;

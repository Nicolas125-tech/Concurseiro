import { Moon, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { GuaraLogo, GuaraMascot } from '@guara/design-system';
import { useAppearanceStore } from '../../stores/appearance.store';

export interface OnboardingShellProps {
  readonly step: 1 | 2 | 3;
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}

const TOTAL_STEPS = 3;

export function OnboardingShell({
  step,
  title,
  description,
  children,
}: OnboardingShellProps) {
  const theme = useAppearanceStore((state) => state.resolvedTheme);
  const toggleTheme = useAppearanceStore((state) => state.toggleResolvedTheme);
  const progressRatio = step / TOTAL_STEPS;

  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <a href="#conteudo-principal" className="guara-skip-link">
        Pular para o conteúdo principal
      </a>

      <main
        id="conteudo-principal"
        tabIndex={-1}
        className="flex flex-1 flex-col items-center justify-center px-4 py-6 sm:px-6 sm:py-10 focus:outline-none"
      >
        <div className="flex w-full max-w-3xl flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <GuaraLogo size="sm" />
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-semibold tabular text-muted-foreground">
                Passo {step} de {TOTAL_STEPS}
              </span>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'light' ? 'Ativar tema escuro' : 'Ativar tema claro'}
                className="guara-pressable inline-flex size-9 items-center justify-center rounded-md border border-border bg-card text-foreground cursor-pointer hover:bg-secondary"
              >
                {theme === 'light' ? (
                  <Moon className="size-4" aria-hidden="true" />
                ) : (
                  <Sun className="size-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Progresso da configuração inicial"
            aria-valuemin={1}
            aria-valuemax={TOTAL_STEPS}
            aria-valuenow={step}
            aria-valuetext={`Passo ${step} de ${TOTAL_STEPS}`}
            className="guara-progress-track w-full"
          >
            <div
              className="guara-progress-fill guara-onboarding-progress-fill"
              style={{ transform: `scaleX(${progressRatio})` }}
            />
          </div>

          <section className="flex flex-col gap-6 rounded-xl border border-border bg-card p-5 sm:p-8">
            <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <h1 className="font-display text-2xl font-bold leading-tight tracking-tight text-foreground sm:text-3xl">
                  {title}
                </h1>
                <p className="prose-measure text-sm text-muted-foreground sm:text-base">
                  {description}
                </p>
              </div>
              <div className="shrink-0">
                <GuaraMascot
                  state="welcome"
                  alt="Lobo-guará sereno dando as boas-vindas ao início dos estudos no Guará."
                  size="sm"
                />
              </div>
            </div>

            {children}
          </section>
        </div>
      </main>
    </div>
  );
}

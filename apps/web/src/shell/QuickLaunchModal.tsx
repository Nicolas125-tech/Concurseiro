import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, CheckCircle2, Search, X } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { parseQuickLog } from '@guara/core';
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  Input,
} from '@guara/design-system';
import { gamificationQueryKeys } from '../lib/gamification-xp-emitter';
import { filterQuickLaunchRoutes, resolveQuickLaunchPath } from '../lib/routes-catalog';
import { recordQuickLog, storageAdapter, type QuickLogSavedSummary } from '../lib/storage-client';
import { useUiStore } from '../stores/ui.store';

function looksLikeQuickLog(input: string): boolean {
  return /^\s*-?\d/.test(input);
}

export function QuickLaunchModal() {
  const open = useUiStore((state) => state.quickModalOpen);
  const setOpen = useUiStore((state) => state.setQuickModalOpen);
  const accountId = useUiStore((state) => state.activeAccountId);
  const pushToast = useUiStore((state) => state.pushToast);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [query, setQuery] = useState('');
  const [savedSummary, setSavedSummary] = useState<QuickLogSavedSummary | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingLockRef = useRef(false);

  const isQuickLogMode = looksLikeQuickLog(query);
  const quickLogParse = useMemo(
    () => (isQuickLogMode ? parseQuickLog(query) : null),
    [isQuickLogMode, query],
  );
  const matchingRoutes = useMemo(
    () => (isQuickLogMode ? [] : filterQuickLaunchRoutes(query)),
    [isQuickLogMode, query],
  );

  function resetFeedback() {
    setSavedSummary(null);
    setSubmitError(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setQuery('');
      resetFeedback();
      setIsSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetFeedback();

    if (isQuickLogMode) {
      const parsed = parseQuickLog(query);
      if (!parsed.ok) {
        setSubmitError(parsed.error);
        return;
      }

      if (savingLockRef.current) {
        return;
      }
      savingLockRef.current = true;
      setIsSaving(true);
      try {
        const summary = await recordQuickLog(parsed.value, storageAdapter, accountId);
        setSavedSummary(summary);
        setQuery('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['activities', accountId] }),
          queryClient.invalidateQueries({ queryKey: gamificationQueryKeys.all(accountId) }),
        ]);
        const boardSuffix = summary.parsed.board ? ` (${summary.parsed.board})` : '';
        pushToast({
          tone: 'success',
          text: `Registrado: ${summary.parsed.correctQuestions}/${summary.parsed.totalQuestions} em ${summary.parsed.subjectQuery}${boardSuffix}.`,
        });
      } catch (error) {
        setSubmitError(
          error instanceof Error
            ? error.message
            : 'Não foi possível registrar a sessão neste momento.',
        );
      } finally {
        savingLockRef.current = false;
        setIsSaving(false);
      }
      return;
    }

    const firstRoute = matchingRoutes[0];
    if (firstRoute) {
      handleOpenChange(false);
      void navigate({ to: resolveQuickLaunchPath(firstRoute.path) });
    }
  }

  function handleGoToRoute(pathTemplate: string) {
    handleOpenChange(false);
    void navigate({ to: resolveQuickLaunchPath(pathTemplate) });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPortal>
        <DialogBackdrop className="modal-instant-backdrop fixed inset-0 bg-foreground/40 backdrop-blur-xs" />
        <DialogPopup
          aria-label="Busca e lançamento rápido"
          className="modal-instant guara-modal-shadow guara-overlay-scroll fixed left-1/2 top-16 flex max-h-[80vh] w-[min(92vw,36rem)] -translate-x-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-border bg-card p-5 text-card-foreground"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <DialogTitle className="font-display text-lg font-bold tracking-tight text-foreground">
                Ação rápida
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Busque uma tela ou registre em 1 linha: Ex.: 30 22 adm cebraspe
              </DialogDescription>
            </div>
            <DialogClose
              aria-label="Fechar ação rápida"
              className="guara-pressable inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="guara-quick-launch-input" className="sr-only">
                Buscar tela ou lançar sessão rápida
              </label>
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="guara-quick-launch-input"
                  name="quickLaunch"
                  type="text"
                  autoComplete="off"
                  autoFocus
                  spellCheck={false}
                  value={query}
                  placeholder="Ir para tela ou digitar 30 22 adm cebraspe…"
                  onChange={(event) => {
                    setQuery(event.target.value);
                    if (savedSummary) {
                      setSavedSummary(null);
                    }
                    if (submitError) {
                      setSubmitError(null);
                    }
                  }}
                  className="pl-9"
                />
              </div>
              {isQuickLogMode ? (
                <Button type="submit" disabled={isSaving}>
                  {isSaving ? 'Salvando…' : 'Registrar'}
                </Button>
              ) : null}
            </div>

            <div aria-live="polite" className="flex flex-col gap-2">
              {savedSummary ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-success-border bg-success-soft px-3.5 py-2.5 text-sm text-success"
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium">
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    <span className="break-words">
                      Sessão registrada: {savedSummary.parsed.correctQuestions}/
                      {savedSummary.parsed.totalQuestions} em {savedSummary.parsed.subjectQuery}
                      {savedSummary.parsed.board ? ` (${savedSummary.parsed.board})` : ''} · +
                      {savedSummary.xpPoints} XP
                    </span>
                  </span>
                  <span className="text-xs font-semibold">Esc para fechar</span>
                </div>
              ) : null}

              {submitError ? (
                <p role="alert" className="text-sm font-medium text-destructive">
                  {submitError}
                </p>
              ) : null}

              {isQuickLogMode && quickLogParse ? (
                quickLogParse.ok ? (
                  <p className="rounded-md border border-border bg-secondary px-3 py-2 text-xs text-foreground">
                    Pronto para salvar:{' '}
                    <span className="font-mono font-semibold tabular">
                      {quickLogParse.value.correctQuestions}/{quickLogParse.value.totalQuestions}
                    </span>{' '}
                    em <strong>{quickLogParse.value.subjectQuery}</strong>
                    {quickLogParse.value.board ? ` · banca ${quickLogParse.value.board}` : ''}.
                    Pressione Enter para registrar.
                  </p>
                ) : (
                  <p className="text-xs text-destructive">{quickLogParse.error}</p>
                )
              ) : null}
            </div>
          </form>

          {!isQuickLogMode ? (
            matchingRoutes.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                Nenhuma tela encontrada para “{query.trim()}”. Tente outro nome ou use 30 22 adm cebraspe.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border" aria-label="Telas encontradas">
                {matchingRoutes.map((route) => (
                  <li key={route.id}>
                    <button
                      type="button"
                      onClick={() => handleGoToRoute(route.path)}
                      className="guara-pressable flex w-full items-center justify-between gap-3 px-2 py-2.5 text-left cursor-pointer hover:bg-secondary"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {route.title}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {route.group}
                        </span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </DialogPopup>
      </DialogPortal>
    </Dialog>
  );
}

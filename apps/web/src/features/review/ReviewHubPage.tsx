import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, BookMarked, Layers, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { DueFlashcardsQueuePort } from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Badge, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  CRYPTO_ERROR_NOTEBOOK_ID_GEN,
  SYSTEM_ERROR_NOTEBOOK_CLOCK,
  consumePendingMockExamInbox,
  errorNotebookQueryKeys,
  fetchUnifiedReviewQueueData,
} from '../../lib/error-notebook-client';
import { createDefaultDueFlashcardsQueuePort } from '../../lib/flashcards-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';

export interface ReviewHubPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly dueFlashcardsPort?: DueFlashcardsQueuePort;
}

export function ReviewHubPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_ERROR_NOTEBOOK_CLOCK,
  idGenerator = CRYPTO_ERROR_NOTEBOOK_ID_GEN,
  dueFlashcardsPort,
}: ReviewHubPageProps) {
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;
  const [inboxNotice, setInboxNotice] = useState<string | null>(null);

  const { data: profiles = [] } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });
  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);
  const resolvedDueFlashcardsPort = useMemo(
    () => dueFlashcardsPort ?? createDefaultDueFlashcardsQueuePort(storage, clock),
    [dueFlashcardsPort, storage, clock],
  );

  useEffect(() => {
    if (!activeExamId) {
      return undefined;
    }
    let active = true;
    void consumePendingMockExamInbox({
      storage,
      clock,
      idGenerator,
      accountId,
      examProfileId: activeExamId,
    })
      .then((res) => {
        if (!active || res.importedCount === 0) return;
        setInboxNotice(
          `${res.importedCount} ${
            res.importedCount === 1
              ? 'erro do simulado adicionado'
              : 'erros do simulado adicionados'
          } ao seu Caderno de Erros.`,
        );
        void queryClient.invalidateQueries({
          queryKey: errorNotebookQueryKeys.all(accountId),
        });
      })
      .catch(() => {
        // Ignora falha transitória ao ler fila pendente.
      });
    return () => {
      active = false;
    };
  }, [activeExamId, storage, clock, idGenerator, accountId, queryClient]);

  const { data, isLoading } = useQuery({
    queryKey: errorNotebookQueryKeys.unifiedQueue(accountId, activeExamId),
    queryFn: () =>
      fetchUnifiedReviewQueueData({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
        dueFlashcardsPort: resolvedDueFlashcardsPort,
      }),
  });

  const totalDue = data ? data.items.length : 0;
  const dueErrors = data?.dueErrorsCount ?? 0;
  const dueFlashcards = data?.dueFlashcardsCount ?? 0;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Revisar
          </h1>
          <p className="text-sm text-muted-foreground tabular">
            {totalDue === 0
              ? 'Tudo em dia hoje'
              : `${totalDue} ${totalDue === 1 ? 'item vencido hoje' : 'itens vencidos hoje'}`}
          </p>
        </div>
      </header>

      {inboxNotice ? (
        <p role="status" className="border-l-2 border-success pl-3 text-sm font-medium text-foreground">
          {inboxNotice}
        </p>
      ) : null}

      {data?.flashcardsReadFailed && data.flashcardsError ? (
        <p
          role="status"
          className="border-l-2 border-warning pl-3 text-sm text-muted-foreground"
        >
          {data.flashcardsError}
        </p>
      ) : null}

      {data && data.corruptedCount > 0 ? (
        <p
          role="status"
          className="border-l-2 border-warning pl-3 text-sm text-muted-foreground"
        >
          {data.corruptedCount}{' '}
          {data.corruptedCount === 1
            ? 'registro com formato inválido foi ignorado'
            : 'registros com formato inválido foram ignorados'}{' '}
          para manter sua fila acessível.
        </p>
      ) : null}

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando revisões de hoje…
        </p>
      ) : totalDue === 0 ? (
        <section
          data-testid="review-hub-empty"
          className="flex flex-col items-center gap-4 border-b border-border pb-10 pt-4 text-center"
        >
          <GuaraMascot
            state="empty"
            size="md"
            alt="Lobo-guará descansando com todas as revisões concluídas."
          />
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-xl font-bold text-foreground">
              Tudo revisado hoje
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Nenhum erro ou flashcard venceu até hoje. Registre um erro para iniciar o ciclo 1, 3 e 7 dias ou siga estudando.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/revisar/erros"
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Registrar erro
            </Link>
            <Link
              to="/estudar"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Ir para Estudar
            </Link>
          </div>
        </section>
      ) : (
        <section
          aria-label="Revisões de hoje"
          className="flex flex-col gap-4 border-b border-border pb-8 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 flex-col gap-2">
            <h2 className="font-display text-xl font-bold text-foreground">
              Revisões de hoje
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground tabular">
              <span>
                <strong className="font-mono text-foreground">{dueErrors}</strong>{' '}
                {dueErrors === 1 ? 'erro no ciclo 1/3/7d' : 'erros no ciclo 1/3/7d'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-mono text-foreground">{dueFlashcards}</strong>{' '}
                {dueFlashcards === 1 ? 'flashcard vencido' : 'flashcards vencidos'}
              </span>
            </div>
          </div>

          <Link
            to="/revisar/sessao"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }), 'shrink-0')}
          >
            Iniciar revisão guiada
          </Link>
        </section>
      )}

      {data && data.reinforcementCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-warning pl-4">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <p className="text-sm text-foreground">
              <strong className="font-semibold">
                {data.reinforcementCount}{' '}
                {data.reinforcementCount === 1 ? 'tópico acumulou' : 'tópicos acumularam'}
              </strong>{' '}
              3 ou mais erros recentes nos últimos 14 dias.
            </p>
          </div>
          <Link
            to="/revisar/erros"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            Ver sugestões
          </Link>
        </div>
      ) : null}

      <section aria-label="Ferramentas de revisão" className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-bold text-foreground">
          Acessos diretos
        </h2>
        <ul className="flex flex-col divide-y divide-border border-y border-border">
          <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <BookMarked className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">Caderno de Erros</p>
                <p className="text-xs text-muted-foreground tabular">
                  {data
                    ? `${data.activeErrorsCount} ativos · ${dueErrors} vencidos hoje · ${data.graduatedErrorsCount} concluídos`
                    : 'Ciclo 1, 3 e 7 dias com saída após 3 acertos seguidos'}
                </p>
              </div>
            </div>
            <Link
              to="/revisar/erros"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'w-fit gap-1.5')}
            >
              <span>Abrir</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </li>

          <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <Layers className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex items-center gap-2">
                <div>
                  <p className="text-sm font-semibold text-foreground">Baralhos de Flashcards</p>
                  <p className="text-xs text-muted-foreground tabular">
                    {dueFlashcards === 0
                      ? 'Nenhum cartão vencido hoje'
                      : `${dueFlashcards} ${dueFlashcards === 1 ? 'cartão vencido' : 'cartões vencidos'}`}
                  </p>
                </div>
                {dueFlashcards > 0 ? <Badge variant="warning">{dueFlashcards}</Badge> : null}
              </div>
            </div>
            <Link
              to="/revisar/flashcards"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'w-fit gap-1.5')}
            >
              <span>Abrir</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </li>
        </ul>
      </section>
    </div>
  );
}

export default ReviewHubPage;

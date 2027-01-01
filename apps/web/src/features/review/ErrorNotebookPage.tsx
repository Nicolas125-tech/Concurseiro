import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import {
  CheckCircle2,
  Layers,
  Pencil,
  Plus,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { startTransition, useEffect, useMemo, useState } from 'react';
import {
  ERROR_REASONS,
  ERROR_REASON_LABELS,
  GRADUATION_CONSECUTIVE_HITS,
  getCadenceLabelDays,
  getTodayCivilDate,
  isErrorDueOnDate,
  type ErrorEntry,
  type ErrorNotebookFilterStatus,
  type ErrorReason,
  type ErrorToFlashcardPort,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  CRYPTO_ERROR_NOTEBOOK_ID_GEN,
  SYSTEM_ERROR_NOTEBOOK_CLOCK,
  consumePendingMockExamInbox,
  convertErrorToFlashcard,
  createErrorEntry,
  errorNotebookQueryKeys,
  fetchErrorNotebookCatalog,
  fetchErrorNotebookList,
  reviewErrorEntry,
  updateErrorEntry,
} from '../../lib/error-notebook-client';
import {
  createDefaultErrorToFlashcardPort,
  flashcardsQueryKeys,
} from '../../lib/flashcards-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { ErrorEntryDialog, type ErrorEntryFormValues } from './ErrorEntryDialog';

export interface ErrorNotebookPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly errorToFlashcardPort?: ErrorToFlashcardPort;
  readonly selectedIdOverride?: string | undefined;
}

function formatCivilDatePtBr(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function ErrorNotebookPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_ERROR_NOTEBOOK_CLOCK,
  idGenerator = CRYPTO_ERROR_NOTEBOOK_ID_GEN,
  errorToFlashcardPort,
  selectedIdOverride,
}: ErrorNotebookPageProps) {
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as { readonly id?: string };
  const requestedId =
    selectedIdOverride ??
    (typeof search.id === 'string' && search.id.trim().length > 0 ? search.id.trim() : null);

  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [topicFilter, setTopicFilter] = useState('all');
  const [reasonFilter, setReasonFilter] = useState<ErrorReason | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ErrorNotebookFilterStatus>('all');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<ErrorEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [feedbackById, setFeedbackById] = useState<Readonly<Record<string, string>>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const todayCivilDate = useMemo(() => getTodayCivilDate(clock), [clock]);
  const resolvedErrorToFlashcardPort = useMemo(
    () =>
      errorToFlashcardPort ??
      createDefaultErrorToFlashcardPort(storage, clock, idGenerator),
    [errorToFlashcardPort, storage, clock, idGenerator],
  );

  const { data: profiles = [] } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });
  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);

  useEffect(() => {
    if (!activeExamId) return undefined;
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
        setStatusMessage(
          `${res.importedCount} ${
            res.importedCount === 1
              ? 'erro importado do simulado'
              : 'erros importados do simulado'
          }.`,
        );
        void queryClient.invalidateQueries({
          queryKey: errorNotebookQueryKeys.all(accountId),
        });
      })
      .catch(() => {
        // Falha não bloqueia a listagem do caderno.
      });
    return () => {
      active = false;
    };
  }, [activeExamId, storage, clock, idGenerator, accountId, queryClient]);

  const { data: catalog } = useQuery({
    queryKey: errorNotebookQueryKeys.catalog(accountId),
    queryFn: () => fetchErrorNotebookCatalog(storage, accountId),
  });

  const filtersKey = `${subjectFilter}|${topicFilter}|${reasonFilter}|${statusFilter}|${searchQuery.trim()}`;
  const { data, isLoading } = useQuery({
    queryKey: errorNotebookQueryKeys.list(accountId, filtersKey),
    queryFn: () =>
      fetchErrorNotebookList({
        storage,
        clock,
        accountId,
        filters: {
          subjectId: subjectFilter,
          topicId: topicFilter,
          reason: reasonFilter,
          status: statusFilter,
          query: searchQuery,
          todayCivilDate,
        },
      }),
  });

  const availableTopics = useMemo(() => {
    const allTopics = catalog?.topics ?? [];
    if (subjectFilter === 'all') return allTopics;
    return allTopics.filter((topic) => topic.subjectId === subjectFilter);
  }, [catalog?.topics, subjectFilter]);

  const hasActiveFilters =
    subjectFilter !== 'all' ||
    topicFilter !== 'all' ||
    reasonFilter !== 'all' ||
    statusFilter !== 'all' ||
    searchQuery.trim().length > 0;

  function clearFilters() {
    startTransition(() => {
      setSearchQuery('');
      setSubjectFilter('all');
      setTopicFilter('all');
      setReasonFilter('all');
      setStatusFilter('all');
    });
  }

  async function invalidateAll() {
    await queryClient.invalidateQueries({ queryKey: errorNotebookQueryKeys.all(accountId) });
    await queryClient.invalidateQueries({ queryKey: ['daily-trail', accountId] });
  }

  async function handleDialogSubmit(values: ErrorEntryFormValues) {
    setSaving(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      if (editingEntry) {
        const result = await updateErrorEntry({
          storage,
          clock,
          accountId,
          id: editingEntry.id,
          patch: {
            subjectId: values.subjectId,
            topicId: values.topicId,
            promptSummary: values.promptSummary,
            expectedAnswerSummary: values.expectedAnswerSummary,
            reason: values.reason,
            note: values.note,
          },
        });
        if (!result.ok) {
          return result;
        }
        setStatusMessage('Registro atualizado.');
      } else {
        const result = await createErrorEntry({
          storage,
          clock,
          idGenerator,
          accountId,
          input: {
            ...(activeExamId ? { examProfileId: activeExamId } : {}),
            ...(values.questionId ? { questionId: values.questionId } : {}),
            subjectId: values.subjectId,
            topicId: values.topicId,
            promptSummary: values.promptSummary,
            ...(values.expectedAnswerSummary.trim()
              ? { expectedAnswerSummary: values.expectedAnswerSummary }
              : {}),
            reason: values.reason,
            ...(values.note.trim() ? { note: values.note } : {}),
          },
        });
        if (!result.ok) {
          return result;
        }
        setStatusMessage(
          result.duplicated
            ? 'Este erro já estava registrado no seu caderno.'
            : 'Erro registrado para revisão em 1 dia.',
        );
      }

      setEditingEntry(null);
      await invalidateAll();
      return { ok: true as const };
    } finally {
      setSaving(false);
    }
  }

  async function handleConvert(entry: ErrorEntry) {
    setActionBusyId(entry.id);
    setActionError(null);
    try {
      const result = await convertErrorToFlashcard({
        storage,
        clock,
        accountId,
        id: entry.id,
        port: resolvedErrorToFlashcardPort,
      });
      setFeedbackById((prev) => ({ ...prev, [entry.id]: result.message }));
      if (result.ok) {
        await Promise.all([
          invalidateAll(),
          queryClient.invalidateQueries({ queryKey: flashcardsQueryKeys.all(accountId) }),
        ]);
      }
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleQuickReview(entry: ErrorEntry, hit: boolean) {
    setActionBusyId(entry.id);
    setActionError(null);
    try {
      const result = await reviewErrorEntry({
        storage,
        clock,
        accountId,
        id: entry.id,
        hit,
      });
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setFeedbackById((prev) => ({
        ...prev,
        [entry.id]: result.graduatedNow
          ? 'Concluído após 3 acertos seguidos.'
          : hit
            ? `Acerto (${result.entry.consecutiveHits}/${GRADUATION_CONSECUTIVE_HITS}) · próxima em ${formatCivilDatePtBr(result.entry.nextReviewDate)}.`
            : `Reiniciado · próxima em ${formatCivilDatePtBr(result.entry.nextReviewDate)}.`,
      }));
      await invalidateAll();
    } finally {
      setActionBusyId(null);
    }
  }

  if (isLoading) {
    return (
      <div className="guara-page py-12" role="status">
        <p className="text-sm text-muted-foreground">Carregando Caderno de Erros…</p>
      </div>
    );
  }

  // Fallback limpo para ?id=nao-existe
  if (
    requestedId &&
    !(data?.allValidEntries ?? []).some((entry) => entry.id === requestedId)
  ) {
    return (
      <div
        data-testid="error-notebook-not-found"
        className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center"
      >
        <GuaraMascot state="empty" size="md" alt="Guará sem registro encontrado." />
        <h1 className="font-display text-2xl font-bold text-foreground">
          Registro não encontrado
        </h1>
        <p className="prose-measure text-sm text-muted-foreground">
          O item solicitado não existe nesta conta ou foi removido.
        </p>
        <Link
          to="/revisar"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Voltar para Revisar
        </Link>
      </div>
    );
  }

  const entries = data?.entries ?? [];
  const totalStored = data?.allValidEntries.length ?? 0;
  const suggestions = data?.reinforcementSuggestions ?? [];

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Caderno de Erros
          </h1>
          <p className="text-sm text-muted-foreground tabular">
            {data
              ? `${data.activeCount} ativos · ${data.dueCount} vencidos hoje · ${data.graduatedCount} concluídos`
              : 'Ciclo 1, 3 e 7 dias'}
          </p>
        </div>

        <Button
          type="button"
          variant="default"
          size="md"
          onClick={() => {
            setEditingEntry(null);
            setDialogOpen(true);
          }}
          className="gap-1.5 shrink-0"
        >
          <Plus className="size-4" aria-hidden="true" />
          Registrar erro
        </Button>
      </header>

      {statusMessage ? (
        <p role="status" className="text-sm font-medium text-success">
          {statusMessage}
        </p>
      ) : null}

      {actionError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {actionError}
        </p>
      ) : null}

      {data && data.corruptedCount > 0 ? (
        <p
          role="status"
          data-testid="error-notebook-corrupted-notice"
          className="border-l-2 border-warning pl-3 text-sm text-muted-foreground"
        >
          {data.corruptedCount}{' '}
          {data.corruptedCount === 1
            ? 'registro malformado foi ignorado com segurança.'
            : 'registros malformados foram ignorados com segurança.'}
        </p>
      ) : null}

      {suggestions.length > 0 ? (
        <section
          aria-label="Sugestões de reforço"
          data-testid="reinforcement-banner"
          className="flex flex-col gap-2 border-l-2 border-warning pl-4"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">
              Reforço sugerido nos últimos 14 dias
            </h2>
          </div>
          <ul className="flex flex-col gap-1.5">
            {suggestions.map((suggestion) => {
              const topicName =
                catalog?.topicsById[suggestion.topicId]?.name ?? 'Tópico recorrente';
              return (
                <li
                  key={suggestion.topicId}
                  className="flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span className="text-muted-foreground">
                    <strong className="font-semibold text-foreground">{topicName}</strong>{' '}
                    ({suggestion.recentErrorCount} erros recentes)
                  </span>
                  <Link
                    to="/estudar/aprender"
                    search={{ topicId: suggestion.topicId }}
                    className="font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    Reforçar no Aprender
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section
        aria-label="Filtros do Caderno de Erros"
        className="grid gap-3 border-b border-border pb-5 sm:grid-cols-2 lg:grid-cols-5"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="err-filter-search" className="text-xs font-semibold text-muted-foreground">
            Busca
          </label>
          <input
            id="err-filter-search"
            type="search"
            value={searchQuery}
            onChange={(event) => {
              const val = event.target.value;
              startTransition(() => setSearchQuery(val));
            }}
            placeholder="Buscar resumo ou nota"
            className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="err-filter-subject" className="text-xs font-semibold text-muted-foreground">
            Matéria
          </label>
          <select
            id="err-filter-subject"
            value={subjectFilter}
            onChange={(event) => {
              const val = event.target.value;
              startTransition(() => {
                setSubjectFilter(val);
                setTopicFilter('all');
              });
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="all">Todas</option>
            {(catalog?.subjects ?? []).map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="err-filter-topic" className="text-xs font-semibold text-muted-foreground">
            Tópico
          </label>
          <select
            id="err-filter-topic"
            value={topicFilter}
            onChange={(event) => {
              const val = event.target.value;
              startTransition(() => setTopicFilter(val));
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="all">Todos</option>
            {availableTopics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="err-filter-reason" className="text-xs font-semibold text-muted-foreground">
            Motivo
          </label>
          <select
            id="err-filter-reason"
            value={reasonFilter}
            onChange={(event) => {
              const val = event.target.value as ErrorReason | 'all';
              startTransition(() => setReasonFilter(val));
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="all">Todos</option>
            {ERROR_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {ERROR_REASON_LABELS[reason]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="err-filter-status" className="text-xs font-semibold text-muted-foreground">
            Situação
          </label>
          <select
            id="err-filter-status"
            value={statusFilter}
            onChange={(event) => {
              const val = event.target.value as ErrorNotebookFilterStatus;
              startTransition(() => setStatusFilter(val));
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="all">Todos</option>
            <option value="active">Ativos</option>
            <option value="due_today">Vencidos hoje</option>
            <option value="graduated">Concluídos</option>
          </select>
        </div>
      </section>

      {entries.length === 0 ? (
        <section
          data-testid="error-notebook-empty"
          className="flex flex-col items-center gap-4 py-10 text-center"
        >
          <GuaraMascot
            state="empty"
            size="md"
            alt="Lobo-guará com caderno limpo aguardando registros."
          />
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-xl font-bold text-foreground">
              {totalStored === 0
                ? 'Nenhum erro registrado ainda'
                : 'Nenhum erro encontrado com esses filtros'}
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              {totalStored === 0
                ? 'Registre um erro manualmente ou envie questões erradas das suas sessões e simulados.'
                : 'Ajuste os filtros de matéria, motivo ou busca para ver outros registros.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {hasActiveFilters ? (
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                Limpar filtros
              </Button>
            ) : (
              <Link
                to="/estudar"
                className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
              >
                Ir para Estudar
              </Link>
            )}
          </div>
        </section>
      ) : (
        <ul
          aria-label="Lista de erros registrados"
          className="flex flex-col divide-y divide-border border-b border-border"
        >
          {entries.map((entry) => {
            const subjectName = catalog?.subjectsById[entry.subjectId]?.name ?? 'Matéria';
            const topicName = catalog?.topicsById[entry.topicId]?.name ?? 'Tópico';
            const isDue = isErrorDueOnDate(entry, todayCivilDate);
            const isHighlighted = requestedId === entry.id;
            const rowBusy = actionBusyId === entry.id;
            const rowFeedback = feedbackById[entry.id];

            return (
              <li
                key={entry.id}
                data-testid={`error-entry-row-${entry.id}`}
                data-status={entry.status}
                className={cn(
                  'flex min-w-0 flex-col gap-3 py-4',
                  isHighlighted && 'border-l-2 border-primary pl-3',
                )}
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{subjectName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{topicName}</span>
                    <Badge variant="outline">{ERROR_REASON_LABELS[entry.reason]}</Badge>
                    {entry.status === 'graduated' ? (
                      <Badge variant="success">Concluído</Badge>
                    ) : isDue ? (
                      <Badge variant="warning">Vencido hoje</Badge>
                    ) : (
                      <Badge variant="secondary">
                        Ciclo {getCadenceLabelDays(entry.cadenceStep)}d
                      </Badge>
                    )}
                  </div>

                  <p className="prose-measure break-words text-sm font-semibold leading-snug text-foreground">
                    {entry.promptSummary}
                  </p>

                  {entry.expectedAnswerSummary ? (
                    <p className="prose-measure break-words text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">Resposta esperada:</span>{' '}
                      {entry.expectedAnswerSummary}
                    </p>
                  ) : null}

                  {entry.note ? (
                    <p className="prose-measure break-words text-xs text-muted-foreground">
                      {entry.note}
                    </p>
                  ) : null}

                  <p className="font-mono text-xs tabular text-muted-foreground">
                    {entry.status === 'graduated'
                      ? `${entry.consecutiveHits}/${GRADUATION_CONSECUTIVE_HITS} acertos seguidos · fora da fila 1/3/7d`
                      : `${entry.consecutiveHits}/${GRADUATION_CONSECUTIVE_HITS} acertos seguidos · próxima revisão: ${formatCivilDatePtBr(entry.nextReviewDate)}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {entry.status === 'active' ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={rowBusy}
                        onClick={() => void handleQuickReview(entry, true)}
                        className="gap-1.5"
                      >
                        <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />
                        Acertei
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={rowBusy}
                        onClick={() => void handleQuickReview(entry, false)}
                        className="gap-1.5"
                      >
                        <XCircle className="size-3.5 text-destructive" aria-hidden="true" />
                        Errei
                      </Button>
                    </>
                  ) : null}

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={rowBusy}
                    onClick={() => {
                      setEditingEntry(entry);
                      setDialogOpen(true);
                    }}
                    className="gap-1.5"
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                    Editar
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={rowBusy}
                    onClick={() => void handleConvert(entry)}
                    className="gap-1.5"
                  >
                    <Layers className="size-3.5" aria-hidden="true" />
                    {entry.convertedFlashcardId
                      ? 'Convertido'
                      : 'Converter em flashcard'}
                  </Button>
                </div>

                {rowFeedback ? (
                  <p role="status" className="text-xs font-medium text-muted-foreground">
                    {rowFeedback}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <ErrorEntryDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingEntry(null);
        }}
        subjects={catalog?.subjects ?? []}
        topics={catalog?.topics ?? []}
        mode={editingEntry ? 'edit' : 'create'}
        initialEntry={editingEntry}
        busy={saving}
        onSubmit={handleDialogSubmit}
      />
    </div>
  );
}

export default ErrorNotebookPage;

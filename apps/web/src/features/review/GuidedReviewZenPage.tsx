import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ERROR_REASON_LABELS,
  GRADUATION_CONSECUTIVE_HITS,
  type DueFlashcardsQueuePort,
  type FlashcardReviewQuality,
  type UnifiedReviewQueueItem,
} from '@guara/core';
import type { ClockPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  SYSTEM_ERROR_NOTEBOOK_CLOCK,
  errorNotebookQueryKeys,
  fetchErrorNotebookCatalog,
  fetchUnifiedReviewQueueData,
  reviewErrorEntry,
  updateErrorEntry,
} from '../../lib/error-notebook-client';
import { getTodayCivilDate } from '@guara/core';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { useZenSessionStore } from '../../stores/zen-session.store';

export interface GuidedReviewZenPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly dueFlashcardsPort?: DueFlashcardsQueuePort;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
}

export function GuidedReviewZenPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_ERROR_NOTEBOOK_CLOCK,
  dueFlashcardsPort,
}: GuidedReviewZenPageProps) {
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const configureZenSession = useZenSessionStore((state) => state.configureZenSession);
  const setProgressRatio = useZenSessionStore((state) => state.setProgressRatio);
  const resetZenSession = useZenSessionStore((state) => state.resetZenSession);

  const [sessionQueue, setSessionQueue] = useState<readonly UnifiedReviewQueueItem[] | null>(null);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [hitsCount, setHitsCount] = useState(0);
  const [graduatedCount, setGraduatedCount] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [quickNote, setQuickNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const initializedRef = useRef(false);

  const { data: profiles = [] } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });
  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);

  const { data: catalog } = useQuery({
    queryKey: errorNotebookQueryKeys.catalog(accountId),
    queryFn: () => fetchErrorNotebookCatalog(storage, accountId),
  });

  const { data, isLoading } = useQuery({
    queryKey: errorNotebookQueryKeys.unifiedQueue(accountId, activeExamId),
    queryFn: () =>
      fetchUnifiedReviewQueueData({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
        ...(dueFlashcardsPort ? { dueFlashcardsPort } : {}),
      }),
  });

  useEffect(() => {
    if (!initializedRef.current && data) {
      initializedRef.current = true;
      setSessionQueue(data.items);
    }
  }, [data]);

  useEffect(() => {
    configureZenSession({ hasMaterialControl: false, progressRatio: 0 });
    return () => {
      resetZenSession();
    };
  }, [configureZenSession, resetZenSession]);

  const queue = sessionQueue ?? [];
  const totalSessionItems = queue.length + reviewedCount;
  const currentItem = queue[0] ?? null;

  useEffect(() => {
    if (totalSessionItems === 0) {
      setProgressRatio(0);
      return;
    }
    setProgressRatio(reviewedCount / totalSessionItems);
  }, [reviewedCount, totalSessionItems, setProgressRatio]);

  const handleFlipFlashcard = useCallback(() => {
    if (currentItem?.kind !== 'flashcard') {
      return;
    }
    setFlipped((prev) => !prev);
  }, [currentItem]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.code !== 'Space' && event.key !== ' ') {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (document.querySelector('[role="dialog"]') !== null) {
        return;
      }
      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }
      if (currentItem?.kind === 'flashcard') {
        event.preventDefault();
        handleFlipFlashcard();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentItem, handleFlipFlashcard]);

  async function handleRateError(hit: boolean) {
    if (!currentItem || currentItem.kind !== 'error' || busy) {
      return;
    }
    setBusy(true);
    setActionError(null);
    setFeedback(null);

    try {
      const trimmedNote = quickNote.trim();
      if (trimmedNote.length > 0 && trimmedNote !== (currentItem.entry.note ?? '')) {
        await updateErrorEntry({
          storage,
          clock,
          accountId,
          id: currentItem.entry.id,
          patch: { note: trimmedNote },
        });
      }

      const result = await reviewErrorEntry({
        storage,
        clock,
        accountId,
        id: currentItem.entry.id,
        hit,
      });
      if (!result.ok) {
        setActionError(result.error);
        return;
      }

      if (hit) {
        setHitsCount((c) => c + 1);
      }
      if (result.graduatedNow) {
        setGraduatedCount((c) => c + 1);
        setFeedback('Item concluído e removido da fila 1, 3 e 7 dias.');
      } else if (hit) {
        setFeedback(
          `Acerto registrado (${result.entry.consecutiveHits}/${GRADUATION_CONSECUTIVE_HITS} seguidos).`,
        );
      } else {
        setFeedback('Ciclo reiniciado para amanhã (+1 dia).');
      }

      setSessionQueue((prev) => (prev ? prev.slice(1) : []));
      setReviewedCount((c) => c + 1);
      setRevealed(false);
      setQuickNote('');

      void queryClient.invalidateQueries({
        queryKey: errorNotebookQueryKeys.all(accountId),
      });
      void queryClient.invalidateQueries({
        queryKey: ['daily-trail', accountId],
      });
    } catch {
      setActionError('Não foi possível salvar sua revisão agora. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRateFlashcard(quality: FlashcardReviewQuality) {
    if (!currentItem || currentItem.kind !== 'flashcard' || busy) {
      return;
    }
    setBusy(true);
    setActionError(null);
    setFeedback(null);

    try {
      if (dueFlashcardsPort?.gradeFlashcard) {
        await dueFlashcardsPort.gradeFlashcard({
          accountId,
          flashcardId: currentItem.flashcard.id,
          quality,
          civilDate: getTodayCivilDate(clock),
        });
      }
      if (quality !== 'again') {
        setHitsCount((c) => c + 1);
      }
      setSessionQueue((prev) => (prev ? prev.slice(1) : []));
      setReviewedCount((c) => c + 1);
      setFlipped(false);
      void queryClient.invalidateQueries({
        queryKey: errorNotebookQueryKeys.all(accountId),
      });
      void queryClient.invalidateQueries({
        queryKey: ['daily-trail', accountId],
      });
    } catch {
      setActionError('Não foi possível registrar a avaliação do flashcard agora.');
    } finally {
      setBusy(false);
    }
  }

  if (isLoading || sessionQueue === null) {
    return (
      <div className="guara-page flex min-w-0 flex-col py-12">
        <p role="status" className="text-sm text-muted-foreground">
          Preparando Revisão Guiada…
        </p>
      </div>
    );
  }

  if (totalSessionItems === 0) {
    return (
      <div
        data-testid="guided-review-empty"
        className="guara-page-narrow flex min-w-0 flex-col items-center gap-5 py-12 text-center"
      >
        <GuaraMascot
          state="empty"
          size="md"
          alt="Lobo-guará aguardando novos itens para revisão."
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Tudo revisado hoje
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            Não há erros nem flashcards vencidos agora. Volte para Revisar ou continue estudando.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/revisar"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Voltar para Revisar
          </Link>
          <Link
            to="/estudar"
            className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
          >
            Ir para Estudar
          </Link>
        </div>
      </div>
    );
  }

  if (!currentItem) {
    return (
      <div
        data-testid="guided-review-summary"
        className="guara-page-narrow flex min-w-0 flex-col items-center gap-6 py-12 text-center"
      >
        <GuaraMascot
          state="celebration"
          size="md"
          alt="Lobo-guará celebrando a conclusão da revisão guiada."
        />
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Revisão concluída
          </h1>
          <p className="text-sm text-muted-foreground">
            Todas as suas avaliações foram salvas neste dispositivo.
          </p>
        </div>
        <dl className="grid w-full grid-cols-3 gap-4 border-y border-border py-5">
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Revisados</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {reviewedCount}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Acertos</dt>
            <dd className="font-mono text-2xl font-bold tabular text-success">
              {hitsCount}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">Concluídos</dt>
            <dd className="font-mono text-2xl font-bold tabular text-foreground">
              {graduatedCount}
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/revisar"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Voltar para Revisar
          </Link>
          <Link
            to="/hoje"
            className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
          >
            Ir para Hoje
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="guara-page-narrow flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <span
          data-testid="guided-review-progress"
          className="font-mono text-xs font-semibold tabular text-muted-foreground"
        >
          Item {reviewedCount + 1} de {totalSessionItems}
        </span>
        <Badge variant="outline">
          {currentItem.kind === 'error' ? 'Caderno de Erros' : 'Flashcard'}
        </Badge>
      </div>

      {data?.flashcardsReadFailed && data.flashcardsError ? (
        <p role="status" className="border-l-2 border-warning pl-3 text-sm text-muted-foreground">
          {data.flashcardsError}
        </p>
      ) : null}

      {data && data.corruptedCount > 0 ? (
        <p role="status" className="border-l-2 border-warning pl-3 text-sm text-muted-foreground">
          {data.corruptedCount}{' '}
          {data.corruptedCount === 1
            ? 'registro com formato inválido foi ignorado.'
            : 'registros com formato inválido foram ignorados.'}
        </p>
      ) : null}

      {feedback ? (
        <p role="status" aria-live="polite" className="text-sm font-medium text-success">
          {feedback}
        </p>
      ) : null}

      {actionError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {actionError}
        </p>
      ) : null}

      {currentItem.kind === 'error' ? (
        <article className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              {catalog?.subjectsById[currentItem.entry.subjectId]?.name ?? 'Matéria'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {catalog?.topicsById[currentItem.entry.topicId]?.name ?? 'Tópico'}
            </span>
            <Badge variant="secondary">{ERROR_REASON_LABELS[currentItem.entry.reason]}</Badge>
            <span className="font-mono tabular">
              {currentItem.entry.consecutiveHits}/{GRADUATION_CONSECUTIVE_HITS} acertos seguidos
            </span>
          </div>

          <h1 className="prose-measure whitespace-pre-wrap break-words font-display text-2xl font-bold leading-snug text-foreground">
            {currentItem.entry.promptSummary}
          </h1>

          {currentItem.entry.note ? (
            <p className="prose-measure border-l-2 border-border pl-3 text-sm text-muted-foreground">
              {currentItem.entry.note}
            </p>
          ) : null}

          {revealed ? (
            <section
              data-testid="guided-error-answer"
              className="flex flex-col gap-4 border-t border-border pt-4"
            >
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-muted-foreground">
                  Resposta esperada
                </span>
                <p className="prose-measure text-sm leading-relaxed text-foreground">
                  {currentItem.entry.expectedAnswerSummary ??
                    'Nenhuma resposta esperada foi cadastrada para este erro.'}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="guided-review-note"
                  className="text-xs font-semibold text-muted-foreground"
                >
                  Atualizar anotação (opcional)
                </label>
                <textarea
                  id="guided-review-note"
                  rows={2}
                  value={quickNote}
                  onChange={(event) => setQuickNote(event.target.value)}
                  placeholder="Anote o que reforçar neste tópico."
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={busy}
                  onClick={() => void handleRateError(false)}
                  className="gap-1.5"
                >
                  <XCircle className="size-4 text-destructive" aria-hidden="true" />
                  Errei (voltar para +1d)
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="md"
                  disabled={busy}
                  onClick={() => void handleRateError(true)}
                  className="gap-1.5"
                >
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  Acertei
                </Button>
              </div>
            </section>
          ) : (
            <div className="pt-2">
              <Button
                type="button"
                variant="default"
                size="md"
                onClick={() => {
                  setQuickNote(currentItem.entry.note ?? '');
                  setRevealed(true);
                }}
              >
                Mostrar resposta
              </Button>
            </div>
          )}
        </article>
      ) : (
        <article className="flex min-w-0 flex-col gap-5">
          {currentItem.flashcard.deckTitle ? (
            <p className="text-xs font-semibold text-muted-foreground">
              {currentItem.flashcard.deckTitle}
            </p>
          ) : null}

          <div
            data-testid="guided-flashcard-face"
            className="flex min-h-44 flex-col justify-center gap-4 border-y border-border py-6"
          >
            <h1 className="prose-measure whitespace-pre-wrap break-words font-display text-2xl font-bold leading-snug text-foreground">
              {currentItem.flashcard.front}
            </h1>
            {flipped ? (
              <p
                data-testid="guided-flashcard-back"
                className="prose-measure whitespace-pre-wrap break-words border-t border-border pt-4 text-base leading-relaxed text-foreground"
              >
                {currentItem.flashcard.back}
              </p>
            ) : null}
          </div>

          {!flipped ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="default"
                size="md"
                onClick={handleFlipFlashcard}
                className="gap-1.5"
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                Virar cartão (Espaço)
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleRateFlashcard('again')}
              >
                Errei
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleRateFlashcard('hard')}
              >
                Difícil
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => void handleRateFlashcard('good')}
              >
                Bom
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleRateFlashcard('easy')}
              >
                Fácil
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Atalho: Espaço para virar o cartão (ignorado dentro de campos de texto).
          </p>
        </article>
      )}
    </div>
  );
}

export default GuidedReviewZenPage;

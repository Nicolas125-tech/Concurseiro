import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeft, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import {
  isNewFlashcard,
  selectFlashcardSessionQueue,
  type Flashcard,
  type FlashcardDeck,
  type Sm2Rating,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GuaraMascot,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { errorNotebookQueryKeys } from '../../lib/error-notebook-client';
import {
  CRYPTO_FLASHCARDS_ID_GEN,
  SYSTEM_FLASHCARDS_CLOCK,
  createFlashcard,
  createFlashcardDeck,
  deleteFlashcard,
  deleteFlashcardDeck,
  fetchFlashcardsOverview,
  flashcardsQueryKeys,
  reviewFlashcard,
  updateFlashcard,
  updateFlashcardDeck,
} from '../../lib/flashcards-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import {
  FlashcardDeckDialog,
  type FlashcardDeckFormValues,
} from './FlashcardDeckDialog';
import { FlashcardFlipCard } from './FlashcardFlipCard';
import {
  FlashcardItemDialog,
  type FlashcardItemFormValues,
} from './FlashcardItemDialog';

export interface FlashcardsPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly deckIdOverride?: string | undefined;
}

function formatCivilDatePtBr(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatEaseFactor(ef: number): string {
  const safe = Number.isFinite(ef) ? ef : 2.5;
  return safe.toFixed(2).replace('.', ',');
}

export function FlashcardsPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_FLASHCARDS_CLOCK,
  idGenerator = CRYPTO_FLASHCARDS_ID_GEN,
  deckIdOverride,
}: FlashcardsPageProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { readonly deckId?: string };
  const urlDeckId =
    typeof search.deckId === 'string' && search.deckId.trim().length > 0
      ? search.deckId.trim()
      : null;

  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const [localDeckId, setLocalDeckId] = useState<string | null>(null);
  const selectedDeckId = deckIdOverride ?? urlDeckId ?? localDeckId;

  const [deckDialogOpen, setDeckDialogOpen] = useState(false);
  const [editingDeck, setEditingDeck] = useState<FlashcardDeck | null>(null);
  const [deckToDelete, setDeckToDelete] = useState<FlashcardDeck | null>(null);

  const [cardDialogOpen, setCardDialogOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);

  const [reviewQueue, setReviewQueue] = useState<readonly Flashcard[] | null>(null);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewFlipped, setReviewFlipped] = useState(false);
  const [reviewCompletedCount, setReviewCompletedCount] = useState(0);
  const [reviewDeckName, setReviewDeckName] = useState<string>('');

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: flashcardsQueryKeys.overview(accountId),
    queryFn: () => fetchFlashcardsOverview({ storage, clock, accountId }),
  });

  const decks = useMemo(() => data?.decks ?? [], [data?.decks]);
  const allCards = useMemo(() => data?.cards ?? [], [data?.cards]);
  const todayCivilDate = data?.todayCivilDate ?? '';
  const dailyLimit = data?.dailyLimit ?? 20;

  const activeDeck = useMemo(
    () => (selectedDeckId ? decks.find((d) => d.id === selectedDeckId) ?? null : null),
    [decks, selectedDeckId],
  );

  const deckCards = useMemo(
    () => (activeDeck ? allCards.filter((card) => card.deckId === activeDeck.id) : []),
    [allCards, activeDeck],
  );

  const deckDueQueue = useMemo(
    () =>
      activeDeck
        ? selectFlashcardSessionQueue(deckCards, todayCivilDate, dailyLimit)
        : [],
    [activeDeck, deckCards, todayCivilDate, dailyLimit],
  );

  const invalidateAll = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: flashcardsQueryKeys.all(accountId) }),
      queryClient.invalidateQueries({ queryKey: errorNotebookQueryKeys.all(accountId) }),
      queryClient.invalidateQueries({ queryKey: ['daily-trail', accountId] }),
    ]);
  }, [queryClient, accountId]);

  function openDeckView(deckId: string) {
    setStatusMessage(null);
    setActionError(null);
    setReviewQueue(null);
    setLocalDeckId(deckId);
    void navigate({
      to: '/revisar/flashcards',
      search: { deckId },
      replace: false,
    });
  }

  function closeDeckView() {
    setReviewQueue(null);
    setLocalDeckId(null);
    void navigate({
      to: '/revisar/flashcards',
      search: {},
      replace: false,
    });
  }

  function startDeckReview(deck: FlashcardDeck) {
    const cardsInDeck = allCards.filter((c) => c.deckId === deck.id);
    const queue = selectFlashcardSessionQueue(cardsInDeck, todayCivilDate, dailyLimit);
    setStatusMessage(null);
    setActionError(null);
    setReviewDeckName(deck.name);
    setReviewQueue(queue);
    setReviewIndex(0);
    setReviewFlipped(false);
    setReviewCompletedCount(0);
  }

  async function handleDeckSubmit(values: FlashcardDeckFormValues) {
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      if (editingDeck) {
        const res = await updateFlashcardDeck({
          storage,
          clock,
          accountId,
          id: editingDeck.id,
          patch: {
            name: values.name,
            description: values.description,
            subjectId: values.subjectId,
            topicId: values.topicId,
          },
        });
        if (!res.ok) return res;
        setStatusMessage('Baralho atualizado.');
      } else {
        const res = await createFlashcardDeck({
          storage,
          clock,
          idGenerator,
          accountId,
          input: {
            name: values.name,
            ...(values.description.trim() ? { description: values.description } : {}),
            ...(values.subjectId ? { subjectId: values.subjectId } : {}),
            ...(values.topicId ? { topicId: values.topicId } : {}),
          },
        });
        if (!res.ok) return res;
        setStatusMessage(`Baralho "${res.deck.name}" criado.`);
      }
      setEditingDeck(null);
      await invalidateAll();
      return { ok: true as const };
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteDeck() {
    if (!deckToDelete) return;
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const targetName = deckToDelete.name;
      const targetId = deckToDelete.id;
      const res = await deleteFlashcardDeck({
        storage,
        clock,
        accountId,
        id: targetId,
      });
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      setDeckToDelete(null);
      if (selectedDeckId === targetId) {
        closeDeckView();
      }
      setStatusMessage(
        res.deletedCardsCount > 0
          ? `Baralho "${targetName}" excluído (${res.deletedCardsCount} ${
              res.deletedCardsCount === 1 ? 'cartão removido' : 'cartões removidos'
            }).`
          : `Baralho "${targetName}" excluído.`,
      );
      await invalidateAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleCardSubmit(values: FlashcardItemFormValues) {
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      if (editingCard) {
        const res = await updateFlashcard({
          storage,
          clock,
          accountId,
          id: editingCard.id,
          patch: {
            deckId: values.deckId,
            front: values.front,
            back: values.back,
            subjectId: values.subjectId,
            topicId: values.topicId,
          },
        });
        if (!res.ok) return res;
        setStatusMessage('Cartão atualizado.');
      } else {
        const res = await createFlashcard({
          storage,
          clock,
          idGenerator,
          accountId,
          input: {
            deckId: values.deckId,
            front: values.front,
            back: values.back,
            ...(values.subjectId ? { subjectId: values.subjectId } : {}),
            ...(values.topicId ? { topicId: values.topicId } : {}),
          },
        });
        if (!res.ok) return res;
        setStatusMessage('Cartão adicionado ao baralho.');
      }
      setEditingCard(null);
      await invalidateAll();
      return { ok: true as const };
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteCard(card: Flashcard) {
    setBusy(true);
    setActionError(null);
    try {
      const res = await deleteFlashcard({
        storage,
        clock,
        accountId,
        id: card.id,
      });
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      setStatusMessage('Cartão excluído.');
      await invalidateAll();
    } finally {
      setBusy(false);
    }
  }

  const handleRateReviewCard = useCallback(
    async (rating: Sm2Rating) => {
      if (!reviewQueue || busy) return;
      const current = reviewQueue[reviewIndex];
      if (!current) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await reviewFlashcard({
          storage,
          clock,
          accountId,
          id: current.id,
          rating,
          todayCivilDate,
        });
        if (!res.ok) {
          setActionError(res.error);
          return;
        }
        setStatusMessage(
          `Próxima revisão em ${formatCivilDatePtBr(res.card.sm2.nextReviewDate)} (${
            res.card.sm2.intervalDays
          }d).`,
        );
        setReviewCompletedCount((c) => c + 1);
        setReviewIndex((idx) => idx + 1);
        setReviewFlipped(false);
        await invalidateAll();
      } finally {
        setBusy(false);
      }
    },
    [reviewQueue, reviewIndex, busy, storage, clock, accountId, todayCivilDate, invalidateAll],
  );

  if (isLoading) {
    return (
      <div className="guara-page py-12" role="status">
        <p className="text-sm text-muted-foreground">Carregando Baralhos de Flashcards…</p>
      </div>
    );
  }

  if (selectedDeckId && !activeDeck) {
    return (
      <div
        data-testid="flashcards-not-found"
        className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center"
      >
        <GuaraMascot
          state="empty"
          size="md"
          alt="Lobo-guará indicando baralho não encontrado."
        />
        <h1 className="font-display text-2xl font-bold text-foreground">
          Baralho não encontrado
        </h1>
        <p className="prose-measure text-sm text-muted-foreground">
          O baralho solicitado não existe nesta conta ou foi excluído.
        </p>
        <Link
          to="/revisar/flashcards"
          onClick={() => setLocalDeckId(null)}
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Voltar para Flashcards
        </Link>
      </div>
    );
  }

  if (reviewQueue !== null) {
    const currentCard = reviewQueue[reviewIndex] ?? null;
    const totalInSession = reviewQueue.length;

    return (
      <div className="guara-page-narrow flex min-w-0 flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              {reviewDeckName || 'Revisão de flashcards'}
            </h1>
            <p className="font-mono text-xs tabular text-muted-foreground">
              {currentCard
                ? `Cartão ${reviewIndex + 1} de ${totalInSession}`
                : `${reviewCompletedCount} ${reviewCompletedCount === 1 ? 'cartão revisado' : 'cartões revisados'}`}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setReviewQueue(null)}
            className="gap-1.5"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Voltar ao baralho
          </Button>
        </header>

        {statusMessage ? (
          <p role="status" aria-live="polite" className="text-sm font-medium text-success">
            {statusMessage}
          </p>
        ) : null}

        {actionError ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {actionError}
          </p>
        ) : null}

        {!currentCard ? (
          <section
            data-testid="flashcards-review-summary"
            className="flex flex-col items-center gap-4 py-10 text-center"
          >
            <GuaraMascot
              state="celebration"
              size="md"
              alt="Lobo-guará celebrando a revisão concluída dos flashcards."
            />
            <h2 className="font-display text-2xl font-bold text-foreground">
              Sessão concluída
            </h2>
            <p className="prose-measure text-sm text-muted-foreground tabular">
              {reviewCompletedCount === 0
                ? 'Nenhum cartão estava vencido ou disponível dentro do limite diário.'
                : `${reviewCompletedCount} ${
                    reviewCompletedCount === 1 ? 'avaliação salva' : 'avaliações salvas'
                  } com agendamento atualizado.`}
            </p>
            <Button
              type="button"
              variant="default"
              size="md"
              onClick={() => setReviewQueue(null)}
            >
              Voltar ao baralho
            </Button>
          </section>
        ) : (
          <FlashcardFlipCard
            front={currentCard.front}
            back={currentCard.back}
            deckTitle={reviewDeckName}
            metaLabel={`EF ${formatEaseFactor(currentCard.sm2.easeFactor)} · ${
              isNewFlashcard(currentCard) ? 'Novo' : `${currentCard.sm2.intervalDays}d`
            }`}
            flipped={reviewFlipped}
            onToggleFlip={() => setReviewFlipped((prev) => !prev)}
            onRate={(rating) => void handleRateReviewCard(rating)}
            busy={busy}
          />
        )}
      </div>
    );
  }

  const totalDue = data?.dueQueue.length ?? 0;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          {activeDeck ? (
            <button
              type="button"
              onClick={closeDeckView}
              className="inline-flex w-fit cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Todos os baralhos
            </button>
          ) : null}
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            {activeDeck ? activeDeck.name : 'Baralhos de Flashcards'}
          </h1>
          <p className="text-sm text-muted-foreground tabular">
            {activeDeck
              ? `${deckCards.length} ${deckCards.length === 1 ? 'cartão' : 'cartões'} · ${
                  deckDueQueue.length
                } para revisar hoje · limite diário de novos: ${dailyLimit}`
              : `${decks.length} ${decks.length === 1 ? 'baralho' : 'baralhos'} compartilhados · ${totalDue} ${
                  totalDue === 1 ? 'cartão na fila hoje' : 'cartões na fila hoje'
                }`}
          </p>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {activeDeck ? (
            <>
              {deckDueQueue.length > 0 ? (
                <Button
                  type="button"
                  variant="default"
                  size="md"
                  onClick={() => startDeckReview(activeDeck)}
                  className="gap-1.5"
                >
                  <Play className="size-4" aria-hidden="true" />
                  Revisar agora
                </Button>
              ) : null}
              <Button
                type="button"
                variant={deckDueQueue.length > 0 ? 'secondary' : 'default'}
                size="md"
                onClick={() => {
                  setEditingCard(null);
                  setCardDialogOpen(true);
                }}
                className="gap-1.5"
              >
                <Plus className="size-4" aria-hidden="true" />
                Adicionar cartão
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditingDeck(activeDeck);
                  setDeckDialogOpen(true);
                }}
                className="gap-1.5"
              >
                <Pencil className="size-3.5" aria-hidden="true" />
                Editar baralho
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDeckToDelete(activeDeck)}
                className="gap-1.5 text-destructive"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                Excluir baralho
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              size="md"
              onClick={() => {
                setEditingDeck(null);
                setDeckDialogOpen(true);
              }}
              className="gap-1.5"
            >
              <Plus className="size-4" aria-hidden="true" />
              Criar baralho
            </Button>
          )}
        </div>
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

      {data && data.normalizedCount > 0 ? (
        <p
          role="status"
          data-testid="flashcards-normalized-notice"
          className="border-l-2 border-warning pl-3 text-sm text-muted-foreground"
        >
          {data.normalizedCount}{' '}
          {data.normalizedCount === 1
            ? 'cartão com agendamento inválido foi restaurado com segurança.'
            : 'cartões com agendamento inválido foram restaurados com segurança.'}
        </p>
      ) : null}

      {data && data.corruptedCount > 0 ? (
        <p
          role="status"
          className="border-l-2 border-warning pl-3 text-sm text-muted-foreground"
        >
          {data.corruptedCount}{' '}
          {data.corruptedCount === 1
            ? 'registro malformado foi ignorado com segurança.'
            : 'registros malformados foram ignorados com segurança.'}
        </p>
      ) : null}

      {activeDeck ? (
        <>
          {activeDeck.description ? (
            <p className="prose-measure text-sm text-muted-foreground">{activeDeck.description}</p>
          ) : null}

          {deckCards.length === 0 ? (
            <section
              data-testid="flashcards-empty-deck"
              className="flex flex-col items-center gap-4 py-10 text-center"
            >
              <GuaraMascot
                state="empty"
                size="md"
                alt="Lobo-guará aguardando o primeiro cartão deste baralho."
              />
              <div className="flex flex-col gap-1.5">
                <h2 className="font-display text-xl font-bold text-foreground">
                  Nenhum cartão neste baralho
                </h2>
                <p className="prose-measure text-sm text-muted-foreground">
                  Adicione frente e verso para começar as revisões espaçadas.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => {
                  setEditingCard(null);
                  setCardDialogOpen(true);
                }}
              >
                Adicionar cartão
              </Button>
            </section>
          ) : (
            <ul
              aria-label="Cartões do baralho"
              className="flex flex-col divide-y divide-border border-y border-border"
            >
              {deckCards.map((card) => {
                const isNew = isNewFlashcard(card);
                const isDue = !isNew && card.sm2.nextReviewDate <= todayCivilDate;
                return (
                  <li
                    key={card.id}
                    data-testid={`flashcard-row-${card.id}`}
                    className="flex min-w-0 flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {isNew ? (
                          <Badge variant="secondary">Novo</Badge>
                        ) : isDue ? (
                          <Badge variant="warning">Vencido hoje</Badge>
                        ) : (
                          <Badge variant="outline">
                            Próxima: {formatCivilDatePtBr(card.sm2.nextReviewDate)}
                          </Badge>
                        )}
                        <span className="font-mono tabular">
                          EF {formatEaseFactor(card.sm2.easeFactor)}
                        </span>
                        <span className="font-mono tabular">
                          {card.sm2.repetitions} {card.sm2.repetitions === 1 ? 'rep' : 'reps'}
                        </span>
                      </div>
                      <p className="prose-measure break-words text-sm font-semibold text-foreground">
                        {card.front}
                      </p>
                      <p className="prose-measure break-words text-xs text-muted-foreground">
                        {card.back}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setEditingCard(card);
                          setCardDialogOpen(true);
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
                        disabled={busy}
                        onClick={() => void handleDeleteCard(card)}
                        className="gap-1.5 text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Excluir
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : decks.length === 0 ? (
        <section
          data-testid="flashcards-empty-state"
          className="flex flex-col items-center gap-4 py-10 text-center"
        >
          <GuaraMascot
            state="empty"
            size="md"
            alt="Lobo-guará aguardando a criação do primeiro baralho de flashcards."
          />
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-xl font-bold text-foreground">
              Nenhum baralho criado ainda
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Crie baralhos compartilhados entre seus concursos ou converta um erro do Caderno de Erros.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => {
              setEditingDeck(null);
              setDeckDialogOpen(true);
            }}
          >
            Criar baralho
          </Button>
        </section>
      ) : (
        <ul
          aria-label="Lista de baralhos"
          className="flex flex-col divide-y divide-border border-y border-border"
        >
          {decks.map((deck) => {
            const totalInDeck = data?.totalCountByDeck[deck.id] ?? 0;
            const dueInDeck = data?.dueCountByDeck[deck.id] ?? 0;
            const subjectLabel = deck.subjectId ? data?.subjectsById[deck.subjectId]?.name : null;

            return (
              <li
                key={deck.id}
                data-testid={`flashcard-deck-row-${deck.id}`}
                className="flex min-w-0 flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-base font-semibold text-foreground">{deck.name}</p>
                    {dueInDeck > 0 ? <Badge variant="warning">{dueInDeck} hoje</Badge> : null}
                  </div>
                  {deck.description ? (
                    <p className="prose-measure text-xs text-muted-foreground">{deck.description}</p>
                  ) : null}
                  <p className="text-xs text-muted-foreground tabular">
                    {subjectLabel ? `${subjectLabel} · ` : ''}
                    {totalInDeck} {totalInDeck === 1 ? 'cartão' : 'cartões'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => openDeckView(deck.id)}
                  >
                    Abrir baralho
                  </Button>
                  {dueInDeck > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => startDeckReview(deck)}
                    >
                      Revisar
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Editar ${deck.name}`}
                    onClick={() => {
                      setEditingDeck(deck);
                      setDeckDialogOpen(true);
                    }}
                  >
                    Editar
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Excluir ${deck.name}`}
                    onClick={() => setDeckToDelete(deck)}
                    className="text-destructive"
                  >
                    Excluir
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <FlashcardDeckDialog
        open={deckDialogOpen}
        onOpenChange={(open) => {
          setDeckDialogOpen(open);
          if (!open) setEditingDeck(null);
        }}
        mode={editingDeck ? 'edit' : 'create'}
        initialDeck={editingDeck}
        subjects={data?.subjects ?? []}
        topics={data?.topics ?? []}
        busy={busy}
        onSubmit={handleDeckSubmit}
      />

      <FlashcardItemDialog
        open={cardDialogOpen}
        onOpenChange={(open) => {
          setCardDialogOpen(open);
          if (!open) setEditingCard(null);
        }}
        mode={editingCard ? 'edit' : 'create'}
        defaultDeckId={activeDeck?.id ?? decks[0]?.id ?? ''}
        initialCard={editingCard}
        decks={decks}
        subjects={data?.subjects ?? []}
        topics={data?.topics ?? []}
        busy={busy}
        onSubmit={handleCardSubmit}
      />

      <Dialog
        open={deckToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setDeckToDelete(null);
        }}
      >
        <DialogContent className="w-[min(92vw,28rem)]">
          <DialogHeader>
            <DialogTitle>Excluir baralho?</DialogTitle>
            <DialogDescription>
              {deckToDelete
                ? `O baralho "${deckToDelete.name}" e seus ${
                    data?.totalCountByDeck[deckToDelete.id] ?? 0
                  } cartões serão removidos desta conta.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setDeckToDelete(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() => void handleConfirmDeleteDeck()}
            >
              Excluir baralho
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default FlashcardsPage;

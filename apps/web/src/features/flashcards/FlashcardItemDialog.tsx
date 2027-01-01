import { useMemo, useState, type FormEvent } from 'react';
import {
  FLASHCARD_BACK_MAX_LENGTH,
  FLASHCARD_BACK_MIN_LENGTH,
  FLASHCARD_FRONT_MAX_LENGTH,
  FLASHCARD_FRONT_MIN_LENGTH,
  type Flashcard,
  type FlashcardDeck,
  type Subject,
  type Topic,
} from '@guara/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@guara/design-system';

export interface FlashcardItemFormValues {
  readonly deckId: string;
  readonly front: string;
  readonly back: string;
  readonly subjectId: string;
  readonly topicId: string;
}

export interface FlashcardItemDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly mode?: 'create' | 'edit';
  readonly defaultDeckId?: string;
  readonly initialCard?: Flashcard | null;
  readonly decks: readonly FlashcardDeck[];
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly busy?: boolean;
  readonly onSubmit: (
    values: FlashcardItemFormValues,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
}

function FlashcardItemForm({
  mode,
  defaultDeckId,
  initialCard,
  decks,
  subjects,
  topics,
  busy,
  onClose,
  onSubmit,
}: {
  readonly mode: 'create' | 'edit';
  readonly defaultDeckId: string;
  readonly initialCard: Flashcard | null;
  readonly decks: readonly FlashcardDeck[];
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: FlashcardItemDialogProps['onSubmit'];
}) {
  const initialDeckObj = decks.find(
    (d) => d.id === (initialCard?.deckId ?? defaultDeckId),
  );
  const [deckId, setDeckId] = useState(initialCard?.deckId ?? defaultDeckId ?? decks[0]?.id ?? '');
  const [front, setFront] = useState(initialCard?.front ?? '');
  const [back, setBack] = useState(initialCard?.back ?? '');
  const [subjectId, setSubjectId] = useState(
    initialCard?.subjectId ?? initialDeckObj?.subjectId ?? '',
  );
  const [topicId, setTopicId] = useState(
    initialCard?.topicId ?? initialDeckObj?.topicId ?? '',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filteredTopics = useMemo(() => {
    if (!subjectId) return topics;
    return topics.filter((topic) => topic.subjectId === subjectId);
  }, [subjectId, topics]);

  const frontLen = front.trim().length;
  const backLen = back.trim().length;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!deckId.trim()) {
      setErrorMessage('Selecione um baralho antes de salvar o cartão.');
      return;
    }
    if (frontLen < FLASHCARD_FRONT_MIN_LENGTH) {
      setErrorMessage('Preencha a frente do cartão antes de salvar.');
      return;
    }
    if (frontLen > FLASHCARD_FRONT_MAX_LENGTH) {
      setErrorMessage(
        `A frente do cartão deve ter no máximo ${FLASHCARD_FRONT_MAX_LENGTH} caracteres.`,
      );
      return;
    }
    if (backLen < FLASHCARD_BACK_MIN_LENGTH) {
      setErrorMessage('Preencha o verso do cartão antes de salvar.');
      return;
    }
    if (backLen > FLASHCARD_BACK_MAX_LENGTH) {
      setErrorMessage(
        `O verso do cartão deve ter no máximo ${FLASHCARD_BACK_MAX_LENGTH} caracteres.`,
      );
      return;
    }

    const result = await onSubmit({
      deckId,
      front,
      back,
      subjectId,
      topicId: filteredTopics.some((t) => t.id === topicId) ? topicId : '',
    });
    if (!result.ok) {
      setErrorMessage(result.error);
      return;
    }
    onClose();
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-4">
      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="card-dialog-deck" className="text-sm font-semibold text-foreground">
          Baralho
        </label>
        <select
          id="card-dialog-deck"
          value={deckId}
          onChange={(event) => {
            setDeckId(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          className="guara-native-select min-h-10 w-full px-3 text-sm"
        >
          <option value="">Selecione um baralho</option>
          {decks.map((deck) => (
            <option key={deck.id} value={deck.id}>
              {deck.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="card-dialog-front" className="text-sm font-semibold text-foreground">
            Frente
          </label>
          <span
            className={
              frontLen > FLASHCARD_FRONT_MAX_LENGTH
                ? 'font-mono text-xs font-semibold tabular text-destructive'
                : 'font-mono text-xs tabular text-muted-foreground'
            }
          >
            {frontLen}/{FLASHCARD_FRONT_MAX_LENGTH}
          </span>
        </div>
        <textarea
          id="card-dialog-front"
          rows={3}
          value={front}
          onChange={(event) => {
            setFront(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Pergunta, conceito ou lacuna para lembrar."
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="card-dialog-back" className="text-sm font-semibold text-foreground">
            Verso
          </label>
          <span
            className={
              backLen > FLASHCARD_BACK_MAX_LENGTH
                ? 'font-mono text-xs font-semibold tabular text-destructive'
                : 'font-mono text-xs tabular text-muted-foreground'
            }
          >
            {backLen}/{FLASHCARD_BACK_MAX_LENGTH}
          </span>
        </div>
        <textarea
          id="card-dialog-back"
          rows={4}
          value={back}
          onChange={(event) => {
            setBack(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Resposta objetiva e ponto-chave."
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="card-dialog-subject" className="text-sm font-semibold text-foreground">
            Matéria (opcional)
          </label>
          <select
            id="card-dialog-subject"
            value={subjectId}
            onChange={(event) => {
              setSubjectId(event.target.value);
              setTopicId('');
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="">Herdar do baralho</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="card-dialog-topic" className="text-sm font-semibold text-foreground">
            Tópico (opcional)
          </label>
          <select
            id="card-dialog-topic"
            value={filteredTopics.some((t) => t.id === topicId) ? topicId : ''}
            onChange={(event) => setTopicId(event.target.value)}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="">Sem tópico</option>
            {filteredTopics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <DialogFooter className="sticky bottom-0 bg-card pt-3">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="sm" disabled={busy}>
          {mode === 'edit' ? 'Salvar alterações' : 'Salvar cartão'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function FlashcardItemDialog({
  open,
  onOpenChange,
  mode = 'create',
  defaultDeckId = '',
  initialCard = null,
  decks,
  subjects,
  topics,
  busy = false,
  onSubmit,
}: FlashcardItemDialogProps) {
  const formKey = `${mode}:${initialCard?.id ?? 'new'}:${defaultDeckId}:${open ? 'open' : 'closed'}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[min(94vw,38rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === 'edit' ? 'Editar cartão' : 'Adicionar cartão'}</DialogTitle>
          <DialogDescription>
            Escreva a pergunta na frente e a resposta objetiva no verso.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <FlashcardItemForm
            key={formKey}
            mode={mode}
            defaultDeckId={defaultDeckId}
            initialCard={initialCard}
            decks={decks}
            subjects={subjects}
            topics={topics}
            busy={busy}
            onClose={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

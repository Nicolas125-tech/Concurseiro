import { useMemo, useState, type FormEvent } from 'react';
import {
  FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH,
  FLASHCARD_DECK_NAME_MAX_LENGTH,
  FLASHCARD_DECK_NAME_MIN_LENGTH,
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

export interface FlashcardDeckFormValues {
  readonly name: string;
  readonly description: string;
  readonly subjectId: string;
  readonly topicId: string;
}

export interface FlashcardDeckDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly mode?: 'create' | 'edit';
  readonly initialDeck?: FlashcardDeck | null;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly busy?: boolean;
  readonly onSubmit: (
    values: FlashcardDeckFormValues,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
}

function FlashcardDeckForm({
  mode,
  initialDeck,
  subjects,
  topics,
  busy,
  onClose,
  onSubmit,
}: {
  readonly mode: 'create' | 'edit';
  readonly initialDeck: FlashcardDeck | null;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: FlashcardDeckDialogProps['onSubmit'];
}) {
  const [name, setName] = useState(initialDeck?.name ?? '');
  const [description, setDescription] = useState(initialDeck?.description ?? '');
  const [subjectId, setSubjectId] = useState(initialDeck?.subjectId ?? '');
  const [topicId, setTopicId] = useState(initialDeck?.topicId ?? '');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filteredTopics = useMemo(() => {
    if (!subjectId) return topics;
    return topics.filter((topic) => topic.subjectId === subjectId);
  }, [subjectId, topics]);

  const nameLen = name.trim().length;
  const descLen = description.trim().length;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (nameLen < FLASHCARD_DECK_NAME_MIN_LENGTH) {
      setErrorMessage(
        `O nome do baralho deve ter pelo menos ${FLASHCARD_DECK_NAME_MIN_LENGTH} caracteres.`,
      );
      return;
    }
    if (nameLen > FLASHCARD_DECK_NAME_MAX_LENGTH) {
      setErrorMessage(
        `O nome do baralho deve ter no máximo ${FLASHCARD_DECK_NAME_MAX_LENGTH} caracteres.`,
      );
      return;
    }
    if (descLen > FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH) {
      setErrorMessage(
        `A descrição deve ter no máximo ${FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH} caracteres.`,
      );
      return;
    }

    const result = await onSubmit({
      name,
      description,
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
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="deck-dialog-name" className="text-sm font-semibold text-foreground">
            Nome do baralho
          </label>
          <span
            className={
              nameLen > FLASHCARD_DECK_NAME_MAX_LENGTH
                ? 'font-mono text-xs font-semibold tabular text-destructive'
                : 'font-mono text-xs tabular text-muted-foreground'
            }
          >
            {nameLen}/{FLASHCARD_DECK_NAME_MAX_LENGTH}
          </span>
        </div>
        <input
          id="deck-dialog-name"
          type="text"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Ex.: Direito Administrativo — Atos"
          className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="deck-dialog-description" className="text-sm font-semibold text-foreground">
            Descrição (opcional)
          </label>
          <span
            className={
              descLen > FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH
                ? 'font-mono text-xs font-semibold tabular text-destructive'
                : 'font-mono text-xs tabular text-muted-foreground'
            }
          >
            {descLen}/{FLASHCARD_DECK_DESCRIPTION_MAX_LENGTH}
          </span>
        </div>
        <textarea
          id="deck-dialog-description"
          rows={2}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Contexto ou objetivo deste baralho."
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="deck-dialog-subject" className="text-sm font-semibold text-foreground">
            Matéria (opcional)
          </label>
          <select
            id="deck-dialog-subject"
            value={subjectId}
            onChange={(event) => {
              setSubjectId(event.target.value);
              setTopicId('');
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="">Sem matéria</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="deck-dialog-topic" className="text-sm font-semibold text-foreground">
            Tópico (opcional)
          </label>
          <select
            id="deck-dialog-topic"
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
          {mode === 'edit' ? 'Salvar alterações' : 'Salvar baralho'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function FlashcardDeckDialog({
  open,
  onOpenChange,
  mode = 'create',
  initialDeck = null,
  subjects,
  topics,
  busy = false,
  onSubmit,
}: FlashcardDeckDialogProps) {
  const formKey = `${mode}:${initialDeck?.id ?? 'new'}:${open ? 'open' : 'closed'}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[min(94vw,34rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === 'edit' ? 'Editar baralho' : 'Criar baralho'}</DialogTitle>
          <DialogDescription>
            Baralhos são compartilhados entre seus concursos para evitar duplicação.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <FlashcardDeckForm
            key={formKey}
            mode={mode}
            initialDeck={initialDeck}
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

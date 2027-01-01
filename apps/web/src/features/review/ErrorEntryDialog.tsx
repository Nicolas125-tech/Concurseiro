import { useMemo, useState, type FormEvent } from 'react';
import {
  ERROR_EXPECTED_ANSWER_MAX_LENGTH,
  ERROR_NOTE_MAX_LENGTH,
  ERROR_PROMPT_SUMMARY_MAX_LENGTH,
  ERROR_PROMPT_SUMMARY_MIN_LENGTH,
  ERROR_REASONS,
  ERROR_REASON_LABELS,
  type ErrorEntry,
  type ErrorReason,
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

export interface ErrorEntryFormValues {
  readonly subjectId: string;
  readonly topicId: string;
  readonly promptSummary: string;
  readonly expectedAnswerSummary: string;
  readonly reason: ErrorReason;
  readonly note: string;
  readonly questionId?: string;
}

export interface ErrorEntryDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly mode?: 'create' | 'edit';
  readonly initialEntry?: ErrorEntry | null;
  readonly prefill?: Partial<ErrorEntryFormValues> | null;
  readonly busy?: boolean;
  readonly onSubmit: (
    values: ErrorEntryFormValues,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
}

interface InnerFormProps {
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly mode: 'create' | 'edit';
  readonly initialEntry: ErrorEntry | null;
  readonly prefill: Partial<ErrorEntryFormValues> | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSubmit: ErrorEntryDialogProps['onSubmit'];
}

function ErrorEntryDialogForm({
  subjects,
  topics,
  mode,
  initialEntry,
  prefill,
  busy,
  onClose,
  onSubmit,
}: InnerFormProps) {
  const defaultSubjectId =
    initialEntry?.subjectId ?? prefill?.subjectId ?? subjects[0]?.id ?? '';
  const [subjectId, setSubjectId] = useState(defaultSubjectId);

  const defaultTopicId = useMemo(() => {
    const candidate = initialEntry?.topicId ?? prefill?.topicId;
    if (candidate) return candidate;
    return topics.find((t) => t.subjectId === defaultSubjectId)?.id ?? topics[0]?.id ?? '';
  }, [initialEntry?.topicId, prefill?.topicId, topics, defaultSubjectId]);

  const [topicId, setTopicId] = useState(defaultTopicId);
  const [promptSummary, setPromptSummary] = useState(
    initialEntry?.promptSummary ?? prefill?.promptSummary ?? '',
  );
  const [expectedAnswerSummary, setExpectedAnswerSummary] = useState(
    initialEntry?.expectedAnswerSummary ?? prefill?.expectedAnswerSummary ?? '',
  );
  const [reason, setReason] = useState<ErrorReason | ''>(
    initialEntry?.reason ?? prefill?.reason ?? '',
  );
  const [note, setNote] = useState(initialEntry?.note ?? prefill?.note ?? '');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filteredTopics = useMemo(() => {
    if (!subjectId) return topics;
    const matched = topics.filter((topic) => topic.subjectId === subjectId);
    return matched.length > 0 ? matched : topics;
  }, [subjectId, topics]);

  const effectiveTopicId = filteredTopics.some((t) => t.id === topicId)
    ? topicId
    : '';

  const summaryLength = promptSummary.trim().length;
  const noteLength = note.trim().length;
  const expectedLength = expectedAnswerSummary.trim().length;

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!subjectId.trim()) {
      setErrorMessage('Selecione uma matéria antes de salvar o erro.');
      return;
    }
    const chosenTopic = effectiveTopicId || topicId;
    if (!chosenTopic.trim()) {
      setErrorMessage('Selecione um tópico antes de salvar o erro.');
      return;
    }
    if (summaryLength < ERROR_PROMPT_SUMMARY_MIN_LENGTH) {
      setErrorMessage(
        `O resumo deve ter pelo menos ${ERROR_PROMPT_SUMMARY_MIN_LENGTH} caracteres.`,
      );
      return;
    }
    if (summaryLength > ERROR_PROMPT_SUMMARY_MAX_LENGTH) {
      setErrorMessage(
        `O resumo deve ter no máximo ${ERROR_PROMPT_SUMMARY_MAX_LENGTH} caracteres.`,
      );
      return;
    }
    if (expectedLength > ERROR_EXPECTED_ANSWER_MAX_LENGTH) {
      setErrorMessage(
        `A resposta esperada deve ter no máximo ${ERROR_EXPECTED_ANSWER_MAX_LENGTH} caracteres.`,
      );
      return;
    }
    if (!reason) {
      setErrorMessage('Selecione um dos 5 motivos de erro obrigatórios.');
      return;
    }
    if (noteLength > ERROR_NOTE_MAX_LENGTH) {
      setErrorMessage(`A anotação deve ter no máximo ${ERROR_NOTE_MAX_LENGTH} caracteres.`);
      return;
    }

    const questionId = initialEntry?.questionId ?? prefill?.questionId;
    const result = await onSubmit({
      subjectId: subjectId.trim(),
      topicId: chosenTopic.trim(),
      promptSummary,
      expectedAnswerSummary,
      reason,
      note,
      ...(questionId ? { questionId } : {}),
    });

    if (!result.ok) {
      setErrorMessage(result.error);
      return;
    }
    onClose();
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void handleFormSubmit(event)}
      className="flex flex-col gap-4"
    >
      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="err-dialog-subject" className="text-sm font-semibold text-foreground">
            Matéria
          </label>
          <select
            id="err-dialog-subject"
            value={subjectId}
            onChange={(event) => {
              const nextSubject = event.target.value;
              setSubjectId(nextSubject);
              const firstTopic = topics.find((t) => t.subjectId === nextSubject);
              setTopicId(firstTopic?.id ?? '');
              if (errorMessage) setErrorMessage(null);
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="">Selecione a matéria</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="err-dialog-topic" className="text-sm font-semibold text-foreground">
            Tópico
          </label>
          <select
            id="err-dialog-topic"
            value={effectiveTopicId || topicId}
            onChange={(event) => {
              setTopicId(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            className="guara-native-select min-h-10 w-full px-3 text-sm"
          >
            <option value="">Selecione o tópico</option>
            {filteredTopics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="err-dialog-summary" className="text-sm font-semibold text-foreground">
            Resumo da questão ou erro
          </label>
          <span
            className={
              summaryLength > ERROR_PROMPT_SUMMARY_MAX_LENGTH
                ? 'font-mono text-xs font-semibold tabular text-destructive'
                : 'font-mono text-xs tabular text-muted-foreground'
            }
          >
            {summaryLength}/{ERROR_PROMPT_SUMMARY_MAX_LENGTH}
          </span>
        </div>
        <textarea
          id="err-dialog-summary"
          rows={3}
          value={promptSummary}
          onChange={(event) => {
            setPromptSummary(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Ex.: Diferença entre anulação e revogação dos atos administrativos."
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="err-dialog-expected" className="text-sm font-semibold text-foreground">
          Resposta esperada (opcional)
        </label>
        <input
          id="err-dialog-expected"
          type="text"
          value={expectedAnswerSummary}
          onChange={(event) => setExpectedAnswerSummary(event.target.value)}
          placeholder="Ex.: Anulação opera efeitos ex tunc; revogação, ex nunc."
          className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold text-foreground">
          Motivo do erro
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ERROR_REASONS.map((option) => {
            const id = `err-dialog-reason-${option}`;
            const checked = reason === option;
            return (
              <label
                key={option}
                htmlFor={id}
                className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-secondary/60"
              >
                <input
                  id={id}
                  type="radio"
                  name="error-entry-reason"
                  value={option}
                  checked={checked}
                  onChange={() => {
                    setReason(option);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  className="size-4 accent-primary"
                />
                <span>{ERROR_REASON_LABELS[option]}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="err-dialog-note" className="text-sm font-semibold text-foreground">
            Anotação pessoal (opcional)
          </label>
          <span
            className={
              noteLength > ERROR_NOTE_MAX_LENGTH
                ? 'font-mono text-xs font-semibold tabular text-destructive'
                : 'font-mono text-xs tabular text-muted-foreground'
            }
          >
            {noteLength}/{ERROR_NOTE_MAX_LENGTH}
          </span>
        </div>
        <textarea
          id="err-dialog-note"
          rows={2}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Registre o ponto de atenção para acertar na próxima revisão."
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="sm" disabled={busy}>
          {mode === 'edit' ? 'Salvar alterações' : 'Salvar erro'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ErrorEntryDialog({
  open,
  onOpenChange,
  subjects,
  topics,
  mode = 'create',
  initialEntry = null,
  prefill = null,
  busy = false,
  onSubmit,
}: ErrorEntryDialogProps) {
  const formKey = `${mode}:${initialEntry?.id ?? 'new'}:${prefill?.questionId ?? ''}:${open ? 'open' : 'closed'}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[min(94vw,38rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode === 'edit' ? 'Editar registro de erro' : 'Registrar erro'}
          </DialogTitle>
          <DialogDescription>
            Classifique o motivo do erro para agendar revisões no ciclo 1, 3 e 7 dias.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <ErrorEntryDialogForm
            key={formKey}
            subjects={subjects}
            topics={topics}
            mode={mode}
            initialEntry={initialEntry}
            prefill={prefill}
            busy={busy}
            onClose={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

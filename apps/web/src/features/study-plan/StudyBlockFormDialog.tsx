import { useMemo, useState, type FormEvent } from 'react';
import {
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MIN_MINUTES,
  type StudyBlock,
  type StudyBlockWeight,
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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  ToggleGroup,
  ToggleGroupItem,
} from '@guara/design-system';
import { StudyBlockManualFormSchema } from '@guara/shared-schemas';

export interface StudyBlockFormDialogProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly editingBlock?: StudyBlock | null;
  readonly defaultDate: string;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (input: {
    readonly blockId?: string;
    readonly subjectId: string;
    readonly topicId?: string;
    readonly title: string;
    readonly plannedDate: string;
    readonly plannedMinutes: number;
    readonly weight: StudyBlockWeight;
    readonly notes?: string;
  }) => Promise<void>;
}

interface StudyBlockFieldsProps {
  readonly busy: boolean;
  readonly editingBlock: StudyBlock | null;
  readonly defaultDate: string;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly onClose: () => void;
  readonly onSave: StudyBlockFormDialogProps['onSave'];
}

function StudyBlockFields({
  busy,
  editingBlock,
  defaultDate,
  subjects,
  topics,
  onClose,
  onSave,
}: StudyBlockFieldsProps) {
  const [subjectId, setSubjectId] = useState(editingBlock?.subjectId ?? subjects[0]?.id ?? '');
  const [topicId, setTopicId] = useState(editingBlock?.topicId ?? '');
  const [title, setTitle] = useState(editingBlock?.title ?? '');
  const [plannedDate, setPlannedDate] = useState(editingBlock?.plannedDate ?? defaultDate);
  const [minutesInput, setMinutesInput] = useState(String(editingBlock?.plannedMinutes ?? 60));
  const [weight, setWeight] = useState<StudyBlockWeight>(editingBlock?.weight ?? 'medium');
  const [notes, setNotes] = useState(editingBlock?.notes ?? '');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const subjectTopics = useMemo(
    () => topics.filter((topic) => topic.subjectId === subjectId),
    [subjectId, topics],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const parsedMinutes = /^\d+$/.test(minutesInput.trim())
      ? Number.parseInt(minutesInput.trim(), 10)
      : Number.NaN;

    const validation = StudyBlockManualFormSchema.safeParse({
      subjectId,
      ...(topicId ? { topicId } : {}),
      title,
      plannedDate,
      plannedMinutes: parsedMinutes,
      weight,
      ...(notes.trim() ? { notes } : {}),
    });

    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Revise os campos do bloco antes de salvar.',
      );
      return;
    }

    try {
      await onSave({
        ...(editingBlock ? { blockId: editingBlock.id } : {}),
        subjectId: validation.data.subjectId,
        ...(validation.data.topicId ? { topicId: validation.data.topicId } : {}),
        title: validation.data.title,
        plannedDate: validation.data.plannedDate,
        plannedMinutes: validation.data.plannedMinutes,
        weight: validation.data.weight,
        ...(validation.data.notes ? { notes: validation.data.notes } : {}),
      });
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível salvar o bloco.',
      );
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="block-subject">Matéria</FieldLabel>
          <select
            id="block-subject"
            value={subjectId}
            disabled={busy}
            onChange={(event) => {
              const nextSubjectId = event.target.value;
              setSubjectId(nextSubjectId);
              setTopicId('');
              if (errorMessage) setErrorMessage(null);
            }}
            className="guara-native-select h-10 w-full px-3 text-sm"
          >
            <option value="">Selecione uma matéria…</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </Field>

        <Field>
          <FieldLabel htmlFor="block-topic">Tópico (opcional)</FieldLabel>
          <select
            id="block-topic"
            value={topicId}
            disabled={busy || !subjectId}
            onChange={(event) => {
              const nextTopicId = event.target.value;
              setTopicId(nextTopicId);
              if (!editingBlock && !title.trim() && nextTopicId) {
                const subj = subjects.find((item) => item.id === subjectId);
                const top = subjectTopics.find((item) => item.id === nextTopicId);
                if (subj && top) {
                  setTitle(`${subj.name}: ${top.name}`);
                  setWeight(top.weight);
                }
              }
            }}
            className="guara-native-select h-10 w-full px-3 text-sm"
          >
            <option value="">Sem tópico específico</option>
            {subjectTopics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </select>
        </Field>

        <Field>
          <FieldLabel htmlFor="block-title">Título do bloco</FieldLabel>
          <Input
            id="block-title"
            value={title}
            disabled={busy}
            placeholder="Ex.: Direito Administrativo: Atos Administrativos"
            onChange={(event) => {
              setTitle(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
          />
          <FieldDescription>
            Evite nomes de dias da semana no título para facilitar o reagendamento.
          </FieldDescription>
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="block-date">Data</FieldLabel>
            <Input
              id="block-date"
              type="date"
              value={plannedDate}
              disabled={busy}
              onChange={(event) => {
                setPlannedDate(event.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="block-minutes">Duração (minutos)</FieldLabel>
            <Input
              id="block-minutes"
              type="number"
              min={STUDY_PLAN_MIN_MINUTES}
              max={STUDY_PLAN_MAX_MINUTES}
              value={minutesInput}
              disabled={busy}
              className="font-mono tabular"
              onChange={(event) => {
                setMinutesInput(event.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
            />
          </Field>
        </div>

        <Field>
          <FieldLabel id="block-weight-label">Peso</FieldLabel>
          <ToggleGroup
            aria-labelledby="block-weight-label"
            value={[weight]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === 'high' || next === 'medium' || next === 'low') {
                setWeight(next);
              }
            }}
          >
            <ToggleGroupItem value="high">Alta</ToggleGroupItem>
            <ToggleGroupItem value="medium">Média</ToggleGroupItem>
            <ToggleGroupItem value="low">Baixa</ToggleGroupItem>
          </ToggleGroup>
        </Field>

        <Field>
          <FieldLabel htmlFor="block-notes">Nota curta (opcional)</FieldLabel>
          <textarea
            id="block-notes"
            rows={2}
            value={notes}
            disabled={busy}
            placeholder="Ex.: Resolver 15 questões e revisar anotações."
            onChange={(event) => {
              setNotes(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            className="min-h-16 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
          />
        </Field>
      </FieldGroup>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? 'Salvando…' : editingBlock ? 'Salvar alterações' : 'Salvar bloco'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function StudyBlockFormDialog({
  open,
  busy = false,
  editingBlock = null,
  defaultDate,
  subjects,
  topics,
  onOpenChange,
  onSave,
}: StudyBlockFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,34rem)]">
        <DialogHeader>
          <DialogTitle>
            {editingBlock ? 'Editar bloco de estudo' : 'Adicionar bloco manual'}
          </DialogTitle>
          <DialogDescription>
            Vincule o bloco a uma matéria e defina a duração entre {STUDY_PLAN_MIN_MINUTES} e{' '}
            {STUDY_PLAN_MAX_MINUTES} minutos.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <StudyBlockFields
            key={editingBlock?.id ?? `new-${defaultDate}`}
            busy={busy}
            editingBlock={editingBlock}
            defaultDate={defaultDate}
            subjects={subjects}
            topics={topics}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

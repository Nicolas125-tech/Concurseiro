import { useState, type FormEvent } from 'react';
import type { CatalogTopicSuggestion, TopicWeight } from '@guara/core';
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
import { SubjectFormSchema, TopicFormSchema } from '@guara/shared-schemas';

export interface SubjectFormDialogProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly existingSubjectNames: readonly string[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (input: { readonly name: string; readonly weight: TopicWeight }) => Promise<void>;
}

interface SubjectFormFieldsProps {
  readonly busy: boolean;
  readonly existingSubjectNames: readonly string[];
  readonly onClose: () => void;
  readonly onSave: (input: { readonly name: string; readonly weight: TopicWeight }) => Promise<void>;
}

function SubjectFormFields({
  busy,
  existingSubjectNames,
  onClose,
  onSave,
}: SubjectFormFieldsProps) {
  const [name, setName] = useState('');
  const [weight, setWeight] = useState<TopicWeight>('high');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const validation = SubjectFormSchema.safeParse({ name, weight });
    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Informe um nome válido para a matéria.',
      );
      return;
    }

    try {
      await onSave(validation.data);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível adicionar a matéria.',
      );
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <FieldGroup>
        <Field invalid={Boolean(errorMessage)}>
          <FieldLabel htmlFor="syllabus-subject-name">Nome da matéria</FieldLabel>
          <Input
            id="syllabus-subject-name"
            list="syllabus-subject-suggestions"
            value={name}
            disabled={busy}
            autoComplete="off"
            placeholder="Ex.: Direito Administrativo"
            aria-invalid={errorMessage ? true : undefined}
            aria-describedby={errorMessage ? 'syllabus-subject-error' : 'syllabus-subject-hint'}
            onChange={(event) => {
              setName(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
              }
            }}
          />
          <datalist id="syllabus-subject-suggestions">
            {existingSubjectNames.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <FieldDescription id="syllabus-subject-hint">
            Matérias com o mesmo nome são compartilhadas entre seus concursos ativos.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel id="syllabus-subject-weight-label">Peso inicial</FieldLabel>
          <ToggleGroup
            aria-labelledby="syllabus-subject-weight-label"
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
      </FieldGroup>

      {errorMessage ? (
        <p
          id="syllabus-subject-error"
          role="alert"
          className="text-sm font-medium text-destructive"
        >
          {errorMessage}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? 'Adicionando…' : 'Salvar matéria'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SubjectFormDialog({
  open,
  busy = false,
  existingSubjectNames,
  onOpenChange,
  onSave,
}: SubjectFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,30rem)]">
        <DialogHeader>
          <DialogTitle>Adicionar matéria</DialogTitle>
          <DialogDescription>
            Adicione uma nova matéria ou reutilize uma já cadastrada em outro concurso.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <SubjectFormFields
            busy={busy}
            existingSubjectNames={existingSubjectNames}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export interface TopicFormDialogProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly defaultSubjectName: string;
  readonly catalogSuggestions: readonly CatalogTopicSuggestion[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (input: {
    readonly subjectName: string;
    readonly name: string;
    readonly weight: TopicWeight;
  }) => Promise<void>;
}

interface TopicFormFieldsProps {
  readonly busy: boolean;
  readonly defaultSubjectName: string;
  readonly catalogSuggestions: readonly CatalogTopicSuggestion[];
  readonly onClose: () => void;
  readonly onSave: (input: {
    readonly subjectName: string;
    readonly name: string;
    readonly weight: TopicWeight;
  }) => Promise<void>;
}

function TopicFormFields({
  busy,
  defaultSubjectName,
  catalogSuggestions,
  onClose,
  onSave,
}: TopicFormFieldsProps) {
  const [subjectName, setSubjectName] = useState(defaultSubjectName);
  const [name, setName] = useState('');
  const [weight, setWeight] = useState<TopicWeight>('high');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);

  const uniqueSubjects = Array.from(
    new Set([
      ...(defaultSubjectName ? [defaultSubjectName] : []),
      ...catalogSuggestions.map((item) => item.subjectName),
    ]),
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const matchingTopics = catalogSuggestions
    .filter(
      (item) =>
        subjectName.trim().length === 0 ||
        item.subjectName.toLowerCase() === subjectName.trim().toLowerCase(),
    )
    .map((item) => item.topicName);
  const uniqueTopics = Array.from(new Set(matchingTopics));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInvalidField(null);

    const validation = TopicFormSchema.safeParse({ subjectName, name, weight });
    if (!validation.success) {
      const issue = validation.error.issues[0];
      const fieldName = typeof issue?.path[0] === 'string' ? issue.path[0] : null;
      setInvalidField(fieldName);
      setErrorMessage(issue?.message ?? 'Revise os campos do tópico antes de salvar.');
      return;
    }

    try {
      await onSave(validation.data);
      onClose();
    } catch (error) {
      setInvalidField('name');
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível adicionar o tópico.',
      );
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <FieldGroup>
        <Field invalid={invalidField === 'subjectName'}>
          <FieldLabel htmlFor="syllabus-topic-subject">Matéria</FieldLabel>
          <Input
            id="syllabus-topic-subject"
            list="syllabus-topic-subject-list"
            value={subjectName}
            disabled={busy}
            autoComplete="off"
            placeholder="Ex.: Direito Administrativo"
            aria-invalid={invalidField === 'subjectName' ? true : undefined}
            aria-describedby={invalidField === 'subjectName' ? 'syllabus-topic-error' : undefined}
            onChange={(event) => {
              setSubjectName(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
          <datalist id="syllabus-topic-subject-list">
            {uniqueSubjects.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </Field>

        <Field invalid={invalidField === 'name'}>
          <FieldLabel htmlFor="syllabus-topic-name">Nome do tópico</FieldLabel>
          <Input
            id="syllabus-topic-name"
            list="syllabus-topic-name-list"
            value={name}
            disabled={busy}
            autoComplete="off"
            placeholder="Ex.: Atos Administrativos"
            aria-invalid={invalidField === 'name' ? true : undefined}
            aria-describedby={
              invalidField === 'name' ? 'syllabus-topic-error' : 'syllabus-topic-hint'
            }
            onChange={(event) => {
              setName(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
          <datalist id="syllabus-topic-name-list">
            {uniqueTopics.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <FieldDescription id="syllabus-topic-hint">
            Se o mesmo tópico já existir em outro concurso, o avanço será sincronizado por padrão.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel id="syllabus-topic-weight-label">Peso neste concurso</FieldLabel>
          <ToggleGroup
            aria-labelledby="syllabus-topic-weight-label"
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
      </FieldGroup>

      {errorMessage ? (
        <p
          id="syllabus-topic-error"
          role="alert"
          className="text-sm font-medium text-destructive"
        >
          {errorMessage}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? 'Adicionando…' : 'Salvar tópico'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function TopicFormDialog({
  open,
  busy = false,
  defaultSubjectName,
  catalogSuggestions,
  onOpenChange,
  onSave,
}: TopicFormDialogProps) {
  const formKey = open ? `topic-${defaultSubjectName}` : 'closed';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,32rem)]">
        <DialogHeader>
          <DialogTitle>Adicionar tópico</DialogTitle>
          <DialogDescription>
            Cadastre um tópico no concurso ativo com peso próprio.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <TopicFormFields
            key={formKey}
            busy={busy}
            defaultSubjectName={defaultSubjectName}
            catalogSuggestions={catalogSuggestions}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

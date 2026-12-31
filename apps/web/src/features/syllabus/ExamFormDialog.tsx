import { useState, type FormEvent } from 'react';
import {
  resolveScoringMode,
  type ExamLevelOption,
  type ExamProfile,
  type ScoringMode,
  type UpsertExamProfileInput,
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
import { SyllabusExamProfileFormSchema } from '@guara/shared-schemas';

export interface ExamFormDialogProps {
  readonly open: boolean;
  readonly editingExam: ExamProfile | null;
  readonly busy?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (input: UpsertExamProfileInput) => Promise<void>;
}

interface ExamFormFieldsProps {
  readonly editingExam: ExamProfile | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: UpsertExamProfileInput) => Promise<void>;
}

function ExamFormFields({ editingExam, busy, onClose, onSave }: ExamFormFieldsProps) {
  const [name, setName] = useState(editingExam?.name ?? '');
  const [board, setBoard] = useState(editingExam?.board ?? '');
  const [examDate, setExamDate] = useState(editingExam?.examDate ?? '');
  const [cutoffScore, setCutoffScore] = useState(
    editingExam?.cutoffScore !== undefined && editingExam?.cutoffScore !== null
      ? String(editingExam.cutoffScore)
      : '',
  );
  const [scoringMode, setScoringMode] = useState<ScoringMode>(
    editingExam ? resolveScoringMode(editingExam) : 'standard',
  );
  const [level, setLevel] = useState<ExamLevelOption>(editingExam?.level ?? 'superior');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInvalidField(null);

    const trimmedDate = examDate.trim();
    const trimmedCutoff = cutoffScore.trim();
    const parsedCutoff = trimmedCutoff.length === 0 ? null : Number(trimmedCutoff);

    const payload = {
      name,
      ...(board.trim().length > 0 ? { board } : {}),
      examDate: trimmedDate.length > 0 ? trimmedDate : null,
      cutoffScore: parsedCutoff,
      scoringMode,
      level,
    };

    const validation = SyllabusExamProfileFormSchema.safeParse(payload);
    if (!validation.success) {
      const issue = validation.error.issues[0];
      const fieldName = typeof issue?.path[0] === 'string' ? issue.path[0] : null;
      setInvalidField(fieldName);
      setErrorMessage(issue?.message ?? 'Revise os dados do concurso antes de salvar.');
      return;
    }

    try {
      await onSave({
        name: validation.data.name,
        ...(validation.data.board ? { board: validation.data.board } : {}),
        examDate: validation.data.examDate ?? null,
        cutoffScore: validation.data.cutoffScore ?? null,
        scoringMode: validation.data.scoringMode,
        level: validation.data.level,
      });
      onClose();
    } catch (error) {
      setInvalidField('name');
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível salvar o concurso.',
      );
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field invalid={invalidField === 'name'} className="sm:col-span-2">
          <FieldLabel htmlFor="syllabus-exam-name">Nome do concurso</FieldLabel>
          <Input
            id="syllabus-exam-name"
            value={name}
            disabled={busy}
            autoComplete="off"
            placeholder="Ex.: TRF 4ª Região"
            aria-invalid={invalidField === 'name' ? true : undefined}
            aria-describedby={invalidField === 'name' ? 'syllabus-exam-error' : undefined}
            onChange={(event) => {
              setName(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
        </Field>

        <Field invalid={invalidField === 'board'}>
          <FieldLabel htmlFor="syllabus-exam-board">Banca (opcional)</FieldLabel>
          <Input
            id="syllabus-exam-board"
            value={board}
            disabled={busy}
            autoComplete="off"
            placeholder="Ex.: FCC, Cebraspe, FGV"
            aria-invalid={invalidField === 'board' ? true : undefined}
            aria-describedby={invalidField === 'board' ? 'syllabus-exam-error' : undefined}
            onChange={(event) => {
              setBoard(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
        </Field>

        <Field invalid={invalidField === 'examDate'}>
          <FieldLabel htmlFor="syllabus-exam-date">Data da prova (opcional)</FieldLabel>
          <Input
            id="syllabus-exam-date"
            type="text"
            inputMode="numeric"
            value={examDate}
            disabled={busy}
            placeholder="AAAA-MM-DD"
            aria-invalid={invalidField === 'examDate' ? true : undefined}
            aria-describedby={
              invalidField === 'examDate' ? 'syllabus-exam-error' : 'syllabus-exam-date-hint'
            }
            onChange={(event) => {
              setExamDate(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
          <FieldDescription id="syllabus-exam-date-hint">
            Use o formato AAAA-MM-DD.
          </FieldDescription>
        </Field>

        <Field invalid={invalidField === 'cutoffScore'}>
          <FieldLabel htmlFor="syllabus-exam-cutoff">Nota de corte (0 a 100)</FieldLabel>
          <Input
            id="syllabus-exam-cutoff"
            type="number"
            step="0.5"
            value={cutoffScore}
            disabled={busy}
            placeholder="Ex.: 75"
            aria-invalid={invalidField === 'cutoffScore' ? true : undefined}
            aria-describedby={invalidField === 'cutoffScore' ? 'syllabus-exam-error' : undefined}
            onChange={(event) => {
              setCutoffScore(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
        </Field>

        <Field>
          <FieldLabel id="syllabus-exam-level-label">Nível</FieldLabel>
          <ToggleGroup
            aria-labelledby="syllabus-exam-level-label"
            value={[level]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === 'medio' || next === 'superior') {
                setLevel(next);
              }
            }}
          >
            <ToggleGroupItem value="medio">Médio</ToggleGroupItem>
            <ToggleGroupItem value="superior">Superior</ToggleGroupItem>
          </ToggleGroup>
        </Field>

        <Field className="sm:col-span-2">
          <FieldLabel id="syllabus-exam-scoring-label">Critério de correção</FieldLabel>
          <ToggleGroup
            aria-labelledby="syllabus-exam-scoring-label"
            value={[scoringMode]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === 'standard' || next === 'cebraspe') {
                setScoringMode(next);
              }
            }}
          >
            <ToggleGroupItem value="standard">Padrão</ToggleGroupItem>
            <ToggleGroupItem value="cebraspe">Cebraspe (Certo/Errado)</ToggleGroupItem>
          </ToggleGroup>
        </Field>
      </FieldGroup>

      {errorMessage ? (
        <p
          id="syllabus-exam-error"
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
          {busy ? 'Salvando…' : editingExam ? 'Salvar alterações' : 'Salvar concurso'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ExamFormDialog({
  open,
  editingExam,
  busy = false,
  onOpenChange,
  onSave,
}: ExamFormDialogProps) {
  const formKey = open ? (editingExam?.id ?? 'new-exam') : 'closed';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,36rem)]">
        <DialogHeader>
          <DialogTitle>
            {editingExam ? 'Editar concurso' : 'Novo concurso'}
          </DialogTitle>
          <DialogDescription>
            Cada concurso mantém banca, data e nota de corte próprias, compartilhando matérias e
            tópicos com os demais editais ativos.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <ExamFormFields
            key={formKey}
            editingExam={editingExam}
            busy={busy}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

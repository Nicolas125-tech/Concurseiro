import { Trash2, Upload } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import {
  STUDY_PLAN_MAX_IMPORT_BYTES,
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MIN_MINUTES,
  hasCsvFormulaPrefix,
  isValidCivilDate,
  parsePlanImport,
  sanitizeBlockTitle,
  type ImportPlanBlockDraft,
  type StudyBlockWeight,
  type Subject,
  type Topic,
} from '@guara/core';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
} from '@guara/design-system';
import { PlanImportCommitSchema } from '@guara/shared-schemas';

export interface ImportPlanDialogProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onCommit: (
    rows: readonly ImportPlanBlockDraft[],
  ) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}

interface EditableImportRow {
  readonly key: string;
  readonly plannedDate: string;
  readonly subjectId: string;
  readonly topicId: string;
  readonly title: string;
  readonly plannedMinutes: string;
  readonly weight: StudyBlockWeight;
  readonly notes: string;
  readonly formulaNeutralized: boolean;
  readonly rowError: string | null;
}

function validateEditableRow(row: EditableImportRow): string | null {
  if (
    row.formulaNeutralized ||
    hasCsvFormulaPrefix(row.title.trim()) ||
    hasCsvFormulaPrefix(row.notes.trim())
  ) {
    return 'Remova o prefixo de fórmula (=, +, -, @) ou apague esta linha.';
  }
  if (!isValidCivilDate(row.plannedDate)) {
    return 'Data inválida. Use AAAA-MM-DD.';
  }
  if (!row.subjectId.trim()) {
    return 'Selecione uma matéria.';
  }
  if (!row.title.trim()) {
    return 'Informe o título do bloco.';
  }
  const minutes = /^\d+$/.test(row.plannedMinutes.trim())
    ? Number.parseInt(row.plannedMinutes.trim(), 10)
    : Number.NaN;
  if (
    !Number.isInteger(minutes) ||
    minutes < STUDY_PLAN_MIN_MINUTES ||
    minutes > STUDY_PLAN_MAX_MINUTES
  ) {
    return `Duração entre ${STUDY_PLAN_MIN_MINUTES} e ${STUDY_PLAN_MAX_MINUTES} min.`;
  }
  return null;
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.readAsText(file, 'utf-8');
  });
}

interface ImportPlanFieldsProps {
  readonly busy: boolean;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly onClose: () => void;
  readonly onCommit: ImportPlanDialogProps['onCommit'];
}

function ImportPlanFields({
  busy,
  subjects,
  topics,
  onClose,
  onCommit,
}: ImportPlanFieldsProps) {
  const [rawText, setRawText] = useState('');
  const [previewRows, setPreviewRows] = useState<EditableImportRow[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function parseText(input: string) {
    setErrorMessage(null);
    const parsed = parsePlanImport(input, subjects, topics);
    if (parsed.globalError) {
      setPreviewRows(null);
      setErrorMessage(parsed.globalError);
      return;
    }

    const mapped: EditableImportRow[] = parsed.rows.map((row) => {
      const next: EditableImportRow = {
        key: `imp-${row.rowNumber}-${row.plannedDate}`,
        plannedDate: row.plannedDate,
        subjectId: row.subjectId ?? '',
        topicId: row.topicId ?? '',
        title: row.title || row.subjectName,
        plannedMinutes: String(row.plannedMinutes),
        weight: row.weight,
        notes: row.notes ?? '',
        formulaNeutralized: row.formulaNeutralized,
        rowError: row.errors[0] ?? null,
      };
      return next;
    });

    setPreviewRows(mapped);
    if (parsed.errorCount > 0) {
      setErrorMessage(
        `${parsed.errorCount} ${parsed.errorCount === 1 ? 'linha precisa' : 'linhas precisam'} de ajuste antes de salvar.`,
      );
    }
  }

  async function handleFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    setErrorMessage(null);
    setPreviewRows(null);

    if (file.size > STUDY_PLAN_MAX_IMPORT_BYTES) {
      setErrorMessage('O arquivo excede o limite máximo permitido de 1 MB.');
      return;
    }

    try {
      const content = await readFileAsText(file);
      setRawText(content);
      parseText(content);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Falha ao ler o arquivo selecionado.',
      );
    }
  }

  function updateRow(key: string, patch: Partial<EditableImportRow>) {
    setPreviewRows((prev) => {
      if (!prev) return prev;
      return prev.map((row) => {
        if (row.key !== key) return row;
        const nextTitle = patch.title ?? row.title;
        const nextNotes = patch.notes ?? row.notes;
        const cleanedTitle = nextTitle.trim();
        const cleanedNotes = nextNotes.trim();
        const nextFormulaFlag =
          patch.title !== undefined || patch.notes !== undefined
            ? hasCsvFormulaPrefix(cleanedTitle) ||
              hasCsvFormulaPrefix(cleanedNotes) ||
              (row.formulaNeutralized &&
                (cleanedTitle.startsWith("'") || cleanedNotes.startsWith("'")))
            : row.formulaNeutralized;
        const merged: EditableImportRow = {
          ...row,
          ...patch,
          formulaNeutralized: nextFormulaFlag,
        };
        return {
          ...merged,
          rowError: validateEditableRow(merged),
        };
      });
    });
    if (errorMessage) {
      setErrorMessage(null);
    }
  }

  function removeRow(key: string) {
    setPreviewRows((prev) => {
      if (!prev) return prev;
      const next = prev.filter((row) => row.key !== key);
      return next.length > 0 ? next : null;
    });
    setErrorMessage(null);
  }

  async function handleConfirm() {
    if (!previewRows || previewRows.length === 0) {
      setErrorMessage('Analise um cronograma antes de confirmar a importação.');
      return;
    }

    const firstRowError = previewRows.find((row) => row.rowError !== null);
    if (firstRowError) {
      setErrorMessage(firstRowError.rowError ?? 'Corrija as linhas pendentes antes de salvar.');
      return;
    }

    const drafts = previewRows.map((row) => {
      const minutes = /^\d+$/.test(row.plannedMinutes.trim())
        ? Number.parseInt(row.plannedMinutes.trim(), 10)
        : Number.NaN;
      return {
        plannedDate: row.plannedDate.trim(),
        subjectId: row.subjectId.trim(),
        ...(row.topicId.trim() ? { topicId: row.topicId.trim() } : {}),
        title: sanitizeBlockTitle(row.title),
        plannedMinutes: minutes,
        weight: row.weight,
        ...(row.notes.trim() ? { notes: row.notes.trim() } : {}),
      };
    });

    const validation = PlanImportCommitSchema.safeParse({ rows: drafts });
    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Corrija as linhas inválidas antes de importar.',
      );
      return;
    }

    const result = await onCommit(
      validation.data.rows.map((row) => ({
        plannedDate: row.plannedDate,
        subjectId: row.subjectId,
        ...(row.topicId ? { topicId: row.topicId } : {}),
        title: row.title,
        plannedMinutes: row.plannedMinutes,
        weight: row.weight,
        ...(row.notes ? { notes: row.notes } : {}),
      })),
    );
    if (!result.ok) {
      setErrorMessage(result.error ?? 'Não foi possível importar os blocos.');
      return;
    }
    onClose();
  }

  const validCount = previewRows ? previewRows.filter((row) => !row.rowError).length : 0;
  const pendingCount = previewRows ? previewRows.length - validCount : 0;

  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="plan-import-file">Enviar arquivo (.csv ou .txt)</FieldLabel>
        <input
          id="plan-import-file"
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          disabled={busy}
          onChange={(event) => void handleFileSelected(event)}
          className="block w-full cursor-pointer rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-secondary-foreground"
        />
        <FieldDescription>
          Limite de 1 MB e 200 linhas. Formato esperado: data, matéria, tópico, minutos.
        </FieldDescription>
      </Field>

      <Field>
        <FieldLabel htmlFor="plan-import-text">Ou cole as linhas abaixo</FieldLabel>
        <textarea
          id="plan-import-text"
          rows={4}
          value={rawText}
          disabled={busy}
          placeholder={'data,materia,topico,minutos\n2026-12-31,Direito Administrativo,Atos Administrativos,60'}
          onChange={(event) => {
            setRawText(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          className="min-h-24 w-full rounded-md border border-input bg-card px-3 py-2 font-mono text-xs text-foreground"
        />
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => parseText(rawText)}
        >
          Analisar cronograma
        </Button>
      </div>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {previewRows ? (
        <div
          data-testid="plan-import-preview"
          className="flex max-h-72 flex-col gap-3 overflow-y-auto border-t border-border pt-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">
              Prévia editável
            </span>
            <Badge variant={pendingCount > 0 ? 'warning' : 'success'}>
              {validCount} válidas · {pendingCount} com pendência
            </Badge>
          </div>

          <ul className="flex flex-col divide-y divide-border">
            {previewRows.map((row, index) => (
              <li
                key={row.key}
                data-testid={`import-preview-row-${index + 1}`}
                className="flex flex-col gap-2 py-3"
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label className="sr-only" htmlFor={`imp-date-${row.key}`}>
                      Data da linha {index + 1}
                    </label>
                    <Input
                      id={`imp-date-${row.key}`}
                      type="date"
                      value={row.plannedDate}
                      disabled={busy}
                      aria-label={`Data da linha ${index + 1}`}
                      onChange={(event) =>
                        updateRow(row.key, { plannedDate: event.target.value })
                      }
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="sr-only" htmlFor={`imp-subject-${row.key}`}>
                      Matéria da linha {index + 1}
                    </label>
                    <select
                      id={`imp-subject-${row.key}`}
                      value={row.subjectId}
                      disabled={busy}
                      aria-label={`Matéria da linha ${index + 1}`}
                      onChange={(event) =>
                        updateRow(row.key, { subjectId: event.target.value, topicId: '' })
                      }
                      className="guara-native-select h-10 w-full px-2 text-xs"
                    >
                      <option value="">Selecionar matéria…</option>
                      {subjects.map((subject) => (
                        <option key={subject.id} value={subject.id}>
                          {subject.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="sr-only" htmlFor={`imp-title-${row.key}`}>
                      Título da linha {index + 1}
                    </label>
                    <Input
                      id={`imp-title-${row.key}`}
                      type="text"
                      value={row.title}
                      disabled={busy}
                      aria-label={`Título da linha ${index + 1}`}
                      onChange={(event) => updateRow(row.key, { title: event.target.value })}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 sm:col-span-3">
                    <label className="sr-only" htmlFor={`imp-min-${row.key}`}>
                      Minutos da linha {index + 1}
                    </label>
                    <Input
                      id={`imp-min-${row.key}`}
                      type="number"
                      min={STUDY_PLAN_MIN_MINUTES}
                      max={STUDY_PLAN_MAX_MINUTES}
                      value={row.plannedMinutes}
                      disabled={busy}
                      aria-label={`Minutos da linha ${index + 1}`}
                      className="font-mono tabular"
                      onChange={(event) =>
                        updateRow(row.key, { plannedMinutes: event.target.value })
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={`Remover linha ${index + 1}`}
                      onClick={() => removeRow(row.key)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {row.rowError && !(pendingCount === 1 && errorMessage === row.rowError) ? (
                  <p className="text-xs font-medium text-destructive">{row.rowError}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button
          type="button"
          variant="default"
          size="md"
          disabled={busy || !previewRows || previewRows.length === 0}
          onClick={() => void handleConfirm()}
        >
          <Upload data-icon="inline-start" aria-hidden="true" />
          {busy ? 'Salvando…' : 'Confirmar importação'}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function ImportPlanDialog({
  open,
  busy = false,
  subjects,
  topics,
  onOpenChange,
  onCommit,
}: ImportPlanDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(96vw,48rem)]">
        <DialogHeader>
          <DialogTitle>Importar cronograma</DialogTitle>
          <DialogDescription>
            Envie um arquivo CSV/TXT ou cole suas linhas. Revise e edite a prévia antes de
            gravar.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <ImportPlanFields
            busy={busy}
            subjects={subjects}
            topics={topics}
            onClose={() => onOpenChange(false)}
            onCommit={onCommit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

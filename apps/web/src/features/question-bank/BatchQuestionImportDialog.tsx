import { CheckCircle2, Loader2, Upload } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent, type MutableRefObject } from 'react';
import type {
  ClockPort,
  IdGeneratorPort,
  QuestionSearchPort,
  StoragePort,
} from '@guara/core/ports';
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
  FieldLabel,
  cn,
} from '@guara/design-system';
import {
  commitQuestionBatchImport,
  previewQuestionBatchImport,
  validateBatchImportFile,
  type BatchCommitResult,
  type BatchImportFormat,
  type BatchImportStep,
  type BatchPreviewPayload,
} from '../../lib/question-batch-client';
import { BatchPreviewTable } from './BatchPreviewTable';

export interface BatchQuestionImportDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly storage: StoragePort;
  readonly searchPort?: QuestionSearchPort;
  readonly accountId: string;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly onImported?: (result: BatchCommitResult) => Promise<void> | void;
  readonly onActivitiesChanged?: () => Promise<void> | void;
}

interface BatchImportBodyProps extends Omit<BatchQuestionImportDialogProps, 'open' | 'onOpenChange'> {
  readonly committingRef: MutableRefObject<boolean>;
  readonly onRequestClose: () => void;
}

function BatchQuestionImportBody({
  storage,
  searchPort,
  accountId,
  clock,
  idGenerator,
  onImported,
  onActivitiesChanged,
  committingRef,
  onRequestClose,
}: BatchImportBodyProps) {
  const fileInputId = useId();
  const textareaId = useId();
  const formatGroupId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<BatchImportStep>('input');
  const [rawFormat, setRawFormat] = useState<BatchImportFormat>('json');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [busyPreview, setBusyPreview] = useState(false);
  const [previewPayload, setPreviewPayload] = useState<BatchPreviewPayload | null>(null);
  const [selectedRowIndices, setSelectedRowIndices] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [commitResult, setCommitResult] = useState<BatchCommitResult | null>(null);

  function clearFileInput() {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setSelectedFile(null);
  }

  function handleClose() {
    if (committingRef.current) {
      return;
    }
    clearFileInput();
    onRequestClose();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const validation = validateBatchImportFile(file);
    if (!validation.ok) {
      event.target.value = '';
      setSelectedFile(null);
      setErrorMessage(validation.message);
      return;
    }

    setRawFormat(validation.format);
    setSelectedFile(file);
  }

  async function handleGeneratePreview() {
    setErrorMessage(null);
    let contentToParse = rawText;
    let formatToUse = rawFormat;

    if (selectedFile) {
      const validation = validateBatchImportFile(selectedFile);
      if (!validation.ok) {
        clearFileInput();
        setErrorMessage(validation.message);
        return;
      }
      formatToUse = validation.format;
      try {
        contentToParse = await selectedFile.text();
      } catch {
        clearFileInput();
        setErrorMessage('Não foi possível ler o arquivo selecionado.');
        return;
      }
    }

    setBusyPreview(true);
    try {
      const outcome = await previewQuestionBatchImport({
        storage,
        clock,
        idGenerator,
        accountId,
        rawText: contentToParse,
        format: formatToUse,
      });

      if (!outcome.ok) {
        if (selectedFile) {
          clearFileInput();
        }
        setErrorMessage(outcome.message);
        return;
      }

      const initialSelection = new Set<number>();
      for (const row of outcome.payload.rows) {
        if (row.status === 'added') {
          initialSelection.add(row.rowIndex);
        }
      }

      setPreviewPayload(outcome.payload);
      setSelectedRowIndices(initialSelection);
      setStep('preview');
    } catch (error) {
      if (selectedFile) {
        clearFileInput();
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível validar o lote informado.',
      );
    } finally {
      setBusyPreview(false);
    }
  }

  function handleToggleRow(rowIndex: number) {
    setSelectedRowIndices((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) {
        next.delete(rowIndex);
      } else {
        next.add(rowIndex);
      }
      return next;
    });
  }

  function handleToggleAllValid(checked: boolean) {
    if (!previewPayload) {
      return;
    }
    if (!checked) {
      setSelectedRowIndices(new Set());
      return;
    }
    const next = new Set<number>();
    for (const row of previewPayload.rows) {
      if (row.status === 'added') {
        next.add(row.rowIndex);
      }
    }
    setSelectedRowIndices(next);
  }

  async function handleConfirmCommit() {
    if (!previewPayload || selectedRowIndices.size === 0 || committingRef.current) {
      return;
    }
    setErrorMessage(null);
    committingRef.current = true;
    setStep('committing');
    try {
      const result = await commitQuestionBatchImport({
        storage,
        clock,
        idGenerator,
        accountId,
        preview: previewPayload,
        selectedRowIndices,
        ...(searchPort ? { searchPort } : {}),
        ...(onActivitiesChanged ? { onActivitiesChanged } : {}),
      });
      setCommitResult(result);
      setStep('done');
      await onImported?.(result);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível importar as questões selecionadas.',
      );
      setStep('preview');
    } finally {
      committingRef.current = false;
    }
  }

  const selectedCount = selectedRowIndices.size;

  return (
    <DialogContent className="w-[min(94vw,56rem)]" showCloseButton={step !== 'committing'}>
      <DialogHeader>
        <DialogTitle>Importar lote (JSON/CSV)</DialogTitle>
        <DialogDescription>
          Envie um arquivo ou cole questões reais de concurso para revisar a normalização de
          banca, órgão, cargo e duplicatas antes de salvar.
        </DialogDescription>
      </DialogHeader>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {step === 'input' ? (
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span id={formatGroupId} className="text-xs font-semibold text-foreground">
              Formato do lote
            </span>
            <div
              role="group"
              aria-labelledby={formatGroupId}
              className="inline-flex w-fit items-center gap-1 rounded-md border border-border bg-secondary p-1"
            >
              {(['json', 'csv'] as const).map((formatOption) => {
                const active = rawFormat === formatOption;
                return (
                  <button
                    key={formatOption}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setRawFormat(formatOption);
                      setErrorMessage(null);
                    }}
                    className={cn(
                      'guara-pressable min-h-8 rounded-sm px-3 text-xs font-semibold uppercase cursor-pointer',
                      active
                        ? 'bg-card text-foreground'
                        : 'bg-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {formatOption}
                  </button>
                );
              })}
            </div>
          </div>

          <Field>
            <FieldLabel htmlFor={fileInputId}>Arquivo JSON ou CSV</FieldLabel>
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".json,.csv,application/json,text/csv"
              disabled={busyPreview}
              onChange={handleFileChange}
              className="w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:text-secondary-foreground"
            />
            <FieldDescription>
              Aceita arquivos .json ou .csv (máximo de 5&nbsp;MB e 500 questões por lote).
              {selectedFile ? ` Selecionado: ${selectedFile.name}` : ''}
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor={textareaId}>Conteúdo JSON ou CSV</FieldLabel>
            <textarea
              id={textareaId}
              name="batch-payload"
              rows={6}
              spellCheck={false}
              autoComplete="off"
              disabled={busyPreview}
              value={rawText}
              onChange={(event) => {
                setRawText(event.target.value);
                setErrorMessage(null);
                if (selectedFile) {
                  clearFileInput();
                }
              }}
              placeholder={
                rawFormat === 'csv'
                  ? 'banca;orgao;cargo;ano;enunciado;gabarito…'
                  : '[{"board":"CESPE/UnB","agency":"TRF-3","role":"Analista","year":2025,"statement":"…"}]'
              }
              className="w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 font-mono text-xs text-foreground"
            />
            <FieldDescription>
              Use quando preferir colar o lote diretamente. Nada é salvo antes da prévia.
            </FieldDescription>
          </Field>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={handleClose} disabled={busyPreview}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={busyPreview}
              onClick={() => void handleGeneratePreview()}
            >
              {busyPreview ? (
                <>
                  <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" />
                  Validando…
                </>
              ) : (
                <>
                  <Upload data-icon="inline-start" aria-hidden="true" />
                  Gerar prévia
                </>
              )}
            </Button>
          </DialogFooter>
        </div>
      ) : step === 'preview' || step === 'committing' ? (
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              data-testid="batch-import-preview-summary"
              role="status"
              aria-live="polite"
              className="font-mono text-sm font-semibold text-foreground tabular-nums"
            >
              {previewPayload?.summaryText}
            </p>
            <span className="text-xs text-muted-foreground">
              Desmarque itens novos caso não queira gravá-los agora.
            </span>
          </div>

          {previewPayload ? (
            <BatchPreviewTable
              rows={previewPayload.rows}
              selectedRowIndices={selectedRowIndices}
              disabled={step === 'committing'}
              onToggleRow={handleToggleRow}
              onToggleAllValid={handleToggleAllValid}
            />
          ) : null}

          {selectedCount === 0 && step === 'preview' ? (
            <p role="status" className="text-xs text-muted-foreground">
              Nenhuma questão nova selecionada para importação.
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={step === 'committing'}
              onClick={() => {
                clearFileInput();
                setStep('input');
                setErrorMessage(null);
              }}
            >
              Voltar
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={step === 'committing'}
              onClick={handleClose}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={selectedCount === 0 || step === 'committing'}
              onClick={() => void handleConfirmCommit()}
            >
              {step === 'committing' ? (
                <>
                  <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" />
                  Importando…
                </>
              ) : (
                `Confirmar importação (${selectedCount})`
              )}
            </Button>
          </DialogFooter>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-4 py-2">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-foreground">
              Importação concluída
            </h3>
          </div>
          <p
            data-testid="batch-import-result"
            role="status"
            aria-live="polite"
            className="font-mono text-sm font-semibold text-foreground tabular-nums"
          >
            {commitResult?.summaryText}
          </p>
          <p className="text-xs text-muted-foreground">
            O índice de busca do Banco de Provas foi atualizado e a tarefa está registrada em
            Atividades.
          </p>
          <DialogFooter>
            <Button type="button" variant="default" onClick={handleClose}>
              Concluir
            </Button>
          </DialogFooter>
        </div>
      )}
    </DialogContent>
  );
}

export function BatchQuestionImportDialog({
  open,
  onOpenChange,
  ...rest
}: BatchQuestionImportDialogProps) {
  const committingRef = useRef(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && committingRef.current) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      {open ? (
        <BatchQuestionImportBody
          key="batch-import-open"
          committingRef={committingRef}
          onRequestClose={() => onOpenChange(false)}
          {...rest}
        />
      ) : null}
    </Dialog>
  );
}

export default BatchQuestionImportDialog;

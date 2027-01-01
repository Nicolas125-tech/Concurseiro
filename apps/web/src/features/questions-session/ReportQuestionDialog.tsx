import { useState, type FormEvent } from 'react';
import {
  QUESTION_REPORT_MAX_DETAILS_LENGTH,
  QUESTION_REPORT_REASONS,
  QUESTION_REPORT_REASON_LABELS,
  type QuestionReportReason,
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

export interface ReportQuestionDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy?: boolean;
  readonly onSubmit: (input: {
    readonly reason: QuestionReportReason;
    readonly details: string;
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
}

export function ReportQuestionDialog({
  open,
  onOpenChange,
  busy = false,
  onSubmit,
}: ReportQuestionDialogProps) {
  const [selectedReason, setSelectedReason] = useState<QuestionReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function resetForm() {
    setSelectedReason('');
    setDetails('');
    setErrorMessage(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!selectedReason) {
      setErrorMessage('Selecione um dos 4 motivos obrigatórios antes de enviar.');
      return;
    }

    if (details.trim().length > QUESTION_REPORT_MAX_DETAILS_LENGTH) {
      setErrorMessage(
        `A observação deve ter no máximo ${QUESTION_REPORT_MAX_DETAILS_LENGTH} caracteres.`,
      );
      return;
    }

    const result = await onSubmit({
      reason: selectedReason,
      details,
    });
    if (!result.ok) {
      setErrorMessage(result.error);
      return;
    }
    resetForm();
    onOpenChange(false);
  }

  const trimmedLength = details.trim().length;
  const overLimit = trimmedLength > QUESTION_REPORT_MAX_DETAILS_LENGTH;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reportar questão</DialogTitle>
          <DialogDescription>
            Informe o problema encontrado para revisão local desta questão.
          </DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={(event) => void handleFormSubmit(event)} className="flex flex-col gap-4">
          {errorMessage ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {errorMessage}
            </p>
          ) : null}

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold text-foreground">
              Motivo do reporte
            </legend>
            {QUESTION_REPORT_REASONS.map((reason) => {
              const id = `report-reason-${reason}`;
              return (
                <label
                  key={reason}
                  htmlFor={id}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-secondary/60"
                >
                  <input
                    id={id}
                    type="radio"
                    name="question-report-reason"
                    value={reason}
                    checked={selectedReason === reason}
                    onChange={() => {
                      setSelectedReason(reason);
                      if (errorMessage) {
                        setErrorMessage(null);
                      }
                    }}
                    className="size-4 accent-primary"
                  />
                  <span>{QUESTION_REPORT_REASON_LABELS[reason]}</span>
                </label>
              );
            })}
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="report-question-details"
                className="text-sm font-semibold text-foreground"
              >
                Observações adicionais (opcional)
              </label>
              <span
                className={
                  overLimit
                    ? 'font-mono text-xs font-semibold tabular text-destructive'
                    : 'font-mono text-xs tabular text-muted-foreground'
                }
              >
                {trimmedLength}/{QUESTION_REPORT_MAX_DETAILS_LENGTH}
              </span>
            </div>
            <textarea
              id="report-question-details"
              rows={3}
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              placeholder="Descreva rapidamente o ponto que precisa de revisão."
              className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => handleOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="secondary" size="sm" disabled={busy}>
              Enviar reporte
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useQueryClient } from '@tanstack/react-query';
import { FileUp, Loader2, X } from 'lucide-react';
import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  parseSyllabusHeuristically,
  type ExamProfile,
  type PdfPipelinePort,
  type SyllabusImportDraft,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import { PdfPipelineError, validatePdfFileHeader } from '@guara/pdf-pipeline';
import {
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { upsertActivityRecord } from '../../lib/storage-client';
import {
  buildDiffFromCatalog,
  joinPdfItemsAsText,
  tryRefineSyllabusWithAi,
  type AiRouterExecutor,
  type SyllabusCatalogSnapshot,
} from '../../lib/syllabus-import-client';

export interface PdfUploadPanelProps {
  readonly storage: StoragePort;
  readonly accountId: string;
  readonly targetExam: ExamProfile;
  readonly catalog: SyllabusCatalogSnapshot;
  readonly pdfPipeline: PdfPipelinePort;
  readonly aiRouter: AiRouterExecutor;
  readonly onDraftReady: (draft: SyllabusImportDraft, notice: string | null) => void;
}

const PROGRESS_THROTTLE_MS = 200;

export function PdfUploadPanel({
  storage,
  accountId,
  targetExam,
  catalog,
  pdfPipeline,
  aiRouter,
  onDraftReady,
}: PdfUploadPanelProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastActivityWriteRef = useRef<number>(0);

  const [dragActive, setDragActive] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState('');

  async function syncActivities() {
    await queryClient.invalidateQueries({ queryKey: ['activities', accountId] });
  }

  async function processPdfFile(file: File) {
    setErrorMessage(null);

    const headerCheck = await validatePdfFileHeader(file);
    if (!headerCheck.ok) {
      setErrorMessage(headerCheck.message);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setProcessing(true);
    setProgress(0);
    setStatusMessage('Validando e abrindo PDF…');
    lastActivityWriteRef.current = 0;

    let activityId: string | undefined;
    try {
      const created = await upsertActivityRecord(
        {
          label: 'Lendo edital em PDF',
          detail: file.name,
          status: 'running',
          progress: 0,
        },
        storage,
        accountId,
      );
      activityId = created.id;
      await syncActivities();

      const buffer = await file.arrayBuffer();
      const extracted = await pdfPipeline.extractTextItems(buffer, {
        signal: controller.signal,
        onProgress: (evt) => {
          setProgress(evt.progress);
          const pageLabel =
            evt.totalPages > 0 && evt.pageNumber > 0
              ? `Lendo página ${evt.pageNumber} de ${evt.totalPages} (${evt.progress}%)`
              : `Preparando leitura (${evt.progress}%)`;
          setStatusMessage(pageLabel);

          const now = Date.now();
          if (
            activityId &&
            (evt.progress === 0 ||
              evt.progress === 100 ||
              now - lastActivityWriteRef.current >= PROGRESS_THROTTLE_MS)
          ) {
            lastActivityWriteRef.current = now;
            void upsertActivityRecord(
              {
                id: activityId,
                label: 'Lendo edital em PDF',
                detail: pageLabel,
                status: 'running',
                progress: evt.progress,
              },
              storage,
              accountId,
            ).then(() => syncActivities());
          }
        },
      });

      const heuristic = parseSyllabusHeuristically(extracted.items);
      const plainText = joinPdfItemsAsText(extracted.items);
      let finalSource: SyllabusImportDraft['source'] = 'pdf_heuristic';
      let rawSubjects = heuristic.subjects;
      let notice: string | null = heuristic.warnings[0] ?? null;

      if (plainText.length > 0) {
        setStatusMessage('Organizando matérias e tópicos…');
        const aiAttempt = await tryRefineSyllabusWithAi({
          aiRouter,
          rawText: plainText,
          examName: targetExam.name,
          ...(targetExam.board ? { board: targetExam.board } : {}),
        });
        if (aiAttempt.ok) {
          rawSubjects = aiAttempt.subjects;
          finalSource = 'pdf_ai';
          notice = 'Revise os itens extraídos antes de confirmar a importação.';
        } else if (heuristic.subjects.length > 0) {
          notice =
            'Extração local concluída sem IA ativa. Revise ou ajuste os tópicos antes de salvar.';
        }
      }

      if (activityId) {
        await upsertActivityRecord(
          {
            id: activityId,
            label: 'Lendo edital em PDF',
            detail: `${file.name} · ${extracted.pageCount} ${extracted.pageCount === 1 ? 'página' : 'páginas'}`,
            status: 'completed',
            progress: 100,
          },
          storage,
          accountId,
        );
        await syncActivities();
      }

      const diffSubjects = buildDiffFromCatalog({
        accountId,
        targetExamProfileId: targetExam.id,
        draftSubjects: rawSubjects,
        catalog,
      });

      setProgress(100);
      setStatusMessage('');
      onDraftReady(
        {
          targetExamProfileId: targetExam.id,
          source: finalSource,
          fileName: file.name,
          pageCount: extracted.pageCount,
          subjects: diffSubjects,
        },
        notice,
      );
    } catch (error) {
      const isCancelled =
        controller.signal.aborted ||
        (error instanceof PdfPipelineError && error.code === 'CANCELLED');
      const friendlyMessage = isCancelled
        ? 'Leitura do PDF cancelada. Seu edital não foi alterado.'
        : error instanceof PdfPipelineError
          ? error.message
          : 'Não foi possível ler o arquivo PDF. Tente novamente ou cole o texto manualmente.';

      if (activityId) {
        await upsertActivityRecord(
          {
            id: activityId,
            label: 'Lendo edital em PDF',
            detail: friendlyMessage,
            status: isCancelled ? 'cancelled' : 'failed',
            progress,
          },
          storage,
          accountId,
        );
        await syncActivities();
      }

      setStatusMessage('');
      if (!isCancelled) {
        setErrorMessage(friendlyMessage);
      } else {
        setStatusMessage(friendlyMessage);
      }
    } finally {
      abortRef.current = null;
      setProcessing(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      void processPdfFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (processing) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processPdfFile(file);
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
  }

  function handleParseManualText() {
    setErrorMessage(null);
    if (manualText.trim().length < 5) {
      setErrorMessage('Cole ao menos uma matéria e tópico antes de continuar.');
      return;
    }

    const parsed = parseSyllabusHeuristically(manualText);
    const diffSubjects = buildDiffFromCatalog({
      accountId,
      targetExamProfileId: targetExam.id,
      draftSubjects: parsed.subjects,
      catalog,
    });

    onDraftReady(
      {
        targetExamProfileId: targetExam.id,
        source: 'pdf_heuristic',
        subjects: diffSubjects,
      },
      parsed.warnings[0] ?? 'Texto processado localmente. Revise os itens antes de salvar.',
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!processing) {
            setDragActive(true);
          }
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={cn(
          'flex min-w-0 flex-col items-center justify-center gap-4 rounded-lg border border-dashed px-6 py-10 text-center',
          dragActive ? 'border-primary bg-accent' : 'border-input bg-card',
        )}
      >
        <FileUp className="size-8 text-muted-foreground" aria-hidden="true" />
        <div className="flex max-w-md flex-col gap-1">
          <h2 className="font-display text-lg font-bold text-foreground">
            Envie o PDF do edital
          </h2>
          <p className="text-sm text-muted-foreground">
            A leitura acontece neste dispositivo, até 50 MB e 250 páginas, sempre com revisão
            antes de salvar.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <input
            ref={inputRef}
            id="pdf-upload-input"
            type="file"
            accept=".pdf,application/pdf"
            disabled={processing}
            aria-describedby="pdf-upload-hint"
            onChange={handleFileChange}
            className="peer sr-only"
          />
          <label
            htmlFor="pdf-upload-input"
            className={cn(
              buttonVariants({ variant: 'default', size: 'md' }),
              'peer-focus-visible:outline peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring',
              processing && 'pointer-events-none opacity-50',
              'cursor-pointer',
            )}
          >
            Selecionar PDF
          </label>
          {processing ? (
            <Button type="button" variant="secondary" size="md" onClick={handleCancel}>
              <X data-icon="inline-start" className="size-4" aria-hidden="true" />
              Cancelar leitura
            </Button>
          ) : null}
        </div>

        <p id="pdf-upload-hint" className="text-xs text-muted-foreground">
          Somente arquivos PDF reais (.pdf). Arraste para esta área ou use o botão acima.
        </p>

        {processing || statusMessage ? (
          <div
            aria-live="polite"
            className="flex w-full max-w-sm flex-col gap-2 pt-2 text-left"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {processing ? (
                  <Loader2 className="size-3.5 text-primary" aria-hidden="true" />
                ) : null}
                {statusMessage || 'Processando…'}
              </span>
              {processing ? (
                <span className="font-mono font-semibold tabular-nums">{progress}%</span>
              ) : null}
            </div>
            {processing ? (
              <div
                role="progressbar"
                aria-label="Progresso da leitura do PDF"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                className="guara-progress-track w-full"
              >
                <div
                  className="guara-progress-fill guara-onboarding-progress-fill"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress / 100))})` }}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <section className="flex min-w-0 flex-col gap-3 border-t border-border pt-4">
        <button
          type="button"
          aria-expanded={manualOpen}
          aria-controls="manual-syllabus-panel"
          onClick={() => setManualOpen((prev) => !prev)}
          className="guara-pressable w-fit cursor-pointer text-sm font-semibold text-foreground hover:text-primary"
        >
          {manualOpen ? 'Ocultar colagem manual de texto' : 'Prefere colar o conteúdo programático?'}
        </button>

        {manualOpen ? (
          <div id="manual-syllabus-panel" className="flex min-w-0 flex-col gap-3">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="manual-syllabus-text">Conteúdo programático</FieldLabel>
                <textarea
                  id="manual-syllabus-text"
                  rows={6}
                  value={manualText}
                  disabled={processing}
                  onChange={(event) => {
                    setManualText(event.target.value);
                    if (errorMessage) {
                      setErrorMessage(null);
                    }
                  }}
                  placeholder={'LÍNGUA PORTUGUESA\n1. Interpretação de textos\n2. Sintaxe'}
                  className="w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
                />
                <FieldDescription>
                  Separe matérias em linhas próprias e tópicos por linha numerada ou ponto e vírgula.
                </FieldDescription>
              </Field>
            </FieldGroup>
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={processing}
                onClick={handleParseManualText}
              >
                Organizar texto colado
              </Button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, CheckCircle2, FileUp, Loader2, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  classifyDraftQuestions,
  commitExamImportUseCase,
  parseAnswerKey,
  segmentExamQuestions,
  type CommitExamImportSummary,
  type DraftQuestion,
  type DraftQuestionAsset,
  type DraftSharedPassage,
  type ParsedAnswerKeyEntry,
  type PdfPipelinePort,
  type QuestionDedupStatus,
  type QuestionFormat,
  type QuestionLevel,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, ObjectStoragePort, StoragePort } from '@guara/core/ports';
import { PdfPipelineError, validatePdfFileHeader } from '@guara/pdf-pipeline';
import { OfficialQuestionMetadataSchema } from '@guara/shared-schemas';
import {
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  loadQuestionBankSnapshot,
  objectStorageAdapter,
  questionBankQueryKeys,
  tryRefineQuestionsWithAi,
} from '../../lib/question-bank-client';
import { invalidateQuestionSearchCache, questionSearchQueryKeys } from '../../lib/question-search-client';
import { storageAdapter, upsertActivityRecord } from '../../lib/storage-client';
import {
  createDefaultPdfPipeline,
  createDefaultSyllabusAiRouter,
  joinPdfItemsAsText,
  type AiRouterExecutor,
} from '../../lib/syllabus-import-client';
import { useUiStore } from '../../stores/ui.store';
import { CanvasCropDialog } from './CanvasCropDialog';
import { QuestionReviewCard } from './QuestionReviewCard';

export interface ImportExamPdfPageProps {
  readonly storage?: StoragePort;
  readonly objectStorage?: ObjectStoragePort;
  readonly accountId?: string;
  readonly pdfPipeline?: PdfPipelinePort;
  readonly aiRouter?: AiRouterExecutor;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
}

const DEFAULT_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let fallbackSeq = 0;
const DEFAULT_ID_GENERATOR: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    fallbackSeq += 1;
    return `qb-imp-${Date.now()}-${fallbackSeq}`;
  },
};

const PROGRESS_THROTTLE_MS = 200;

export function ImportExamPdfPage({
  storage = storageAdapter,
  objectStorage = objectStorageAdapter,
  accountId: accountIdProp,
  pdfPipeline: pdfPipelineProp,
  aiRouter: aiRouterProp,
  clock = DEFAULT_CLOCK,
  idGenerator = DEFAULT_ID_GENERATOR,
}: ImportExamPdfPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const pushToast = useUiStore((state) => state.pushToast);
  const accountId = accountIdProp ?? storeAccountId;
  const queryClient = useQueryClient();

  const pdfPipeline = useMemo(
    () => pdfPipelineProp ?? createDefaultPdfPipeline(),
    [pdfPipelineProp],
  );
  const aiRouter = useMemo(
    () => aiRouterProp ?? createDefaultSyllabusAiRouter(storage, accountId),
    [aiRouterProp, storage, accountId],
  );

  const { data: snapshot } = useQuery({
    queryKey: questionBankQueryKeys.all(accountId),
    queryFn: () => loadQuestionBankSnapshot(storage, accountId),
  });

  const existingQuestions = useMemo(() => snapshot?.questions ?? [], [snapshot]);
  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);
  const topics = useMemo(() => snapshot?.topics ?? [], [snapshot]);

  const [title, setTitle] = useState('');
  const [board, setBoard] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [agency, setAgency] = useState('');
  const [role, setRole] = useState('');
  const [level, setLevel] = useState<QuestionLevel>('superior');
  const [format, setFormat] = useState<QuestionFormat>('multiple_choice_4');

  const [examPdfFile, setExamPdfFile] = useState<File | null>(null);
  const [answerKeyFile, setAnswerKeyFile] = useState<File | null>(null);
  const [examPdfBytes, setExamPdfBytes] = useState<Uint8Array | null>(null);
  const [examPageCount, setExamPageCount] = useState(0);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [draftQuestions, setDraftQuestions] = useState<DraftQuestion[] | null>(null);
  const [draftPassages, setDraftPassages] = useState<DraftSharedPassage[]>([]);
  const [draftAssets, setDraftAssets] = useState<DraftQuestionAsset[]>([]);
  const [dedupMap, setDedupMap] = useState<Record<string, QuestionDedupStatus>>({});
  const [newCount, setNewCount] = useState(0);
  const [duplicateCount, setDuplicateCount] = useState(0);

  const [newPassageTitle, setNewPassageTitle] = useState('');
  const [newPassageContent, setNewPassageContent] = useState('');
  const [newPassageRange, setNewPassageRange] = useState('');

  const [cropTargetQuestionId, setCropTargetQuestionId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [committedSummary, setCommittedSummary] = useState<CommitExamImportSummary | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const lastActivityWriteRef = useRef<number>(0);

  useEffect(() => {
    if (!draftQuestions) {
      return;
    }
    let active = true;
    void classifyDraftQuestions({
      accountId,
      draftQuestions,
      existingQuestions,
    }).then((summary) => {
      if (!active) {
        return;
      }
      const nextMap: Record<string, QuestionDedupStatus> = {};
      for (const item of summary.items) {
        nextMap[item.question.tempId] = item.dedupStatus;
      }
      setDedupMap(nextMap);
      setNewCount(summary.newCount);
      setDuplicateCount(summary.duplicateCount);
    });
    return () => {
      active = false;
    };
  }, [accountId, draftQuestions, existingQuestions]);

  async function syncActivities() {
    await queryClient.invalidateQueries({ queryKey: ['activities', accountId] });
  }

  function handleExamFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    setExamPdfFile(event.target.files?.[0] ?? null);
  }

  function handleAnswerKeyFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    setAnswerKeyFile(event.target.files?.[0] ?? null);
  }

  async function handleExtract() {
    setErrorMessage(null);
    setNotice(null);

    const metaValidation = OfficialQuestionMetadataSchema.safeParse({
      title,
      board,
      year: Number(year),
      agency,
      role,
      level,
      format,
    });
    if (!metaValidation.success) {
      setErrorMessage(
        metaValidation.error.issues[0]?.message ?? 'Preencha os metadados oficiais da prova.',
      );
      return;
    }

    if (!examPdfFile) {
      setErrorMessage('Selecione o arquivo PDF da prova.');
      return;
    }

    const examHeaderCheck = await validatePdfFileHeader(examPdfFile);
    if (!examHeaderCheck.ok) {
      setErrorMessage(examHeaderCheck.message);
      return;
    }

    if (answerKeyFile) {
      const keyHeaderCheck = await validatePdfFileHeader(answerKeyFile);
      if (!keyHeaderCheck.ok) {
        setErrorMessage(`Gabarito oficial: ${keyHeaderCheck.message}`);
        return;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setProcessing(true);
    setProgress(0);
    setStatusMessage('Lendo PDF da prova…');
    lastActivityWriteRef.current = 0;

    let activityId: string | undefined;
    try {
      const created = await upsertActivityRecord(
        {
          label: 'Lendo prova em PDF',
          detail: examPdfFile.name,
          status: 'running',
          progress: 0,
        },
        storage,
        accountId,
      );
      activityId = created.id;
      await syncActivities();

      const examBuffer = await examPdfFile.arrayBuffer();
      const examBytesCopy = new Uint8Array(examBuffer.slice(0));
      const examExtracted = await pdfPipeline.extractTextItems(examBuffer, {
        signal: controller.signal,
        onProgress: (evt) => {
          const scaled = answerKeyFile ? Math.round(evt.progress * 0.75) : evt.progress;
          setProgress(scaled);
          const detail =
            evt.totalPages > 0 && evt.pageNumber > 0
              ? `Página ${evt.pageNumber} de ${evt.totalPages} (${scaled}%)`
              : `Preparando leitura (${scaled}%)`;
          setStatusMessage(detail);

          const now = Date.now();
          if (
            activityId &&
            (scaled === 0 ||
              scaled === 100 ||
              now - lastActivityWriteRef.current >= PROGRESS_THROTTLE_MS)
          ) {
            lastActivityWriteRef.current = now;
            void upsertActivityRecord(
              {
                id: activityId,
                label: 'Lendo prova em PDF',
                detail,
                status: 'running',
                progress: scaled,
              },
              storage,
              accountId,
            ).then(() => syncActivities());
          }
        },
      });

      let answerKeyMap: ReadonlyMap<number, ParsedAnswerKeyEntry> = new Map();
      if (answerKeyFile) {
        setStatusMessage('Lendo PDF do gabarito oficial…');
        const keyBuffer = await answerKeyFile.arrayBuffer();
        const keyExtracted = await pdfPipeline.extractTextItems(keyBuffer, {
          signal: controller.signal,
          onProgress: (evt) => {
            const scaled = 75 + Math.round(evt.progress * 0.25);
            setProgress(scaled);
            setStatusMessage(`Lendo gabarito (${scaled}%)`);
          },
        });
        answerKeyMap = parseAnswerKey(keyExtracted.items);
      }

      const segmented = segmentExamQuestions(examExtracted.items, {
        answerKey: answerKeyMap,
        metadata: {
          board: metaValidation.data.board,
          year: metaValidation.data.year,
          agency: metaValidation.data.agency,
          role: metaValidation.data.role,
          format: metaValidation.data.format,
        },
      });

      let candidateQuestions: readonly DraftQuestion[] = segmented.questions;
      const plainText = joinPdfItemsAsText(examExtracted.items);

      if (candidateQuestions.length === 0 && plainText.length > 0) {
        setStatusMessage('Organizando questões…');
        const refined = await tryRefineQuestionsWithAi({
          aiRouter,
          rawText: plainText,
          metadata: {
            board: metaValidation.data.board,
            year: metaValidation.data.year,
            agency: metaValidation.data.agency,
            role: metaValidation.data.role,
            format: metaValidation.data.format,
          },
        });
        if (refined.ok) {
          candidateQuestions = refined.questions.map((q) => {
            const keyEntry = q.questionNumber ? answerKeyMap.get(q.questionNumber) : undefined;
            if (!keyEntry) {
              return q;
            }
            if (keyEntry.answerStatus === 'annulled') {
              const { officialAnswer: _omitted, ...rest } = q;
              void _omitted;
              return { ...rest, answerStatus: 'annulled' };
            }
            return {
              ...q,
              answerStatus: keyEntry.answerStatus,
              ...(keyEntry.officialAnswer ? { officialAnswer: keyEntry.officialAnswer } : {}),
            };
          });
        }
      }

      const deduped = await classifyDraftQuestions({
        accountId,
        draftQuestions: candidateQuestions,
        existingQuestions,
      });

      const nextMap: Record<string, QuestionDedupStatus> = {};
      const preparedQuestions = deduped.items.map((item) => {
        nextMap[item.question.tempId] = item.dedupStatus;
        return {
          ...item.question,
          selected: item.dedupStatus === 'new',
        };
      });

      if (activityId) {
        await upsertActivityRecord(
          {
            id: activityId,
            label: 'Lendo prova em PDF',
            detail: `${examPdfFile.name} · ${preparedQuestions.length} ${preparedQuestions.length === 1 ? 'questão' : 'questões'}`,
            status: 'completed',
            progress: 100,
          },
          storage,
          accountId,
        );
        await syncActivities();
      }

      setExamPdfBytes(examBytesCopy);
      setExamPageCount(examExtracted.pageCount);
      setDraftPassages([...segmented.passages]);
      setDraftAssets([]);
      setDraftQuestions(preparedQuestions);
      setDedupMap(nextMap);
      setNewCount(deduped.newCount);
      setDuplicateCount(deduped.duplicateCount);
      setProgress(100);
      setStatusMessage('');
      setNotice(
        segmented.warnings[0] ??
          'Revise cada questão, gabarito, texto-base e imagens antes de confirmar a gravação.',
      );
    } catch (error) {
      const isCancelled =
        controller.signal.aborted ||
        (error instanceof PdfPipelineError && error.code === 'CANCELLED');
      const friendlyMessage = isCancelled
        ? 'Leitura cancelada. Nenhuma questão foi gravada.'
        : error instanceof PdfPipelineError
          ? error.message
          : 'Não foi possível ler o arquivo PDF. Verifique se não está corrompido ou protegido por senha.';

      if (activityId) {
        await upsertActivityRecord(
          {
            id: activityId,
            label: 'Lendo prova em PDF',
            detail: friendlyMessage,
            status: isCancelled ? 'cancelled' : 'failed',
            progress,
          },
          storage,
          accountId,
        );
        await syncActivities();
      }

      setStatusMessage(isCancelled ? friendlyMessage : '');
      if (!isCancelled) {
        setErrorMessage(friendlyMessage);
      }
    } finally {
      abortRef.current = null;
      setProcessing(false);
    }
  }

  function handleAddSharedPassage() {
    setErrorMessage(null);
    const content = newPassageContent.trim();
    if (!content) {
      setErrorMessage('Informe o texto-base antes de vincular às questões.');
      return;
    }

    const passageId = `passage-custom-${draftPassages.length + 1}`;
    const passageTitle = newPassageTitle.trim() || `Texto-base ${draftPassages.length + 1}`;
    const rangeMatch = /^\s*(\d+)\s*(?:a|-|–)\s*(\d+)\s*$/i.exec(newPassageRange);
    const startQ = rangeMatch?.[1] ? Number(rangeMatch[1]) : undefined;
    const endQ = rangeMatch?.[2] ? Number(rangeMatch[2]) : undefined;

    setDraftPassages((prev) => [
      ...prev,
      {
        tempId: passageId,
        title: passageTitle,
        content,
        ...(startQ !== undefined ? { startQuestion: startQ } : {}),
        ...(endQ !== undefined ? { endQuestion: endQ } : {}),
        assetTempIds: [],
      },
    ]);

    if (startQ !== undefined && endQ !== undefined && endQ >= startQ && draftQuestions) {
      setDraftQuestions((prev) =>
        prev
          ? prev.map((q) =>
              q.questionNumber !== undefined &&
              q.questionNumber >= startQ &&
              q.questionNumber <= endQ
                ? { ...q, sharedPassageTempId: passageId }
                : q,
            )
          : prev,
      );
    }

    setNewPassageTitle('');
    setNewPassageContent('');
    setNewPassageRange('');
  }

  function handleAssetAttached(asset: DraftQuestionAsset) {
    if (!cropTargetQuestionId) {
      return;
    }
    setDraftAssets((prev) =>
      prev.some((existing) => existing.objectKey === asset.objectKey)
        ? prev
        : [...prev, asset],
    );
    setDraftQuestions((prev) =>
      prev
        ? prev.map((q) =>
            q.tempId === cropTargetQuestionId && !q.assetTempIds.includes(asset.tempId)
              ? { ...q, assetTempIds: [...q.assetTempIds, asset.tempId] }
              : q,
          )
        : prev,
    );
  }

  async function handleConfirmCommit() {
    if (!draftQuestions) {
      return;
    }
    setErrorMessage(null);
    setSaving(true);
    try {
      const result = await commitExamImportUseCase({
        storage,
        clock,
        idGenerator,
        accountId,
        draft: {
          packageMeta: {
            title: title.trim(),
            board: board.trim(),
            year: Number(year),
            agency: agency.trim(),
            role: role.trim(),
            level,
            format,
            source: 'pdf_import',
          },
          passages: draftPassages,
          assets: draftAssets,
          questions: draftQuestions,
        },
      });
      invalidateQuestionSearchCache(accountId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: questionBankQueryKeys.all(accountId) }),
        queryClient.invalidateQueries({ queryKey: questionSearchQueryKeys.all(accountId) }),
      ]);
      setCommittedSummary({
        ...result,
        skippedDuplicates: Math.max(result.skippedDuplicates, duplicateCount),
      });
      setDraftQuestions(null);
      setDraftPassages([]);
      setDraftAssets([]);
      pushToast({
        text: `${result.added} adicionadas · ${Math.max(result.skippedDuplicates, duplicateCount)} duplicadas ignoradas`,
        tone: result.added > 0 ? 'success' : 'default',
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível confirmar a importação.',
      );
    } finally {
      setSaving(false);
    }
  }

  function handleResetFlow() {
    setCommittedSummary(null);
    setDraftQuestions(null);
    setDraftPassages([]);
    setDraftAssets([]);
    setDedupMap({});
    setNewCount(0);
    setDuplicateCount(0);
    setTitle('');
    setBoard('');
    setAgency('');
    setRole('');
    setExamPdfFile(null);
    setAnswerKeyFile(null);
    setExamPdfBytes(null);
    setExamPageCount(0);
    setErrorMessage(null);
    setNotice(null);
  }

  const cropTargetQuestion = draftQuestions?.find((q) => q.tempId === cropTargetQuestionId) ?? null;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            to="/edital/provas"
            className="inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Voltar para Banco de provas
          </Link>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Importar PDF de prova real
          </h1>
          <p className="text-sm text-muted-foreground">
            Envie o PDF da prova e o gabarito oficial separado. Tudo é lido localmente antes de
            salvar.
          </p>
        </div>
      </header>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {statusMessage ? (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground tabular">
          {statusMessage}
        </p>
      ) : null}

      {committedSummary ? (
        <section className="flex flex-col items-start gap-4 py-6">
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="size-5" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold text-foreground">
              Importação concluída
            </h2>
          </div>
          <p data-testid="exam-import-result" className="font-mono text-sm font-semibold text-foreground tabular">
            {committedSummary.added} adicionadas · {committedSummary.skippedDuplicates} duplicadas ignoradas
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/edital/provas"
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Abrir Banco de provas
            </Link>
            <Button type="button" variant="secondary" size="md" onClick={handleResetFlow}>
              Importar outra prova
            </Button>
          </div>
        </section>
      ) : draftQuestions === null ? (
        <section aria-label="Envio de arquivos PDF e metadados oficiais" className="flex min-w-0 flex-col gap-6">
          <FieldGroup>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field className="sm:col-span-2 lg:col-span-2">
                <FieldLabel htmlFor="exam-meta-title">Título do pacote</FieldLabel>
                <Input
                  id="exam-meta-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Ex.: TRF-3 Analista Judiciário 2025"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="exam-meta-board">Banca</FieldLabel>
                <Input
                  id="exam-meta-board"
                  value={board}
                  onChange={(event) => setBoard(event.target.value)}
                  placeholder="Ex.: FGV, CEBRASPE, FCC"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="exam-meta-year">Ano</FieldLabel>
                <Input
                  id="exam-meta-year"
                  type="number"
                  min={1990}
                  max={2030}
                  value={year}
                  onChange={(event) => setYear(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="exam-meta-agency">Órgão</FieldLabel>
                <Input
                  id="exam-meta-agency"
                  value={agency}
                  onChange={(event) => setAgency(event.target.value)}
                  placeholder="Ex.: TRF-3"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="exam-meta-role">Cargo</FieldLabel>
                <Input
                  id="exam-meta-role"
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                  placeholder="Ex.: Analista Judiciário"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="exam-meta-level">Nível</FieldLabel>
                <select
                  id="exam-meta-level"
                  value={level}
                  onChange={(event) => setLevel(event.target.value as QuestionLevel)}
                  className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                >
                  <option value="superior">Superior</option>
                  <option value="medio">Médio</option>
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor="exam-meta-format">Formato</FieldLabel>
                <select
                  id="exam-meta-format"
                  value={format}
                  onChange={(event) => setFormat(event.target.value as QuestionFormat)}
                  className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                >
                  <option value="multiple_choice_4">Múltipla escolha (A–D)</option>
                  <option value="multiple_choice_5">Múltipla escolha (A–E)</option>
                  <option value="cebraspe_tf">Certo / Errado</option>
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="exam-pdf-input">PDF da prova</FieldLabel>
                <input
                  id="exam-pdf-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={processing}
                  onChange={handleExamFileChange}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:text-secondary-foreground"
                />
                <FieldDescription>
                  Obrigatório. Suporta 2 colunas, limite de 50 MB e 250 páginas.
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="answer-key-pdf-input">
                  PDF de gabarito oficial (opcional)
                </FieldLabel>
                <input
                  id="answer-key-pdf-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={processing}
                  onChange={handleAnswerKeyFileChange}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:text-secondary-foreground"
                />
                <FieldDescription>
                  Associa automaticamente A–E, C/E, anuladas e alteradas por número.
                </FieldDescription>
              </Field>
            </div>
          </FieldGroup>

          {processing ? (
            <div className="flex flex-col gap-2">
              <div
                role="progressbar"
                aria-label="Progresso da leitura do PDF"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                className="guara-progress-track w-full max-w-md"
              >
                <div
                  className="guara-progress-fill guara-onboarding-progress-fill"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress / 100))})` }}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-fit"
                onClick={() => abortRef.current?.abort()}
              >
                <X data-icon="inline-start" aria-hidden="true" />
                Cancelar leitura
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="default" onClick={() => void handleExtract()}>
                <FileUp data-icon="inline-start" aria-hidden="true" />
                Extrair questões
              </Button>
            </div>
          )}
        </section>
      ) : (
        <section aria-label="Revisão obrigatória das questões extraídas" className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="font-display text-lg font-bold text-foreground">
                Revisão antes de salvar
              </h2>
              <p data-testid="exam-import-summary" className="font-mono text-sm font-semibold text-foreground tabular">
                {newCount} novas · {duplicateCount} duplicadas ignoradas
              </p>
              {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setDraftQuestions(null);
                  setErrorMessage(null);
                  setNotice(null);
                }}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={saving}
                onClick={() => void handleConfirmCommit()}
              >
                {saving ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" />
                ) : null}
                Confirmar importação
              </Button>
            </div>
          </div>

          <section aria-label="Agrupar texto-base compartilhado" className="flex flex-col gap-3 border-b border-border pb-5">
            <h3 className="text-sm font-semibold text-foreground">
              Texto-base compartilhado ({draftPassages.length})
            </h3>
            {draftPassages.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {draftPassages.map((passage) => (
                  <li key={passage.tempId} className="border-l-2 border-border pl-3 text-xs text-muted-foreground">
                    <strong className="text-foreground">{passage.title ?? 'Texto-base'}:</strong>{' '}
                    {passage.content.slice(0, 180)}
                    {passage.content.length > 180 ? '…' : ''}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="passage-title-input">Título do texto</FieldLabel>
                <Input
                  id="passage-title-input"
                  value={newPassageTitle}
                  onChange={(event) => setNewPassageTitle(event.target.value)}
                  placeholder="Ex.: Texto I"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="passage-range-input">Intervalo (ex.: 1 a 3)</FieldLabel>
                <Input
                  id="passage-range-input"
                  value={newPassageRange}
                  onChange={(event) => setNewPassageRange(event.target.value)}
                  placeholder="1 a 3"
                />
              </Field>
              <div className="flex items-end">
                <Button type="button" variant="secondary" size="sm" onClick={handleAddSharedPassage}>
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  Adicionar texto-base
                </Button>
              </div>
            </div>
            <Field>
              <FieldLabel htmlFor="passage-content-input">Conteúdo do texto-base</FieldLabel>
              <textarea
                id="passage-content-input"
                rows={2}
                value={newPassageContent}
                onChange={(event) => setNewPassageContent(event.target.value)}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
                placeholder="Cole o texto comum compartilhado por várias questões."
              />
            </Field>
          </section>

          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {draftQuestions.map((question, index) => (
              <QuestionReviewCard
                key={question.tempId}
                index={index}
                question={question}
                dedupStatus={dedupMap[question.tempId] ?? 'new'}
                passages={draftPassages}
                assets={draftAssets}
                subjects={subjects}
                topics={topics}
                objectStorage={objectStorage}
                onChange={(next) => {
                  setDraftQuestions((prev) =>
                    prev ? prev.map((item) => (item.tempId === question.tempId ? next : item)) : prev,
                  );
                }}
                onOpenCropDialog={() => setCropTargetQuestionId(question.tempId)}
                onRemoveAsset={(assetTempId) => {
                  setDraftQuestions((prev) =>
                    prev
                      ? prev.map((item) =>
                          item.tempId === question.tempId
                            ? {
                                ...item,
                                assetTempIds: item.assetTempIds.filter((id) => id !== assetTempId),
                              }
                            : item,
                        )
                      : prev,
                  );
                }}
                onUpdateAssetAlt={(assetTempId, altText) => {
                  setDraftAssets((prev) =>
                    prev.map((asset) =>
                      asset.tempId === assetTempId ? { ...asset, altText } : asset,
                    ),
                  );
                }}
              />
            ))}
          </ul>
        </section>
      )}

      <CanvasCropDialog
        key={cropTargetQuestionId ?? 'crop-closed'}
        open={cropTargetQuestionId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCropTargetQuestionId(null);
          }
        }}
        objectStorage={objectStorage}
        questionNumber={cropTargetQuestion?.questionNumber}
        examPdfBytes={examPdfBytes}
        examPageCount={examPageCount}
        onAssetAttached={handleAssetAttached}
      />
    </div>
  );
}

export default ImportExamPdfPage;

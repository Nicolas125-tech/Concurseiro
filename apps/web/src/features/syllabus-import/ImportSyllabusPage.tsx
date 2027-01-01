import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, CheckCircle2, Plus } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type {
  CommitSyllabusImportSummary,
  PdfPipelinePort,
  SyllabusImportDraft,
  UpsertExamProfileInput,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Button,
  GuaraMascot,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { storageAdapter } from '../../lib/storage-client';
import {
  activateExamProfile,
  createSyllabusExamProfile,
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  invalidateSyllabusQueries,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import {
  commitSyllabusImport,
  createDefaultPdfPipeline,
  createDefaultSyllabusAiRouter,
  loadSyllabusCatalogSnapshot,
  type AiRouterExecutor,
} from '../../lib/syllabus-import-client';
import { useUiStore } from '../../stores/ui.store';
import { ExamFormDialog } from '../syllabus/ExamFormDialog';
import { PdfUploadPanel } from './PdfUploadPanel';
import { RoleSearchPanel } from './RoleSearchPanel';
import { SyllabusReviewTable } from './SyllabusReviewTable';

type ImportTabId = 'pdf' | 'role';

export interface ImportSyllabusPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly pdfPipeline?: PdfPipelinePort;
  readonly aiRouter?: AiRouterExecutor;
}

const EMPTY_CATALOG = {
  subjects: [],
  topics: [],
  links: [],
} as const;

export function ImportSyllabusPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  pdfPipeline: pdfPipelineProp,
  aiRouter: aiRouterProp,
}: ImportSyllabusPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const setActiveExamProfileId = useUiStore((state) => state.setActiveExamProfileId);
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

  const [activeTab, setActiveTab] = useState<ImportTabId>('pdf');
  const [selectedExamId, setSelectedExamId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SyllabusImportDraft | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSummary, setSavedSummary] = useState<CommitSyllabusImportSummary | null>(null);
  const [examDialogOpen, setExamDialogOpen] = useState(false);

  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const { data: profiles = [], isLoading: profilesLoading } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });

  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const { data: catalog = EMPTY_CATALOG, refetch: refetchCatalog } = useQuery({
    queryKey: ['syllabus-import-catalog', accountId],
    queryFn: () => loadSyllabusCatalogSnapshot(storage, accountId),
  });

  const activeProfiles = useMemo(
    () => profiles.filter((profile) => profile.status === 'active'),
    [profiles],
  );

  const effectiveExamId = resolveEffectiveActiveExamId(
    profiles,
    storedExamId,
    selectedExamId ?? storeActiveExamId,
  );
  const targetExam = activeProfiles.find((profile) => profile.id === effectiveExamId) ?? null;

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      nextIndex = index === 0 ? 1 : 0;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab: ImportTabId = nextIndex === 0 ? 'pdf' : 'role';
      setActiveTab(nextTab);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  async function handleCreateExam(input: UpsertExamProfileInput) {
    setSaving(true);
    try {
      const created = await createSyllabusExamProfile(input, storage, accountId);
      await activateExamProfile(created.id, storage, accountId);
      setActiveExamProfileId(created.id);
      setSelectedExamId(created.id);
      queryClient.setQueryData(syllabusQueryKeys.activeExamId(accountId), created.id);
      await invalidateSyllabusQueries(accountId, queryClient);
      pushToast({ text: `Concurso "${created.name}" criado.`, tone: 'success' });
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmImport() {
    if (!draft) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const summary = await commitSyllabusImport(draft, storage, accountId);
      await invalidateSyllabusQueries(accountId, queryClient);
      await refetchCatalog();
      setSavedSummary(summary);
      setDraft(null);
      setDraftNotice(null);
      pushToast({
        text: `Edital salvo: ${summary.createdTopics} novos e ${summary.linkedExistingTopics} vinculados.`,
        tone: 'success',
      });
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : 'Não foi possível salvar os tópicos importados.',
      );
    } finally {
      setSaving(false);
    }
  }

  function handleStartNewImport() {
    setSavedSummary(null);
    setDraft(null);
    setDraftNotice(null);
    setSaveError(null);
  }

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            to="/edital"
            className="inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Voltar para Edital
          </Link>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Importar edital
          </h1>
          <p className="prose-measure text-sm text-muted-foreground">
            Envie o PDF do edital ou peça uma sugestão por cargo e revise tudo antes de gravar.
          </p>
        </div>

        {targetExam && activeProfiles.length > 1 && !draft && !savedSummary ? (
          <div className="flex flex-col gap-1">
            <label
              htmlFor="import-target-exam"
              className="text-xs font-semibold text-muted-foreground"
            >
              Concurso de destino
            </label>
            <select
              id="import-target-exam"
              value={targetExam.id}
              onChange={(event) => {
                const nextId = event.target.value;
                setSelectedExamId(nextId);
              }}
              className="guara-native-select min-h-9 px-3 text-sm font-medium"
            >
              {activeProfiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>
          </div>
        ) : targetExam ? (
          <p className="text-sm text-muted-foreground">
            Destino: <span className="font-semibold text-foreground">{targetExam.name}</span>
          </p>
        ) : null}
      </header>

      {saveError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {saveError}
        </p>
      ) : null}

      {profilesLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando concursos…
        </p>
      ) : !targetExam ? (
        <section className="flex flex-col items-center gap-4 py-10 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará aguardando a criação de um concurso."
            size="md"
          />
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-lg font-bold text-foreground">
              Crie um concurso primeiro
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Escolha um concurso de destino antes de importar matérias e tópicos do edital.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button
              type="button"
              variant="default"
              size="md"
              onClick={() => setExamDialogOpen(true)}
            >
              <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
              Criar concurso
            </Button>
            <Link
              to="/config/concursos"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Gerenciar concursos
            </Link>
          </div>
        </section>
      ) : savedSummary ? (
        <section
          aria-live="polite"
          className="flex flex-col items-start gap-4 border-t border-border py-8"
        >
          <div className="flex items-center gap-2 text-success">
            <CheckCircle2 className="size-5" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold text-foreground">
              Edital importado
            </h2>
          </div>
          <p className="font-mono text-sm text-muted-foreground tabular-nums">
            {savedSummary.createdSubjects} matérias novas · {savedSummary.createdTopics} tópicos
            novos · {savedSummary.linkedExistingTopics} vinculados ·{' '}
            {savedSummary.skippedDuplicates} duplicados ignorados
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/edital"
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Abrir no Edital
            </Link>
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={handleStartNewImport}
            >
              Nova importação
            </Button>
          </div>
        </section>
      ) : draft ? (
        <SyllabusReviewTable
          accountId={accountId}
          draft={draft}
          catalog={catalog}
          busy={saving}
          notice={draftNotice}
          onDraftChange={setDraft}
          onCancel={() => {
            setDraft(null);
            setDraftNotice(null);
            setSaveError(null);
          }}
          onConfirm={() => void handleConfirmImport()}
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          <div
            role="tablist"
            aria-label="Modo de importação"
            className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-border"
          >
            <button
              ref={(el) => {
                tabRefs.current[0] = el;
              }}
              id="import-tab-pdf"
              type="button"
              role="tab"
              aria-selected={activeTab === 'pdf'}
              aria-controls="import-tabpanel"
              tabIndex={activeTab === 'pdf' ? 0 : -1}
              onClick={() => setActiveTab('pdf')}
              onKeyDown={(event) => handleTabKeyDown(event, 0)}
              className={cn(
                'guara-pressable -mb-px inline-flex min-h-11 cursor-pointer items-center whitespace-nowrap border-b-2 px-1 text-sm',
                activeTab === 'pdf'
                  ? 'border-primary font-semibold text-foreground'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
              )}
            >
              PDF do edital
            </button>
            <button
              ref={(el) => {
                tabRefs.current[1] = el;
              }}
              id="import-tab-role"
              type="button"
              role="tab"
              aria-selected={activeTab === 'role'}
              aria-controls="import-tabpanel"
              tabIndex={activeTab === 'role' ? 0 : -1}
              onClick={() => setActiveTab('role')}
              onKeyDown={(event) => handleTabKeyDown(event, 1)}
              className={cn(
                'guara-pressable -mb-px inline-flex min-h-11 cursor-pointer items-center whitespace-nowrap border-b-2 px-1 text-sm',
                activeTab === 'role'
                  ? 'border-primary font-semibold text-foreground'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
              )}
            >
              Busca por cargo
            </button>
          </div>

          <section
            id="import-tabpanel"
            role="tabpanel"
            aria-labelledby={activeTab === 'pdf' ? 'import-tab-pdf' : 'import-tab-role'}
            className="min-w-0"
          >
            {activeTab === 'pdf' ? (
              <PdfUploadPanel
                storage={storage}
                accountId={accountId}
                targetExam={targetExam}
                catalog={catalog}
                pdfPipeline={pdfPipeline}
                aiRouter={aiRouter}
                onDraftReady={(nextDraft, notice) => {
                  setDraft(nextDraft);
                  setDraftNotice(notice);
                }}
              />
            ) : (
              <RoleSearchPanel
                accountId={accountId}
                targetExam={targetExam}
                catalog={catalog}
                aiRouter={aiRouter}
                onDraftReady={(nextDraft, notice) => {
                  setDraft(nextDraft);
                  setDraftNotice(notice);
                }}
              />
            )}
          </section>
        </div>
      )}

      <ExamFormDialog
        open={examDialogOpen}
        editingExam={null}
        busy={saving}
        onOpenChange={setExamDialogOpen}
        onSave={handleCreateExam}
      />
    </div>
  );
}

export default ImportSyllabusPage;

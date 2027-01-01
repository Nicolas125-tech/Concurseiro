import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronRight, FileUp, Plus, Search, Trash2 } from 'lucide-react';
import { startTransition, useMemo, useState } from 'react';
import {
  removeExamPackageUseCase,
  toggleExamPackageEnabledUseCase,
  type ExamPackage,
  type ExamPackageSource,
  type QuestionAnswerStatus,
  type QuestionFormat,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, ObjectStoragePort, StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GuaraMascot,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  loadQuestionBankSnapshot,
  objectStorageAdapter,
  questionBankQueryKeys,
} from '../../lib/question-bank-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { AssetPreviewImage } from './AssetPreviewImage';
import { ManualQuestionDialog } from './ManualQuestionDialog';

export interface ExamBankPageProps {
  readonly storage?: StoragePort;
  readonly objectStorage?: ObjectStoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
}

const DEFAULT_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

let fallbackIdSeq = 0;
const DEFAULT_ID_GENERATOR: IdGeneratorPort = {
  generate: () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    fallbackIdSeq += 1;
    return `qb-${Date.now()}-${fallbackIdSeq}`;
  },
};

const SOURCE_LABELS: Readonly<Record<ExamPackageSource, string>> = {
  pdf_import: 'PDF',
  manual: 'Manual',
  starter_public: 'Pacote inicial',
};

const FORMAT_LABELS: Readonly<Record<QuestionFormat, string>> = {
  multiple_choice_5: 'A–E',
  multiple_choice_4: 'A–D',
  cebraspe_tf: 'Certo/Errado',
};

const ANSWER_STATUS_META: Readonly<
  Record<QuestionAnswerStatus, { readonly label: string; readonly variant: 'success' | 'danger' | 'warning' }>
> = {
  valid: { label: 'Válida', variant: 'success' },
  annulled: { label: 'Anulada', variant: 'danger' },
  changed: { label: 'Alterada', variant: 'warning' },
};

export function ExamBankPage({
  storage = storageAdapter,
  objectStorage = objectStorageAdapter,
  accountId: accountIdProp,
  clock = DEFAULT_CLOCK,
  idGenerator = DEFAULT_ID_GENERATOR,
}: ExamBankPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const pushToast = useUiStore((state) => state.pushToast);
  const accountId = accountIdProp ?? storeAccountId;
  const queryClient = useQueryClient();

  const [searchQuery, setSearchQuery] = useState('');
  const [boardFilter, setBoardFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [expandedPkgId, setExpandedPkgId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [packageToRemove, setPackageToRemove] = useState<ExamPackage | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data: snapshot, isLoading } = useQuery({
    queryKey: questionBankQueryKeys.all(accountId),
    queryFn: () => loadQuestionBankSnapshot(storage, accountId),
  });

  const packages = useMemo(() => snapshot?.packages ?? [], [snapshot]);
  const questions = useMemo(() => snapshot?.questions ?? [], [snapshot]);
  const passages = useMemo(() => snapshot?.passages ?? [], [snapshot]);
  const assets = useMemo(() => snapshot?.assets ?? [], [snapshot]);
  const subjects = useMemo(() => snapshot?.subjects ?? [], [snapshot]);
  const topics = useMemo(() => snapshot?.topics ?? [], [snapshot]);

  const boards = useMemo(
    () => Array.from(new Set(packages.map((pkg) => pkg.board))).sort((a, b) => a.localeCompare(b)),
    [packages],
  );
  const years = useMemo(
    () => Array.from(new Set(packages.map((pkg) => pkg.year))).sort((a, b) => b - a),
    [packages],
  );

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (boardFilter && pkg.board !== boardFilter) {
        return false;
      }
      if (yearFilter && String(pkg.year) !== yearFilter) {
        return false;
      }
      if (statusFilter === 'enabled' && !pkg.enabled) {
        return false;
      }
      if (statusFilter === 'disabled' && pkg.enabled) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        pkg.title.toLowerCase().includes(q) ||
        pkg.board.toLowerCase().includes(q) ||
        pkg.agency.toLowerCase().includes(q) ||
        pkg.role.toLowerCase().includes(q)
      );
    });
  }, [packages, searchQuery, boardFilter, yearFilter, statusFilter]);

  const assetsById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
  const passagesById = useMemo(
    () => new Map(passages.map((passage) => [passage.id, passage])),
    [passages],
  );

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: questionBankQueryKeys.all(accountId) });
  }

  async function handleToggleEnabled(pkg: ExamPackage) {
    setActionError(null);
    setBusyId(pkg.id);
    try {
      await toggleExamPackageEnabledUseCase({
        storage,
        clock,
        accountId,
        packageId: pkg.id,
        enabled: !pkg.enabled,
      });
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível atualizar o status do pacote.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmRemove() {
    if (!packageToRemove) {
      return;
    }
    setActionError(null);
    setBusyId(packageToRemove.id);
    try {
      await removeExamPackageUseCase({
        storage,
        clock,
        accountId,
        packageId: packageToRemove.id,
      });
      pushToast({
        text: `Pacote "${packageToRemove.title}" removido.`,
        tone: 'success',
      });
      if (expandedPkgId === packageToRemove.id) {
        setExpandedPkgId(null);
      }
      setPackageToRemove(null);
      await refresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível remover o pacote.',
      );
    } finally {
      setBusyId(null);
    }
  }

  const totalRealQuestions = questions.filter((q) => q.origin === 'real_exam').length;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Banco de provas
          </h1>
          <p className="text-sm text-muted-foreground tabular">
            {packages.length} {packages.length === 1 ? 'pacote' : 'pacotes'} ·{' '}
            {totalRealQuestions} {totalRealQuestions === 1 ? 'questão real' : 'questões reais'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setManualOpen(true)}
          >
            <Plus data-icon="inline-start" aria-hidden="true" />
            Adicionar questão manual
          </Button>
          <Link
            to="/edital/provas/importar-pdf"
            className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
          >
            <FileUp data-icon="inline-start" aria-hidden="true" />
            Importar prova (PDF)
          </Link>
        </div>
      </header>

      {actionError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {actionError}
        </p>
      ) : null}

      <section aria-label="Filtros do banco de provas" className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Buscar provas por título, banca, órgão ou cargo"
            placeholder="Buscar banca, órgão, cargo…"
            value={searchQuery}
            onChange={(event) => {
              const next = event.target.value;
              startTransition(() => setSearchQuery(next));
            }}
            className="pl-9"
          />
        </div>

        <select
          aria-label="Filtrar por banca"
          value={boardFilter}
          onChange={(event) => setBoardFilter(event.target.value)}
          className="min-h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground"
        >
          <option value="">Todas as bancas</option>
          {boards.map((board) => (
            <option key={board} value={board}>
              {board}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por ano"
          value={yearFilter}
          onChange={(event) => setYearFilter(event.target.value)}
          className="min-h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground"
        >
          <option value="">Todos os anos</option>
          {years.map((yr) => (
            <option key={yr} value={String(yr)}>
              {yr}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por status"
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as 'all' | 'enabled' | 'disabled')
          }
          className="min-h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground"
        >
          <option value="all">Todos os status</option>
          <option value="enabled">Ativos</option>
          <option value="disabled">Inativos</option>
        </select>
      </section>

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando banco de provas…
        </p>
      ) : filteredPackages.length === 0 ? (
        <section className="flex flex-col items-center gap-4 border-t border-border py-10 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso aguardando provas reais cadastradas."
            size="md"
          />
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-lg font-bold text-foreground">
              {packages.length === 0
                ? 'Nenhuma prova real importada ainda'
                : 'Nenhum pacote corresponde aos filtros'}
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              {packages.length === 0
                ? 'Envie um PDF de prova oficial (com gabarito separado se desejar) ou cadastre uma questão manual.'
                : 'Ajuste a busca ou limpe os filtros de banca, ano e status.'}
            </p>
          </div>
          {packages.length === 0 ? (
            <Link
              to="/edital/provas/importar-pdf"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Importar primeira prova (PDF)
            </Link>
          ) : null}
        </section>
      ) : (
        <ul
          aria-label="Pacotes de provas reais"
          className="flex min-w-0 flex-col divide-y divide-border border-t border-b border-border"
        >
          {filteredPackages.map((pkg) => {
            const isExpanded = expandedPkgId === pkg.id;
            const pkgQuestions = questions.filter((q) => q.examPackageId === pkg.id);
            const busy = busyId === pkg.id;

            return (
              <li key={pkg.id} className="flex min-w-0 flex-col gap-3 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedPkgId(isExpanded ? null : pkg.id)}
                        className="guara-pressable inline-flex min-w-0 items-center gap-1.5 text-left font-display text-base font-bold text-foreground cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span className="truncate">{pkg.title}</span>
                      </button>
                      <Badge variant="outline">{SOURCE_LABELS[pkg.source]}</Badge>
                      <Badge variant={pkg.enabled ? 'success' : 'secondary'}>
                        {pkg.enabled ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground tabular">
                      {pkg.board} · {pkg.year} · {pkg.agency} · {pkg.role} ·{' '}
                      {pkg.level === 'superior' ? 'Superior' : 'Médio'} ·{' '}
                      {FORMAT_LABELS[pkg.format]} · {pkg.questionCount}{' '}
                      {pkg.questionCount === 1 ? 'questão' : 'questões'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pkg.enabled}
                      aria-label={`Ativar ou desativar ${pkg.title}`}
                      disabled={busy}
                      onClick={() => void handleToggleEnabled(pkg)}
                      className={cn(
                        'guara-pressable inline-flex min-h-9 items-center gap-2 rounded-md border px-3 text-xs font-semibold cursor-pointer disabled:opacity-50',
                        pkg.enabled
                          ? 'border-border bg-secondary text-foreground'
                          : 'border-input bg-card text-muted-foreground',
                      )}
                    >
                      {pkg.enabled ? 'Desativar' : 'Ativar'}
                    </button>

                    {pkg.isRemovable ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        aria-label={`Remover ${pkg.title}`}
                        onClick={() => setPackageToRemove(pkg)}
                      >
                        <Trash2 data-icon="inline-start" aria-hidden="true" />
                        {pkg.source === 'starter_public' ? 'Remover pacote inicial' : 'Remover'}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {isExpanded ? (
                  <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border pl-4">
                    {pkgQuestions.map((question) => {
                      const statusMeta = ANSWER_STATUS_META[question.answerStatus];
                      const passage = question.sharedPassageId
                        ? passagesById.get(question.sharedPassageId)
                        : undefined;
                      return (
                        <li key={question.id} className="flex min-w-0 flex-col gap-2 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-foreground tabular">
                              {question.questionNumber ? `Q${question.questionNumber}` : 'Questão'}
                            </span>
                            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                            {question.officialAnswer ? (
                              <span className="font-mono text-xs text-muted-foreground">
                                Gabarito: {question.officialAnswer === 'C_TF' ? 'Certo' : question.officialAnswer === 'E_TF' ? 'Errado' : question.officialAnswer}
                              </span>
                            ) : null}
                          </div>
                          {passage ? (
                            <p className="border-l-2 border-border pl-3 text-xs text-muted-foreground">
                              {passage.title ? `${passage.title}: ` : ''}
                              {passage.content}
                            </p>
                          ) : null}
                          <p className="prose-measure text-sm text-foreground">{question.statement}</p>
                          {question.assetIds.length > 0 ? (
                            <div className="flex flex-wrap gap-3">
                              {question.assetIds.map((assetId) => {
                                const asset = assetsById.get(assetId);
                                if (!asset) {
                                  return null;
                                }
                                return (
                                  <AssetPreviewImage
                                    key={asset.id}
                                    objectStorage={objectStorage}
                                    objectKey={asset.objectKey}
                                    alt={asset.altText}
                                    className="h-24 w-auto max-w-xs rounded-md border border-border bg-secondary object-contain"
                                  />
                                );
                              })}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <ManualQuestionDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        storage={storage}
        accountId={accountId}
        subjects={subjects}
        topics={topics}
        clock={clock}
        idGenerator={idGenerator}
        onSaved={async ({ added, skippedDuplicates }) => {
          await refresh();
          pushToast({
            text: `${added} adicionadas · ${skippedDuplicates} duplicadas ignoradas`,
            tone: added > 0 ? 'success' : 'default',
          });
        }}
      />

      <Dialog
        open={packageToRemove !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPackageToRemove(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remover pacote de provas?</DialogTitle>
            <DialogDescription>
              O pacote &ldquo;{packageToRemove?.title}&rdquo; e suas questões serão removidos do seu
              banco local. Essa ação pode ser revertida apenas reimportando o arquivo.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setPackageToRemove(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={busyId !== null}
              onClick={() => void handleConfirmRemove()}
            >
              Confirmar remoção
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default ExamBankPage;

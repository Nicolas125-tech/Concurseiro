import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Upload,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  STUDY_DAY_LONG_LABELS,
  STUDY_PLAN_DEFAULT_DAILY_MINUTES,
  STUDY_PLAN_DEFAULT_STUDY_DAYS,
  addDaysToCivilDate,
  computeWeeklyPlanSummary,
  exportPlanBlocksCsv,
  findNextStudyDate,
  formatShortCivilDatePtBr,
  getCivilDayOfWeek,
  getTodayCivilDate,
  getWeekStartDate,
  type ImportPlanBlockDraft,
  type StudyBlock,
  type StudyBlockWeight,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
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
  buttonVariants,
  cn,
} from '@guara/design-system';
import { getStudyRoutine } from '../../lib/onboarding-client';
import {
  buildDatedFilename,
  storageAdapter,
  triggerBrowserDownload,
} from '../../lib/storage-client';
import {
  CRYPTO_STUDY_PLAN_ID_GEN,
  SYSTEM_STUDY_PLAN_CLOCK,
  commitPlanImport,
  completeBlock,
  fetchStudyPlanCatalog,
  fetchWeekStudyBlocks,
  generatePlanWithOptionalAi,
  postponeBlock,
  removeBlock,
  reopenBlock,
  saveManualBlock,
  studyPlanQueryKeys,
} from '../../lib/study-plan-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { GeneratePlanDialog } from './GeneratePlanDialog';
import { ImportPlanDialog } from './ImportPlanDialog';
import { StudyBlockFormDialog } from './StudyBlockFormDialog';
import { StudyBlockRow } from './StudyBlockRow';

export interface WeeklyPlanPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
}

export function WeeklyPlanPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_STUDY_PLAN_CLOCK,
  idGenerator = CRYPTO_STUDY_PLAN_ID_GEN,
}: WeeklyPlanPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;
  const queryClient = useQueryClient();

  const todayIso = useMemo(() => getTodayCivilDate(clock), [clock]);
  const initialWeekStart = useMemo(() => getWeekStartDate(todayIso), [todayIso]);

  const [weekStartDate, setWeekStartDate] = useState(initialWeekStart);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<StudyBlock | null>(null);
  const [blockToDelete, setBlockToDelete] = useState<StudyBlock | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyBlockId, setBusyBlockId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const { data: profiles = [], isLoading: profilesLoading } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });

  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(
    profiles,
    storedExamId,
    storeActiveExamId,
  );
  const activeExam = profiles.find((profile) => profile.id === activeExamId) ?? null;

  const { data: routine = null } = useQuery({
    queryKey: ['study-plan', accountId, 'routine'],
    queryFn: () => getStudyRoutine(storage, accountId),
  });

  const { data: catalog } = useQuery({
    queryKey: studyPlanQueryKeys.catalog(accountId, activeExamId),
    queryFn: () => fetchStudyPlanCatalog(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const { data: blocks = [], isLoading: blocksLoading } = useQuery({
    queryKey: studyPlanQueryKeys.week(accountId, activeExamId, weekStartDate),
    queryFn: () => fetchWeekStudyBlocks(activeExamId!, weekStartDate, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const dailyMinutes = routine?.dailyMinutes ?? STUDY_PLAN_DEFAULT_DAILY_MINUTES;
  const studyDays = routine?.studyDays ?? STUDY_PLAN_DEFAULT_STUDY_DAYS;
  const subjects = useMemo(() => catalog?.subjects ?? [], [catalog]);
  const topics = useMemo(() => catalog?.topics ?? [], [catalog]);
  const topicCount = catalog?.topicCountForExam ?? 0;

  const subjectNameById = useMemo(
    () => new Map(subjects.map((subject) => [subject.id, subject.name])),
    [subjects],
  );

  const summary = useMemo(
    () => computeWeeklyPlanSummary(blocks, weekStartDate),
    [blocks, weekStartDate],
  );

  const dayGroups = useMemo(() => {
    const map = new Map<string, StudyBlock[]>();
    for (const block of blocks) {
      const list = map.get(block.plannedDate) ?? [];
      list.push(block);
      map.set(block.plannedDate, list);
    }
    return Array.from(map.entries())
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
      .map(([date, items]) => ({
        date,
        dayName: STUDY_DAY_LONG_LABELS[getCivilDayOfWeek(date)] ?? '',
        shortDate: formatShortCivilDatePtBr(date),
        totalMinutes: items.reduce((acc, item) => acc + item.plannedMinutes, 0),
        isActiveStudyDay: studyDays.includes(getCivilDayOfWeek(date)),
        items: [...items].sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id)),
      }));
  }, [blocks, studyDays]);

  const weekEndDate = addDaysToCivilDate(weekStartDate, 6);

  async function refreshWeek() {
    await queryClient.invalidateQueries({ queryKey: studyPlanQueryKeys.all(accountId) });
  }

  async function handleGenerate(input: {
    readonly weekStartDate: string;
    readonly dailyMinutes: number;
    readonly studyDays: readonly number[];
    readonly useAiOrdering: boolean;
  }): Promise<{ readonly ok: boolean; readonly error?: string }> {
    if (!activeExamId) {
      return { ok: false, error: 'Selecione um concurso ativo antes de gerar o plano.' };
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await generatePlanWithOptionalAi({
        storage,
        clock,
        idGenerator,
        accountId,
        examProfileId: activeExamId,
        weekStartDate: input.weekStartDate,
        dailyMinutes: input.dailyMinutes,
        studyDays: input.studyDays,
        useAiOrdering: input.useAiOrdering,
      });

      if (!result.ok) {
        return {
          ok: false,
          error: result.error ?? 'Não foi possível gerar o plano semanal.',
        };
      }

      setWeekStartDate(input.weekStartDate);
      await refreshWeek();
      const count = result.blocks?.length ?? 0;
      const baseMsg = `Plano gerado com ${count} ${count === 1 ? 'bloco' : 'blocos'} (limite ${input.dailyMinutes} min/dia).`;
      setStatusMessage(result.notice ? `${baseMsg} ${result.notice}` : baseMsg);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Erro ao gerar o plano semanal.',
      };
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitImport(
    rows: readonly ImportPlanBlockDraft[],
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    if (!activeExamId) {
      return { ok: false, error: 'Selecione um concurso ativo antes de importar.' };
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await commitPlanImport({
        storage,
        clock,
        idGenerator,
        accountId,
        examProfileId: activeExamId,
        rows,
      });
      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      const firstImportedDate = result.blocks[0]?.plannedDate;
      if (firstImportedDate) {
        setWeekStartDate(getWeekStartDate(firstImportedDate));
      }
      await refreshWeek();
      setStatusMessage(
        `${result.blocks.length} ${result.blocks.length === 1 ? 'bloco importado' : 'blocos importados'} para o plano.`,
      );
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Não foi possível importar os blocos.',
      };
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveBlock(input: {
    readonly blockId?: string;
    readonly subjectId: string;
    readonly topicId?: string;
    readonly title: string;
    readonly plannedDate: string;
    readonly plannedMinutes: number;
    readonly weight: StudyBlockWeight;
    readonly notes?: string;
  }) {
    if (!activeExamId) {
      throw new Error('Selecione um concurso ativo antes de salvar o bloco.');
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const saved = await saveManualBlock({
        storage,
        clock,
        idGenerator,
        accountId,
        examProfileId: activeExamId,
        ...(input.blockId ? { blockId: input.blockId } : {}),
        input: {
          subjectId: input.subjectId,
          ...(input.topicId ? { topicId: input.topicId } : {}),
          title: input.title,
          plannedDate: input.plannedDate,
          plannedMinutes: input.plannedMinutes,
          weight: input.weight,
          ...(input.notes ? { notes: input.notes } : {}),
        },
      });
      setWeekStartDate(getWeekStartDate(saved.plannedDate));
      await refreshWeek();
      setStatusMessage(
        input.blockId
          ? `Bloco "${saved.title}" atualizado.`
          : `Bloco "${saved.title}" adicionado ao dia ${formatShortCivilDatePtBr(saved.plannedDate)}.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleComplete(block: StudyBlock) {
    if (!activeExamId) return;
    setBusyBlockId(block.id);
    setErrorMessage(null);
    try {
      if (block.status === 'completed') {
        await reopenBlock({
          storage,
          clock,
          accountId,
          examProfileId: activeExamId,
          blockId: block.id,
        });
        setStatusMessage(`Bloco "${block.title}" reaberto.`);
      } else {
        await completeBlock({
          storage,
          clock,
          accountId,
          examProfileId: activeExamId,
          blockId: block.id,
        });
        setStatusMessage(`Bloco "${block.title}" concluído.`);
      }
      await refreshWeek();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível atualizar o bloco.',
      );
    } finally {
      setBusyBlockId(null);
    }
  }

  async function handlePostpone(block: StudyBlock) {
    if (!activeExamId) return;
    setBusyBlockId(block.id);
    setErrorMessage(null);
    try {
      const nextDate = findNextStudyDate(block.plannedDate, studyDays);
      await postponeBlock({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
        blockId: block.id,
        studyDays,
      });
      await refreshWeek();
      setStatusMessage(
        `Bloco "${block.title}" movido para ${formatShortCivilDatePtBr(nextDate)} sem perder seu progresso.`,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível reagendar o bloco.',
      );
    } finally {
      setBusyBlockId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!activeExamId || !blockToDelete) return;
    setBusyBlockId(blockToDelete.id);
    setErrorMessage(null);
    try {
      const deletedTitle = blockToDelete.title;
      await removeBlock({
        storage,
        clock,
        accountId,
        examProfileId: activeExamId,
        blockId: blockToDelete.id,
      });
      setBlockToDelete(null);
      await refreshWeek();
      setStatusMessage(`Bloco "${deletedTitle}" removido do plano.`);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível remover o bloco.',
      );
    } finally {
      setBusyBlockId(null);
    }
  }

  function handleExportCsv() {
    if (blocks.length === 0) {
      setStatusMessage('Não há blocos nesta semana para exportar.');
      return;
    }
    const csv = exportPlanBlocksCsv(blocks, subjectNameById);
    const filename = buildDatedFilename('guara-plano-semanal', 'csv');
    triggerBrowserDownload(filename, csv, 'text/csv;charset=utf-8');
    setStatusMessage(`Plano semanal exportado em CSV (${blocks.length} blocos).`);
  }

  const isLoading = profilesLoading || (Boolean(activeExamId) && blocksLoading);

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Plano semanal
          </h1>
          <p className="text-sm text-muted-foreground tabular">
            {activeExam ? `${activeExam.name} · ` : ''}
            {formatShortCivilDatePtBr(weekStartDate)} a {formatShortCivilDatePtBr(weekEndDate)}
            {activeExam ? ` · Meta ${dailyMinutes} min/dia` : ''}
          </p>
        </div>

        {activeExam ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setEditingBlock(null);
                setFormOpen(true);
              }}
            >
              <Plus data-icon="inline-start" aria-hidden="true" />
              Adicionar bloco
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => setImportOpen(true)}
            >
              <Upload data-icon="inline-start" aria-hidden="true" />
              Importar cronograma
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={busy}
              onClick={() => setGenerateOpen(true)}
            >
              <CalendarPlus data-icon="inline-start" aria-hidden="true" />
              Gerar plano
            </Button>
          </div>
        ) : null}
      </header>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <p
        role="status"
        aria-live="polite"
        data-testid="study-plan-status"
        className={cn(
          'text-sm',
          statusMessage ? 'font-medium text-muted-foreground' : 'sr-only',
        )}
      >
        {statusMessage ?? ''}
      </p>

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando plano semanal…
        </p>
      ) : !activeExam ? (
        <section className="flex flex-col items-center gap-4 py-10 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará aguardando a seleção de um concurso ativo."
            size="md"
          />
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-lg font-bold text-foreground">
              Nenhum concurso ativo selecionado
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Escolha ou crie um concurso no edital para gerar seu plano semanal em blocos
              diários.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/inicio-guiado/concurso"
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Abrir início guiado
            </Link>
            <Link
              to="/edital"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Ir para Edital
            </Link>
          </div>
        </section>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          <section
            aria-label="Resumo semanal do plano"
            data-testid="weekly-plan-summary"
            className="flex flex-col gap-4 border-b border-border pb-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-3">
                <span
                  data-testid="weekly-plan-percent"
                  className="font-mono text-2xl font-bold text-foreground tabular"
                >
                  {summary.completionPercent}%
                </span>
                <span
                  data-testid="weekly-plan-minutes"
                  className="text-sm text-muted-foreground tabular"
                >
                  {summary.completedMinutes} / {summary.totalPlannedMinutes} min concluídos
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Semana anterior"
                  onClick={() => setWeekStartDate((prev) => addDaysToCivilDate(prev, -7))}
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setWeekStartDate(initialWeekStart)}
                >
                  Semana atual
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Próxima semana"
                  onClick={() => setWeekStartDate((prev) => addDaysToCivilDate(prev, 7))}
                >
                  <ChevronRight aria-hidden="true" />
                </Button>
                {blocks.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleExportCsv}
                  >
                    <Download data-icon="inline-start" aria-hidden="true" />
                    Exportar CSV
                  </Button>
                ) : null}
              </div>
            </div>

            <div
              role="progressbar"
              aria-label="Progresso semanal do plano"
              aria-valuenow={summary.completionPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="guara-progress-track w-full"
            >
              <div
                className="guara-progress-fill guara-onboarding-progress-fill"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, summary.completionPercent / 100))})`,
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular">
              <Badge variant="outline" data-testid="weekly-pending-count">
                {summary.pendingBlocks} pendentes
              </Badge>
              <Badge variant="success" data-testid="weekly-completed-count">
                {summary.completedBlocks} concluídos
              </Badge>
              <Badge variant="secondary" data-testid="weekly-postponed-count">
                {summary.postponedBlocks} adiados
              </Badge>
            </div>
          </section>

          {dayGroups.length === 0 ? (
            <section className="flex flex-col items-center gap-4 py-8 text-center">
              <GuaraMascot
                state="empty"
                alt="Lobo-guará pronto para montar seu plano da semana."
                size="md"
              />
              <div className="flex flex-col gap-1">
                <h2 className="font-display text-lg font-bold text-foreground">
                  Nenhum bloco planejado nesta semana
                </h2>
                <p className="prose-measure text-sm text-muted-foreground">
                  {topicCount === 0
                    ? 'Cadastre matérias e tópicos no edital para gerar seu cronograma automaticamente ou adicione blocos manualmente.'
                    : 'Gere seu plano automático pelos pesos do edital ou importe um cronograma em CSV/texto.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {topicCount === 0 ? (
                  <Link
                    to="/edital"
                    className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
                  >
                    Ir para Edital
                  </Link>
                ) : null}
              </div>
            </section>
          ) : (
            <div className="flex min-w-0 flex-col gap-8" data-testid="weekly-plan-days">
              {dayGroups.map((group) => (
                <section
                  key={group.date}
                  data-testid={`plan-day-section-${group.date}`}
                  aria-labelledby={`day-heading-${group.date}`}
                  className="flex min-w-0 flex-col"
                >
                  <div
                    data-testid={`plan-day-header-${group.date}`}
                    className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2"
                  >
                    <h2
                      id={`day-heading-${group.date}`}
                      className="font-display text-base font-bold text-foreground"
                    >
                      {group.shortDate} · {group.dayName}
                    </h2>
                    <span
                      data-testid={`plan-day-total-${group.date}`}
                      className="font-mono text-xs font-semibold text-muted-foreground tabular"
                    >
                      {group.totalMinutes} min
                      {group.isActiveStudyDay ? ` / ${dailyMinutes} min` : ''}
                    </span>
                  </div>

                  <ul className="flex flex-col">
                    {group.items.map((block) => (
                      <StudyBlockRow
                        key={block.id}
                        block={block}
                        subjectName={subjectNameById.get(block.subjectId) ?? ''}
                        busy={busy || busyBlockId === block.id}
                        onToggleComplete={(item) => void handleToggleComplete(item)}
                        onPostpone={(item) => void handlePostpone(item)}
                        onEdit={(item) => {
                          setEditingBlock(item);
                          setFormOpen(true);
                        }}
                        onRequestDelete={(item) => setBlockToDelete(item)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      <GeneratePlanDialog
        open={generateOpen}
        busy={busy}
        defaultWeekStartDate={weekStartDate}
        defaultDailyMinutes={dailyMinutes}
        defaultStudyDays={studyDays}
        topicCount={topicCount}
        onOpenChange={setGenerateOpen}
        onGenerate={handleGenerate}
      />

      <ImportPlanDialog
        open={importOpen}
        busy={busy}
        subjects={subjects}
        topics={topics}
        onOpenChange={setImportOpen}
        onCommit={handleCommitImport}
      />

      <StudyBlockFormDialog
        open={formOpen}
        busy={busy}
        editingBlock={editingBlock}
        defaultDate={weekStartDate}
        subjects={subjects}
        topics={topics}
        onOpenChange={(nextOpen) => {
          setFormOpen(nextOpen);
          if (!nextOpen) {
            setEditingBlock(null);
          }
        }}
        onSave={handleSaveBlock}
      />

      <Dialog
        open={Boolean(blockToDelete)}
        onOpenChange={(open) => {
          if (!open) setBlockToDelete(null);
        }}
      >
        <DialogContent className="w-[min(94vw,26rem)]">
          <DialogHeader>
            <DialogTitle>Remover bloco</DialogTitle>
            <DialogDescription>
              O bloco &ldquo;{blockToDelete?.title ?? ''}&rdquo; será removido do seu plano
              semanal.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={Boolean(busyBlockId)}
              onClick={() => setBlockToDelete(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="default"
              size="md"
              disabled={Boolean(busyBlockId)}
              onClick={() => void handleConfirmDelete()}
            >
              Confirmar remoção
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default WeeklyPlanPage;

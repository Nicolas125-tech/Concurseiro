import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, FolderPlus, Plus, Search } from 'lucide-react';
import { startTransition, useMemo, useState } from 'react';
import {
  countCompletedMilestones,
  examProgress,
  getWeightLabel,
  subjectProgress,
  topicProgress,
  type ExamSyllabusSnapshot,
  type MilestoneKey,
  type TopicWeight,
  type UpsertExamProfileInput,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Button,
  GuaraMascot,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { storageAdapter } from '../../lib/storage-client';
import {
  activateExamProfile,
  addSyllabusSubject,
  addSyllabusTopic,
  changeTopicLinkWeight,
  createSyllabusExamProfile,
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  fetchCatalogSuggestions,
  fetchExamSyllabusSnapshot,
  invalidateSyllabusQueries,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
  toggleTopicMilestone,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { ExamFormDialog } from './ExamFormDialog';
import { SubjectDetailPanel } from './SubjectDetailPanel';
import { SubjectFormDialog, TopicFormDialog } from './SyllabusItemDialogs';

export interface SyllabusMasterDetailPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

function applyOptimisticMilestoneToSnapshot(
  snapshot: ExamSyllabusSnapshot,
  linkId: string,
  milestone: MilestoneKey,
  nextValue: boolean,
): ExamSyllabusSnapshot {
  const targetLink = snapshot.subjects
    .flatMap((subject) => subject.topics)
    .find((topic) => topic.link.id === linkId)?.link;
  if (!targetLink) {
    return snapshot;
  }

  const nextSubjects = snapshot.subjects.map((subjectItem) => {
    const nextTopics = subjectItem.topics.map((topicItem) => {
      const shouldUpdate =
        topicItem.link.id === linkId ||
        (!targetLink.decoupled &&
          topicItem.link.topicId === targetLink.topicId &&
          !topicItem.link.decoupled);
      if (!shouldUpdate) {
        return topicItem;
      }
      const nextMilestones = {
        ...topicItem.link.milestones,
        [milestone]: nextValue,
      };
      return {
        ...topicItem,
        link: {
          ...topicItem.link,
          milestones: nextMilestones,
        },
        progress: topicProgress(nextMilestones),
        completedMilestones: countCompletedMilestones(nextMilestones),
      };
    });

    return {
      ...subjectItem,
      progress: subjectProgress(nextTopics.map((item) => item.link)),
      topics: nextTopics,
    };
  });

  const allLinks = nextSubjects.flatMap((item) => item.topics.map((topic) => topic.link));
  return {
    ...snapshot,
    examProgress: examProgress(allLinks),
    completedTopics: allLinks.filter((link) => countCompletedMilestones(link.milestones) === 5)
      .length,
    subjects: nextSubjects,
  };
}

function applyOptimisticWeightToSnapshot(
  snapshot: ExamSyllabusSnapshot,
  linkId: string,
  weight: TopicWeight,
): ExamSyllabusSnapshot {
  const nextSubjects = snapshot.subjects.map((subjectItem) => {
    const nextTopics = subjectItem.topics.map((topicItem) =>
      topicItem.link.id === linkId
        ? { ...topicItem, link: { ...topicItem.link, weight } }
        : topicItem,
    );
    return {
      ...subjectItem,
      progress: subjectProgress(nextTopics.map((item) => item.link)),
      topics: nextTopics,
    };
  });
  const allLinks = nextSubjects.flatMap((item) => item.topics.map((topic) => topic.link));
  return {
    ...snapshot,
    examProgress: examProgress(allLinks),
    subjects: nextSubjects,
  };
}

export function SyllabusMasterDetailPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: SyllabusMasterDetailPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const setActiveExamProfileId = useUiStore((state) => state.setActiveExamProfileId);
  const pushToast = useUiStore((state) => state.pushToast);
  const accountId = accountIdProp ?? storeAccountId;
  const client = useQueryClient();

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [deferredFilter, setDeferredFilter] = useState('');
  const [examDialogOpen, setExamDialogOpen] = useState(false);
  const [subjectDialogOpen, setSubjectDialogOpen] = useState(false);
  const [topicDialogOpen, setTopicDialogOpen] = useState(false);
  const [topicDefaultSubject, setTopicDefaultSubject] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyLinkId, setBusyLinkId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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

  const { data: snapshot = null, isLoading: snapshotLoading } = useQuery({
    queryKey: syllabusQueryKeys.snapshot(accountId, activeExamId),
    queryFn: () => fetchExamSyllabusSnapshot(activeExamId, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const { data: catalogSuggestions = [] } = useQuery({
    queryKey: syllabusQueryKeys.catalog(accountId),
    queryFn: () => fetchCatalogSuggestions(storage, accountId),
  });

  const filteredSubjects = useMemo(() => {
    const items = snapshot?.subjects ?? [];
    const normalized = deferredFilter.trim().toLowerCase();
    if (!normalized) {
      return items;
    }
    return items.filter(
      (item) =>
        item.subject.name.toLowerCase().includes(normalized) ||
        item.topics.some((topic) => topic.topic.name.toLowerCase().includes(normalized)),
    );
  }, [deferredFilter, snapshot]);

  const effectiveSelectedSubject =
    filteredSubjects.find((item) => item.subject.id === selectedSubjectId) ??
    filteredSubjects[0] ??
    null;

  const existingSubjectNames = useMemo(
    () =>
      Array.from(new Set(catalogSuggestions.map((item) => item.subjectName))).sort((a, b) =>
        a.localeCompare(b, 'pt-BR'),
      ),
    [catalogSuggestions],
  );

  async function handleCreateExam(input: UpsertExamProfileInput) {
    setBusy(true);
    setActionError(null);
    try {
      const created = await createSyllabusExamProfile(input, storage, accountId);
      await activateExamProfile(created.id, storage, accountId);
      setActiveExamProfileId(created.id);
      client.setQueryData(syllabusQueryKeys.activeExamId(accountId), created.id);
      await invalidateSyllabusQueries(accountId, client);
      pushToast({ text: `Concurso "${created.name}" criado.`, tone: 'success' });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddSubject(input: { readonly name: string; readonly weight: TopicWeight }) {
    if (!activeExamId) {
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const created = await addSyllabusSubject(
        { examProfileId: activeExamId, name: input.name, weight: input.weight },
        storage,
        accountId,
      );
      setSelectedSubjectId(created.id);
      await invalidateSyllabusQueries(accountId, client);
      pushToast({ text: `Matéria "${created.name}" adicionada.`, tone: 'success' });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddTopic(input: {
    readonly subjectName: string;
    readonly name: string;
    readonly weight: TopicWeight;
  }) {
    if (!activeExamId) {
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const created = await addSyllabusTopic(
        {
          examProfileId: activeExamId,
          subjectName: input.subjectName,
          topicName: input.name,
          weight: input.weight,
        },
        storage,
        accountId,
      );
      setSelectedSubjectId(created.subjectId);
      await invalidateSyllabusQueries(accountId, client);
      pushToast({ text: `Tópico "${input.name}" adicionado.`, tone: 'success' });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleMilestone(
    linkId: string,
    milestone: MilestoneKey,
    nextValue: boolean,
  ) {
    if (!activeExamId) {
      return;
    }
    setActionError(null);
    setBusyLinkId(linkId);
    const queryKey = syllabusQueryKeys.snapshot(accountId, activeExamId);
    const previous = client.getQueryData<ExamSyllabusSnapshot | null>(queryKey);
    if (previous) {
      client.setQueryData(
        queryKey,
        applyOptimisticMilestoneToSnapshot(previous, linkId, milestone, nextValue),
      );
    }

    try {
      await toggleTopicMilestone({ linkId, milestone, value: nextValue }, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
    } catch (error) {
      if (previous) {
        client.setQueryData(queryKey, previous);
      }
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível atualizar o marco.',
      );
    } finally {
      setBusyLinkId(null);
    }
  }

  async function handleChangeWeight(linkId: string, weight: TopicWeight) {
    if (!activeExamId) {
      return;
    }
    setActionError(null);
    setBusyLinkId(linkId);
    const queryKey = syllabusQueryKeys.snapshot(accountId, activeExamId);
    const previous = client.getQueryData<ExamSyllabusSnapshot | null>(queryKey);
    if (previous) {
      client.setQueryData(queryKey, applyOptimisticWeightToSnapshot(previous, linkId, weight));
    }

    try {
      await changeTopicLinkWeight({ linkId, weight }, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
    } catch (error) {
      if (previous) {
        client.setQueryData(queryKey, previous);
      }
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível atualizar o peso.',
      );
    } finally {
      setBusyLinkId(null);
    }
  }

  function openNewTopicModal(subjectName = '') {
    setTopicDefaultSubject(subjectName || effectiveSelectedSubject?.subject.name || '');
    setTopicDialogOpen(true);
  }

  const isLoading = profilesLoading || (Boolean(activeExamId) && snapshotLoading);
  const activeExam = snapshot?.examProfile ?? null;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Edital
          </h1>
          {activeExam ? (
            <p className="text-sm text-muted-foreground tabular">
              {activeExam.name}
              {activeExam.board ? ` · ${activeExam.board}` : ''}
              {' · '}
              <span className="font-mono font-semibold text-foreground">
                {snapshot?.examProgress ?? 0}%
              </span>
              {' concluído ('}
              {snapshot?.completedTopics ?? 0}/{snapshot?.totalTopics ?? 0} tópicos)
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Organize seus concursos, matérias e progresso por tópico.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeExam ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setExamDialogOpen(true)}
              >
                <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
                Novo concurso
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setSubjectDialogOpen(true)}
              >
                <FolderPlus data-icon="inline-start" className="size-4" aria-hidden="true" />
                Nova matéria
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => openNewTopicModal()}
              >
                <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
                Novo tópico
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              size="md"
              onClick={() => setExamDialogOpen(true)}
            >
              <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
              Criar primeiro concurso
            </Button>
          )}
        </div>
      </header>

      {actionError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {actionError}
        </p>
      ) : null}

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando edital…
        </p>
      ) : !activeExam ? (
        <section className="flex flex-col items-center gap-4 py-10 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso aguardando o primeiro concurso."
            size="md"
          />
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-lg font-bold text-foreground">
              Nenhum concurso ativo ainda
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Cadastre um concurso ou comece pelo início guiado para acompanhar matérias e tópicos
              compartilhados.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/inicio-guiado/concurso"
              className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
            >
              Abrir início guiado
            </Link>
            <Link
              to="/config/concursos"
              className={cn(buttonVariants({ variant: 'ghost', size: 'md' }))}
            >
              Gerenciar concursos
            </Link>
          </div>
        </section>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                aria-label="Filtrar matérias ou tópicos"
                placeholder="Filtrar matérias ou tópicos…"
                value={filterQuery}
                onChange={(event) => {
                  const next = event.target.value;
                  setFilterQuery(next);
                  startTransition(() => {
                    setDeferredFilter(next);
                  });
                }}
                className="pl-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Link
                to="/edital/importar"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              >
                Importar edital
              </Link>
              <Link
                to="/edital/plano"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              >
                Plano semanal
              </Link>
              <Link
                to="/edital/provas"
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
              >
                Banco de provas
              </Link>
            </div>
          </div>

          {filteredSubjects.length === 0 ? (
            <div className="flex flex-col items-start gap-3 border-t border-border py-8">
              <p className="text-sm text-muted-foreground">
                {deferredFilter.trim().length > 0
                  ? 'Nenhuma matéria ou tópico corresponde ao filtro.'
                  : 'Este concurso ainda não tem matérias cadastradas.'}
              </p>
              {deferredFilter.trim().length === 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSubjectDialogOpen(true)}
                >
                  Adicionar primeira matéria
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <div
                data-testid="edital-master-detail"
                className="guara-edital-grid guara-edital-desktop-only min-w-0 border-t border-border"
              >
                <nav
                  aria-label="Matérias do edital"
                  className="flex min-w-0 flex-col border-r border-border pr-4 pt-3"
                >
                  <ul className="flex flex-col divide-y divide-border">
                    {filteredSubjects.map((item) => {
                      const isSelected = effectiveSelectedSubject?.subject.id === item.subject.id;
                      return (
                        <li key={item.subject.id}>
                          <button
                            type="button"
                            aria-current={isSelected ? 'true' : undefined}
                            onClick={() => {
                              startTransition(() => {
                                setSelectedSubjectId(item.subject.id);
                              });
                            }}
                            className={cn(
                              'guara-pressable flex w-full cursor-pointer flex-col gap-1.5 px-2.5 py-3 text-left',
                              isSelected
                                ? 'bg-accent text-accent-foreground'
                                : 'text-foreground hover:bg-secondary',
                            )}
                          >
                            <div className="flex w-full min-w-0 items-baseline justify-between gap-2">
                              <span className="truncate text-sm font-semibold">
                                {item.subject.name}
                              </span>
                              <span className="shrink-0 font-mono text-xs font-semibold tabular">
                                {item.progress}%
                              </span>
                            </div>
                            <div
                              role="progressbar"
                              aria-label={`Progresso da matéria ${item.subject.name}`}
                              aria-valuenow={item.progress}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="guara-progress-track w-full"
                            >
                              <div
                                className="guara-progress-fill guara-onboarding-progress-fill"
                                style={{
                                  transform: `scaleX(${Math.max(0, Math.min(1, item.progress / 100))})`,
                                }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                              <span>Peso {getWeightLabel(item.weight)}</span>
                              <span className="tabular">
                                {item.topics.length}{' '}
                                {item.topics.length === 1 ? 'tópico' : 'tópicos'}
                              </span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </nav>

                <div className="min-w-0 pt-3 pl-6">
                  {effectiveSelectedSubject ? (
                    <SubjectDetailPanel
                      subjectItem={effectiveSelectedSubject}
                      busyLinkId={busyLinkId}
                      onToggleMilestone={(linkId, milestone, nextValue) =>
                        void handleToggleMilestone(linkId, milestone, nextValue)
                      }
                      onChangeWeight={(linkId, weight) => void handleChangeWeight(linkId, weight)}
                      onAddTopic={(subjectName) => openNewTopicModal(subjectName)}
                    />
                  ) : null}
                </div>
              </div>

              <ul
                data-testid="edital-mobile-subjects"
                aria-label="Matérias do edital"
                className="guara-edital-mobile-only flex min-w-0 flex-col divide-y divide-border border-t border-border"
              >
                {filteredSubjects.map((item) => (
                  <li key={item.subject.id}>
                    <Link
                      to="/edital/materia/$id"
                      params={{ id: item.subject.id }}
                      className="guara-pressable flex w-full min-w-0 flex-col gap-2 py-4 text-left"
                    >
                      <div className="flex w-full min-w-0 items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-base font-semibold text-foreground">
                          {item.subject.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="font-mono text-sm font-semibold text-foreground tabular">
                            {item.progress}%
                          </span>
                          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                        </div>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`Progresso da matéria ${item.subject.name}`}
                        aria-valuenow={item.progress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="guara-progress-track w-full"
                      >
                        <div
                          className="guara-progress-fill guara-onboarding-progress-fill"
                          style={{
                            transform: `scaleX(${Math.max(0, Math.min(1, item.progress / 100))})`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Peso {getWeightLabel(item.weight)}</span>
                        <span className="tabular">
                          {item.topics.length} {item.topics.length === 1 ? 'tópico' : 'tópicos'}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <ExamFormDialog
        open={examDialogOpen}
        editingExam={null}
        busy={busy}
        onOpenChange={setExamDialogOpen}
        onSave={handleCreateExam}
      />

      <SubjectFormDialog
        open={subjectDialogOpen}
        busy={busy}
        existingSubjectNames={existingSubjectNames}
        onOpenChange={setSubjectDialogOpen}
        onSave={handleAddSubject}
      />

      <TopicFormDialog
        open={topicDialogOpen}
        busy={busy}
        defaultSubjectName={topicDefaultSubject}
        catalogSuggestions={catalogSuggestions}
        onOpenChange={setTopicDialogOpen}
        onSave={handleAddTopic}
      />
    </div>
  );
}

export default SyllabusMasterDetailPage;

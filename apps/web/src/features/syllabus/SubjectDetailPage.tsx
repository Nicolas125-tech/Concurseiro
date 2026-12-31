import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import type { MilestoneKey, TopicWeight } from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import { storageAdapter } from '../../lib/storage-client';
import {
  addSyllabusTopic,
  changeTopicLinkWeight,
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
import { SubjectDetailPanel } from './SubjectDetailPanel';
import { TopicFormDialog } from './SyllabusItemDialogs';

export interface SubjectDetailPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly subjectIdOverride?: string;
}

export function SubjectDetailPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  subjectIdOverride,
}: SubjectDetailPageProps) {
  const params = useParams({ strict: false }) as { id?: string };
  const subjectId = subjectIdOverride ?? params.id ?? '';
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const pushToast = useUiStore((state) => state.pushToast);
  const accountId = accountIdProp ?? storeAccountId;
  const client = useQueryClient();

  const [topicDialogOpen, setTopicDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLinkId, setBusyLinkId] = useState<string | null>(null);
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

  const { data: snapshot = null, isLoading: snapshotLoading } = useQuery({
    queryKey: syllabusQueryKeys.snapshot(accountId, activeExamId),
    queryFn: () => fetchExamSyllabusSnapshot(activeExamId, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const { data: catalogSuggestions = [] } = useQuery({
    queryKey: syllabusQueryKeys.catalog(accountId),
    queryFn: () => fetchCatalogSuggestions(storage, accountId),
  });

  const subjectItem = snapshot?.subjects.find((item) => item.subject.id === subjectId) ?? null;

  async function handleToggleMilestone(
    linkId: string,
    milestone: MilestoneKey,
    nextValue: boolean,
  ) {
    setErrorMessage(null);
    setBusyLinkId(linkId);
    try {
      await toggleTopicMilestone({ linkId, milestone, value: nextValue }, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível atualizar o marco.',
      );
    } finally {
      setBusyLinkId(null);
    }
  }

  async function handleChangeWeight(linkId: string, weight: TopicWeight) {
    setErrorMessage(null);
    setBusyLinkId(linkId);
    try {
      await changeTopicLinkWeight({ linkId, weight }, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível atualizar o peso.',
      );
    } finally {
      setBusyLinkId(null);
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
    try {
      await addSyllabusTopic(
        {
          examProfileId: activeExamId,
          subjectName: input.subjectName,
          topicName: input.name,
          weight: input.weight,
        },
        storage,
        accountId,
      );
      await invalidateSyllabusQueries(accountId, client);
      pushToast({ text: `Tópico "${input.name}" adicionado.`, tone: 'success' });
    } finally {
      setBusy(false);
    }
  }

  const isLoading = profilesLoading || (Boolean(activeExamId) && snapshotLoading);

  return (
    <div className="guara-page flex min-w-0 flex-col gap-5">
      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando matéria…
        </p>
      ) : !subjectItem ? (
        <section className="flex flex-col items-center gap-4 py-10 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso indicando matéria não encontrada."
            size="md"
          />
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              Matéria não encontrada
            </h1>
            <p className="prose-measure text-sm text-muted-foreground">
              Esta matéria não existe no concurso ativo ou foi removida.
            </p>
          </div>
          <Link to="/edital" className={cn(buttonVariants({ variant: 'default', size: 'md' }))}>
            Voltar para Edital
          </Link>
        </section>
      ) : (
        <SubjectDetailPanel
          subjectItem={subjectItem}
          showBackLink
          isPrimaryCta
          busyLinkId={busyLinkId}
          onToggleMilestone={(linkId, milestone, nextValue) =>
            void handleToggleMilestone(linkId, milestone, nextValue)
          }
          onChangeWeight={(linkId, weight) => void handleChangeWeight(linkId, weight)}
          onAddTopic={() => setTopicDialogOpen(true)}
        />
      )}

      <TopicFormDialog
        open={topicDialogOpen}
        busy={busy}
        defaultSubjectName={subjectItem?.subject.name ?? ''}
        catalogSuggestions={catalogSuggestions}
        onOpenChange={setTopicDialogOpen}
        onSave={handleAddTopic}
      />
    </div>
  );
}

export default SubjectDetailPage;

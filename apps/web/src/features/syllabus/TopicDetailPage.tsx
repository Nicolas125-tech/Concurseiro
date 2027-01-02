import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, BookOpen, Link2, Trash2, Unlink } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  countCompletedMilestones,
  getWeightLabel,
  topicProgress,
  type MilestoneKey,
  type TopicDetailSnapshot,
  type TopicWeight,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  GuaraMascot,
  ToggleGroup,
  ToggleGroupItem,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { TopicNotesSchema } from '@guara/shared-schemas';
import { storageAdapter } from '../../lib/storage-client';
import {
  changeTopicLinkWeight,
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  fetchTopicDetailSnapshot,
  invalidateSyllabusQueries,
  removeTopicLink,
  resolveEffectiveActiveExamId,
  saveTopicLinkNotes,
  setTopicLinkDecoupled,
  syllabusQueryKeys,
  toggleTopicMilestone,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { MilestoneCheckRow } from './MilestoneCheckRow';

export interface TopicDetailPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly topicIdOverride?: string;
}

interface TopicNotesFormProps {
  readonly initialNotes: string;
  readonly busy: boolean;
  readonly onSave: (notes: string) => Promise<void>;
}

function TopicNotesForm({ initialNotes, busy, onSave }: TopicNotesFormProps) {
  const [notes, setNotes] = useState(initialNotes);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSavedNotice(null);

    const validation = TopicNotesSchema.safeParse({ notes });
    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Revise suas anotações antes de salvar.',
      );
      return;
    }

    try {
      await onSave(validation.data.notes);
      setSavedNotice('Anotações salvas neste concurso.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível salvar as anotações.',
      );
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-3">
      <Field invalid={Boolean(errorMessage)}>
        <FieldLabel htmlFor="topic-notes-input">Anotações locais deste concurso</FieldLabel>
        <textarea
          id="topic-notes-input"
          rows={5}
          value={notes}
          disabled={busy}
          placeholder="Registre pontos de atenção, artigos importantes ou diferenças de cobrança…"
          aria-invalid={errorMessage ? true : undefined}
          aria-describedby={errorMessage ? 'topic-notes-error' : 'topic-notes-hint'}
          onChange={(event) => {
            setNotes(event.target.value);
            if (errorMessage) {
              setErrorMessage(null);
            }
            if (savedNotice) {
              setSavedNotice(null);
            }
          }}
          className="min-h-28 w-full rounded-md border border-input bg-card px-3.5 py-2.5 text-base text-foreground placeholder:text-muted-foreground sm:text-sm"
        />
        <FieldDescription id="topic-notes-hint">
          As anotações ficam isoladas neste concurso e não sobrescrevem outros editais.
        </FieldDescription>
      </Field>

      {errorMessage ? (
        <p id="topic-notes-error" role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {savedNotice ? (
        <p role="status" aria-live="polite" className="text-sm font-medium text-success">
          {savedNotice}
        </p>
      ) : null}

      <div>
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar anotações'}
        </Button>
      </div>
    </form>
  );
}

export function TopicDetailPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  topicIdOverride,
}: TopicDetailPageProps) {
  const params = useParams({ strict: false }) as { id?: string };
  const linkOrTopicId = topicIdOverride ?? params.id ?? '';
  const navigate = useNavigate();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const pushToast = useUiStore((state) => state.pushToast);
  const accountId = accountIdProp ?? storeAccountId;
  const client = useQueryClient();

  const [busy, setBusy] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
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

  const detailQueryKey = syllabusQueryKeys.topicDetail(accountId, activeExamId, linkOrTopicId);
  const { data: detail = null, isLoading: detailLoading } = useQuery({
    queryKey: detailQueryKey,
    queryFn: () => fetchTopicDetailSnapshot(activeExamId, linkOrTopicId, storage, accountId),
    enabled: Boolean(linkOrTopicId),
  });

  async function handleToggleMilestone(milestone: MilestoneKey, nextValue: boolean) {
    if (!detail) {
      return;
    }
    setActionError(null);
    setBusy(true);

    const previous = client.getQueryData<TopicDetailSnapshot | null>(detailQueryKey);
    const nextMilestones = {
      ...detail.link.milestones,
      [milestone]: nextValue,
    };
    client.setQueryData<TopicDetailSnapshot>(detailQueryKey, {
      ...detail,
      link: {
        ...detail.link,
        milestones: nextMilestones,
      },
      progress: topicProgress(nextMilestones),
      completedMilestones: countCompletedMilestones(nextMilestones),
    });

    try {
      await toggleTopicMilestone(
        { linkId: detail.link.id, milestone, value: nextValue },
        storage,
        accountId,
      );
      await invalidateSyllabusQueries(accountId, client);
    } catch (error) {
      if (previous) {
        client.setQueryData(detailQueryKey, previous);
      }
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível atualizar o marco.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleDecouple() {
    if (!detail) {
      return;
    }
    setActionError(null);
    setBusy(true);
    const nextDecoupled = !detail.link.decoupled;
    try {
      await setTopicLinkDecoupled(
        { linkId: detail.link.id, decoupled: nextDecoupled },
        storage,
        accountId,
      );
      await invalidateSyllabusQueries(accountId, client);
      pushToast({
        text: nextDecoupled
          ? 'Tópico desacoplado neste concurso.'
          : 'Tópico reacoplado aos concursos ativos.',
        tone: 'success',
      });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível alterar o vínculo.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleWeightChange(weight: TopicWeight) {
    if (!detail) {
      return;
    }
    setActionError(null);
    setBusy(true);
    try {
      await changeTopicLinkWeight({ linkId: detail.link.id, weight }, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível atualizar o peso.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveNotes(notes: string) {
    if (!detail) {
      return;
    }
    setBusy(true);
    try {
      await saveTopicLinkNotes({ linkId: detail.link.id, notes }, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRemove() {
    if (!detail) {
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await removeTopicLink(detail.link.id, storage, accountId);
      await invalidateSyllabusQueries(accountId, client);
      setConfirmRemoveOpen(false);
      pushToast({ text: 'Tópico removido deste concurso.', tone: 'default' });
      void navigate({ to: '/edital' });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Não foi possível remover o tópico.',
      );
      setConfirmRemoveOpen(false);
    } finally {
      setBusy(false);
    }
  }

  const isLoading = profilesLoading || detailLoading;

  return (
    <div className="guara-page-narrow flex min-w-0 flex-col gap-6">
      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando tópico…
        </p>
      ) : !detail ? (
        <section className="flex flex-col items-center gap-4 py-10 text-center">
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso indicando tópico não encontrado."
            size="md"
          />
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              Tópico não encontrado
            </h1>
            <p className="prose-measure text-sm text-muted-foreground">
              Este tópico não existe no concurso ativo ou foi removido.
            </p>
          </div>
          <Link to="/edital" className={cn(buttonVariants({ variant: 'default', size: 'md' }))}>
            Voltar para Edital
          </Link>
        </section>
      ) : (
        <>
          <header className="flex flex-col gap-3 border-b border-border pb-5">
            <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-muted-foreground">
              <Link
                to="/edital/materia/$id"
                params={{ id: detail.subject.id }}
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                {detail.subject.name}
              </Link>
              <span>·</span>
              <span>{detail.examProfile.name}</span>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
                {detail.topic.name}
              </h1>
              <span
                data-testid="topic-detail-progress"
                className={cn(
                  'font-mono text-2xl font-bold tabular',
                  detail.progress === 100 ? 'text-success' : 'text-foreground',
                )}
              >
                {detail.progress}%
              </span>
            </div>

            <div
              role="progressbar"
              aria-label={`Progresso em ${detail.topic.name}`}
              aria-valuenow={detail.progress}
              aria-valuemin={0}
              aria-valuemax={100}
              className="guara-progress-track w-full"
            >
              <div
                className="guara-progress-fill guara-onboarding-progress-fill"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, detail.progress / 100))})`,
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {detail.link.decoupled ? (
                  <Badge variant="warning">Desacoplado</Badge>
                ) : detail.sharedExamCount > 1 ? (
                  <Badge variant="outline">
                    Compartilhado com {detail.sharedExamCount} concursos
                  </Badge>
                ) : (
                  <Badge variant="secondary">Exclusivo deste concurso</Badge>
                )}

                <span className="font-mono text-xs text-muted-foreground tabular">
                  {detail.completedMilestones}/5 marcos concluídos
                </span>
              </div>

              {detail.sharedExamCount > 1 || detail.link.decoupled ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleToggleDecouple()}
                >
                  {detail.link.decoupled ? (
                    <>
                      <Link2 data-icon="inline-start" className="size-4" aria-hidden="true" />
                      Reacoplar tópico neste concurso
                    </>
                  ) : (
                    <>
                      <Unlink data-icon="inline-start" className="size-4" aria-hidden="true" />
                      Desacoplar tópico neste concurso
                    </>
                  )}
                </Button>
              ) : null}
            </div>

            {!detail.link.decoupled && detail.sharedExamCount > 1 ? (
              <p className="text-xs text-muted-foreground">
                Sincronizado com: {detail.sharedExamNames.join(', ')}. Pesos e anotações continuam
                independentes em cada concurso.
              </p>
            ) : detail.link.decoupled ? (
              <p className="text-xs text-muted-foreground">
                As alterações nos marcos deste tópico valem apenas em {detail.examProfile.name}.
              </p>
            ) : null}
          </header>

          {actionError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {actionError}
            </p>
          ) : null}

          <section aria-labelledby="titulo-marcos" className="flex flex-col gap-3 border-b border-border pb-6">
            <h2 id="titulo-marcos" className="font-display text-lg font-bold text-foreground">
              Marcos de estudo
            </h2>
            <MilestoneCheckRow
              linkId={detail.link.id}
              topicName={detail.topic.name}
              milestones={detail.link.milestones}
              disabled={busy}
              layout="grid"
              onToggle={(milestone, nextValue) =>
                void handleToggleMilestone(milestone, nextValue)
              }
            />
          </section>

          <section aria-labelledby="titulo-peso" className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
            <div className="flex flex-col gap-0.5">
              <h2 id="titulo-peso" className="font-display text-lg font-bold text-foreground">
                Peso em {detail.examProfile.name}
              </h2>
              <p className="text-xs text-muted-foreground">
                Peso atual: {getWeightLabel(detail.link.weight)}. Alterar aqui não afeta outros
                concursos.
              </p>
            </div>
            <ToggleGroup
              aria-label="Selecionar peso do tópico neste concurso"
              value={[detail.link.weight]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === 'high' || next === 'medium' || next === 'low') {
                  void handleWeightChange(next);
                }
              }}
            >
              <ToggleGroupItem value="high">Alta</ToggleGroupItem>
              <ToggleGroupItem value="medium">Média</ToggleGroupItem>
              <ToggleGroupItem value="low">Baixa</ToggleGroupItem>
            </ToggleGroup>
          </section>

          <section aria-labelledby="titulo-anotacoes" className="flex flex-col gap-3 border-b border-border pb-6">
            <h2 id="titulo-anotacoes" className="font-display text-lg font-bold text-foreground">
              Anotações
            </h2>
            <TopicNotesForm
              key={`${detail.link.id}:${detail.link.revision}`}
              initialNotes={detail.link.notes ?? ''}
              busy={busy}
              onSave={handleSaveNotes}
            />
          </section>

          <section className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/estudar/aprender"
                search={{ topicId: detail.topic.id }}
                className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
              >
                <BookOpen data-icon="inline-start" className="size-4" aria-hidden="true" />
                Estudar
              </Link>
              <Link
                to="/estudar/questoes"
                className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
              >
                Questões
              </Link>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setConfirmRemoveOpen(true)}
            >
              <Trash2 data-icon="inline-start" className="size-4" aria-hidden="true" />
              Remover deste concurso
            </Button>
          </section>

          <Dialog open={confirmRemoveOpen} onOpenChange={setConfirmRemoveOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Remover tópico do concurso</DialogTitle>
                <DialogDescription>
                  Confirma remover <strong>{detail.topic.name}</strong> de{' '}
                  <strong>{detail.examProfile.name}</strong>? Se este tópico estiver presente em
                  outros concursos ativos, ele será preservado neles.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}>
                  Cancelar
                </DialogClose>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleConfirmRemove()}
                >
                  Confirmar remoção
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

export default TopicDetailPage;

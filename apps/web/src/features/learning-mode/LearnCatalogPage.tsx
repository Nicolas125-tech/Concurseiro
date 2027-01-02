import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowRight, Sparkles, WifiOff } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  MASTERY_LEVEL_LABELS,
  type LearningAiRouterExecutor,
  type MasteryLevel,
  type MicroLesson,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  fetchErrorNotebookCatalog,
  fetchErrorNotebookList,
} from '../../lib/error-notebook-client';
import {
  CRYPTO_LEARNING_ID_GEN,
  SYSTEM_LEARNING_CLOCK,
  fetchLearningLessons,
  generateReinforcementMicroLesson,
  learningModeQueryKeys,
  loadOrGenerateMicroLesson,
} from '../../lib/learning-mode-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';

export interface LearnCatalogPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly aiRouter?: LearningAiRouterExecutor;
  readonly isOffline?: boolean;
}

interface TopicTrackGroup {
  readonly key: string;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly topicId: string;
  readonly topicName: string;
  readonly masteryLevel: MasteryLevel;
  readonly recentErrorCount: number;
  readonly lessons: readonly MicroLesson[];
}

const MASTERY_BADGE_VARIANT: Readonly<Record<MasteryLevel, 'outline' | 'warning' | 'success'>> = {
  beginner: 'outline',
  practicing: 'warning',
  mastered: 'success',
};

export function LearnCatalogPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_LEARNING_CLOCK,
  idGenerator = CRYPTO_LEARNING_ID_GEN,
  aiRouter,
  isOffline,
}: LearnCatalogPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const search = useSearch({ strict: false }) as { readonly topicId?: string };
  const topicFilter = search.topicId?.trim() || undefined;

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [browserOffline, setBrowserOffline] = useState(() =>
    typeof globalThis.navigator !== 'undefined' ? globalThis.navigator.onLine === false : false,
  );

  useEffect(() => {
    const handleOnline = () => setBrowserOffline(false);
    const handleOffline = () => setBrowserOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const offlineActive = isOffline ?? browserOffline;

  const { data, isLoading } = useQuery({
    queryKey: learningModeQueryKeys.list(accountId, topicFilter),
    queryFn: () =>
      fetchLearningLessons({
        storage,
        accountId,
        ...(topicFilter ? { topicId: topicFilter } : {}),
      }),
  });

  const { data: catalog } = useQuery({
    queryKey: ['learning-mode', accountId, 'catalog-names'],
    queryFn: () => fetchErrorNotebookCatalog(storage, accountId),
  });

  const { data: errorSummary } = useQuery({
    queryKey: ['learning-mode', accountId, 'error-reinforcement'],
    queryFn: () =>
      fetchErrorNotebookList({
        storage,
        clock,
        accountId,
      }),
  });

  const lessons = useMemo(() => data?.lessons ?? [], [data?.lessons]);
  const masteryByTopicId = useMemo(() => data?.masteryByTopicId ?? {}, [data?.masteryByTopicId]);
  const corruptedCount = data?.corruptedCount ?? 0;

  const recentErrorsByTopic = useMemo(() => {
    const map = new Map<string, number>();
    for (const suggestion of errorSummary?.reinforcementSuggestions ?? []) {
      map.set(suggestion.topicId, suggestion.recentErrorCount);
    }
    return map;
  }, [errorSummary?.reinforcementSuggestions]);

  const groups = useMemo<readonly TopicTrackGroup[]>(() => {
    const bucket = new Map<
      string,
      {
        subjectId: string;
        topicId: string;
        lessons: MicroLesson[];
      }
    >();

    for (const lesson of lessons) {
      const key = `${lesson.subjectId}::${lesson.topicId}`;
      const existing = bucket.get(key);
      if (existing) {
        existing.lessons.push(lesson);
      } else {
        bucket.set(key, {
          subjectId: lesson.subjectId,
          topicId: lesson.topicId,
          lessons: [lesson],
        });
      }
    }

    const mapped: TopicTrackGroup[] = [];
    for (const [key, entry] of bucket.entries()) {
      const subjectName =
        catalog?.subjectsById[entry.subjectId]?.name ?? 'Estudo geral';
      const topicName =
        catalog?.topicsById[entry.topicId]?.name ?? 'Tópico de fixação';
      const masteryLevel = masteryByTopicId[entry.topicId]?.masteryLevel ?? 'beginner';
      const recentErrorCount = recentErrorsByTopic.get(entry.topicId) ?? 0;
      mapped.push({
        key,
        subjectId: entry.subjectId,
        subjectName,
        topicId: entry.topicId,
        topicName,
        masteryLevel,
        recentErrorCount,
        lessons: entry.lessons,
      });
    }

    mapped.sort((a, b) => {
      if (b.recentErrorCount !== a.recentErrorCount) {
        return b.recentErrorCount - a.recentErrorCount;
      }
      const bySubject = a.subjectName.localeCompare(b.subjectName, 'pt-BR');
      if (bySubject !== 0) {
        return bySubject;
      }
      return a.topicName.localeCompare(b.topicName, 'pt-BR');
    });

    return mapped;
  }, [catalog, lessons, masteryByTopicId, recentErrorsByTopic]);

  const topReinforcementTopicId =
    topicFilter ??
    groups.find((group) => group.recentErrorCount >= 3)?.topicId ??
    errorSummary?.reinforcementSuggestions[0]?.topicId ??
    lessons[0]?.topicId ??
    'top-limpe';
  const topReinforcementCount = recentErrorsByTopic.get(topReinforcementTopicId) ?? 0;
  const activeTopicName = topicFilter
    ? catalog?.topicsById[topicFilter]?.name ?? 'Tópico selecionado'
    : null;

  async function handleLoadStarterLesson() {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const targetSubject = topicFilter
        ? catalog?.topicsById[topicFilter]?.subjectId ?? 'subj-adm'
        : 'subj-adm';
      const targetTopic = topicFilter ?? 'top-limpe';
      const result = await loadOrGenerateMicroLesson({
        storage,
        clock,
        idGenerator,
        accountId,
        subjectId: targetSubject,
        topicId: targetTopic,
        subjectName: catalog?.subjectsById[targetSubject]?.name ?? 'Direito Administrativo',
        topicName:
          catalog?.topicsById[targetTopic]?.name ??
          'Princípios da Administração Pública (LIMPE)',
        cacheKey: 'starter:adm:limpe',
        ...(aiRouter ? { aiRouter } : {}),
        ...(isOffline !== undefined ? { isOffline } : {}),
        allowStarterFallback: true,
      });
      if (!result.ok) {
        setErrorMessage(result.message);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: learningModeQueryKeys.all(accountId) });
      if (topicFilter && result.lesson.topicId !== topicFilter) {
        setStatusMessage(
          result.source === 'cache'
            ? 'Micro-lição carregada do cache local sem usar IA.'
            : 'Lição inicial offline salva neste dispositivo.',
        );
        void navigate({
          to: '/estudar/aprender/$licaoId',
          params: { licaoId: result.lesson.id },
        });
        return;
      }
      setStatusMessage(
        result.source === 'cache'
          ? 'Micro-lição carregada do cache local sem usar IA.'
          : 'Lição inicial offline salva neste dispositivo.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateReinforcement(target: {
    readonly topicId: string;
    readonly subjectId?: string;
    readonly subjectName?: string;
    readonly topicName?: string;
  }) {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await generateReinforcementMicroLesson({
        storage,
        clock,
        idGenerator,
        accountId,
        topicId: target.topicId,
        ...(target.subjectId ? { subjectId: target.subjectId } : {}),
        ...(target.subjectName ? { subjectName: target.subjectName } : {}),
        ...(target.topicName ? { topicName: target.topicName } : {}),
        ...(aiRouter ? { aiRouter } : {}),
        ...(isOffline !== undefined ? { isOffline } : {}),
      });
      if (!result.ok) {
        setErrorMessage(result.message);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: learningModeQueryKeys.all(accountId) });
      setStatusMessage('Reforço salvo no cache local offline.');
      void navigate({
        to: '/estudar/aprender/$licaoId',
        params: { licaoId: result.lesson.id },
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Estudar
          </span>
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Aprender
          </h1>
          <p className="prose-measure text-base text-muted-foreground">
            Trilhas de micro-lições curtas com cache offline neste dispositivo e prática no seu ritmo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="default"
            size="md"
            disabled={busy}
            onClick={() => void handleLoadStarterLesson()}
          >
            Carregar lição offline
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={busy}
            className={cn(
              topReinforcementCount >= 3
                ? 'border-warning-border bg-warning-soft text-warning hover:opacity-90'
                : '',
            )}
            onClick={() => {
              const targetSubjectId = catalog?.topicsById[topReinforcementTopicId]?.subjectId;
              const targetSubjectName = targetSubjectId
                ? catalog?.subjectsById[targetSubjectId]?.name
                : undefined;
              const targetTopicName = catalog?.topicsById[topReinforcementTopicId]?.name;
              void handleGenerateReinforcement({
                topicId: topReinforcementTopicId,
                ...(targetSubjectId ? { subjectId: targetSubjectId } : {}),
                ...(targetSubjectName ? { subjectName: targetSubjectName } : {}),
                ...(targetTopicName ? { topicName: targetTopicName } : {}),
              });
            }}
          >
            <Sparkles data-icon="inline-start" className="size-4" aria-hidden="true" />
            Gerar reforço com meus erros
          </Button>
        </div>
      </header>

      {offlineActive ? (
        <p
          role="status"
          className="inline-flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground"
        >
          <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
          Modo offline: suas micro-lições salvas neste dispositivo continuam disponíveis.
        </p>
      ) : null}

      {activeTopicName ? (
        <div
          data-testid="learning-topic-filter"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-sm"
        >
          <span className="min-w-0 break-words text-muted-foreground">
            Filtrado pelo tópico:{' '}
            <strong className="font-semibold text-foreground">{activeTopicName}</strong>
          </span>
          <Link
            to="/estudar/aprender"
            className="font-semibold text-primary underline-offset-4 hover:underline"
          >
            Ver todas as trilhas
          </Link>
        </div>
      ) : null}

      {corruptedCount > 0 ? (
        <p
          data-testid="learning-corrupted-notice"
          role="status"
          className="border-b border-border pb-3 text-sm text-muted-foreground"
        >
          {corruptedCount === 1
            ? '1 registro inválido ou incompatível no cache local foi descartado com segurança.'
            : `${corruptedCount} registros inválidos ou incompatíveis no cache local foram descartados com segurança.`}
        </p>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive-border bg-destructive-soft px-4 py-3 text-sm text-foreground"
        >
          <span className="min-w-0 break-words font-medium text-destructive">{errorMessage}</span>
          <Link
            to="/config/ia"
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
          >
            Configurar IA
          </Link>
        </div>
      ) : null}

      {statusMessage ? (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {statusMessage}
        </p>
      ) : null}

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando micro-lições…
        </p>
      ) : groups.length === 0 ? (
        <section
          data-testid="learning-empty-state"
          className="flex flex-col items-start justify-between gap-6 border-t border-border py-10 sm:flex-row sm:items-center"
        >
          <div className="flex min-w-0 flex-col gap-3">
            <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
              {topicFilter
                ? 'Nenhuma micro-lição em cache para este tópico'
                : 'Nenhuma micro-lição disponível neste dispositivo'}
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Carregue a lição inicial offline para começar agora ou configure um provedor de IA para gerar novos reforços.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/config/ia"
                className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
              >
                Configurar IA
              </Link>
              <Link
                to="/estudar"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
              >
                Voltar para Estudar
              </Link>
            </div>
          </div>
          <GuaraMascot
            state="empty"
            alt="Lobo-guará em repouso aguardando micro-lições offline."
            size="md"
          />
        </section>
      ) : (
        <div
          data-testid="learning-cached-list"
          className="flex min-w-0 flex-col gap-8"
        >
          {groups.map((group) => {
            const masteryLabel = MASTERY_LEVEL_LABELS[group.masteryLevel];
            const needsReinforcement = group.recentErrorCount >= 3;
            return (
              <section
                key={group.key}
                aria-label={`${group.subjectName}: ${group.topicName}`}
                className="flex min-w-0 flex-col gap-2"
              >
                <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {group.subjectName}
                    </span>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h2 className="min-w-0 break-words font-display text-lg font-bold tracking-tight text-foreground">
                        {group.topicName}
                      </h2>
                      <Badge variant={MASTERY_BADGE_VARIANT[group.masteryLevel]}>
                        {masteryLabel}
                      </Badge>
                      {needsReinforcement ? (
                        <Badge
                          variant="warning"
                          data-testid={`reinforcement-highlight-${group.topicId}`}
                          className="max-w-full rounded-md whitespace-normal py-0.5 text-left leading-snug"
                        >
                          {group.recentErrorCount} erros recentes · reforço recomendado
                        </Badge>
                      ) : null}
                    </div>
                  </div>

                  {needsReinforcement ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`Gerar reforço com meus erros para ${group.topicName}`}
                      onClick={() =>
                        void handleGenerateReinforcement({
                          topicId: group.topicId,
                          subjectId: group.subjectId,
                          subjectName: group.subjectName,
                          topicName: group.topicName,
                        })
                      }
                    >
                      <Sparkles data-icon="inline-start" className="size-3.5" aria-hidden="true" />
                      Gerar reforço
                    </Button>
                  ) : null}
                </div>

                <ul className="flex min-w-0 flex-col divide-y divide-border">
                  {group.lessons.map((lesson) => (
                    <li
                      key={lesson.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-4"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="min-w-0 break-words text-base font-medium text-foreground">
                            {lesson.title}
                          </span>
                          <Badge
                            variant="outline"
                            className="max-w-full whitespace-normal text-left leading-snug"
                          >
                            Disponível offline
                          </Badge>
                          {lesson.kind === 'reinforcement' ? (
                            <Badge variant="warning">Reforço</Badge>
                          ) : null}
                        </div>
                        <span className="tabular text-xs text-muted-foreground">
                          {lesson.estimatedMinutes} min · {lesson.exercises.length}{' '}
                          {lesson.exercises.length === 1
                            ? 'exercício de fixação'
                            : 'exercícios de fixação'}
                        </span>
                      </div>
                      <Link
                        to="/estudar/aprender/$licaoId"
                        params={{ licaoId: lesson.id }}
                        data-testid={`learning-open-lesson-${lesson.id}`}
                        className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
                      >
                        Abrir lição
                        <ArrowRight data-icon="inline-end" className="size-3.5" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default LearnCatalogPage;

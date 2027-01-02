import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import {
  MASTERY_LEVEL_LABELS,
  type LearningAiRouterExecutor,
  type MicroLesson,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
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

export interface LearnRuntimeHostPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly aiRouter?: LearningAiRouterExecutor;
  readonly isOffline?: boolean;
}

/**
 * Superfície mínima de integração do motor de micro-lições com cache offline.
 * O catálogo editorial completo e o player em modo foco serão entregues na próxima etapa.
 */
export function LearnRuntimeHostPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_LEARNING_CLOCK,
  idGenerator = CRYPTO_LEARNING_ID_GEN,
  aiRouter,
  isOffline,
}: LearnRuntimeHostPageProps) {
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const search = useSearch({ strict: false }) as { readonly topicId?: string };
  const topicFilter = search.topicId?.trim() || undefined;

  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: learningModeQueryKeys.list(accountId, topicFilter),
    queryFn: () =>
      fetchLearningLessons({
        storage,
        accountId,
        ...(topicFilter ? { topicId: topicFilter } : {}),
      }),
  });

  const lessons = data?.lessons ?? [];
  const masteryByTopicId = data?.masteryByTopicId ?? {};
  const corruptedCount = data?.corruptedCount ?? 0;
  const selectedLesson: MicroLesson | null =
    lessons.find((item) => item.id === selectedLessonId) ?? null;

  async function handleLoadStarterLesson() {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await loadOrGenerateMicroLesson({
        storage,
        clock,
        idGenerator,
        accountId,
        subjectId: 'subj-adm',
        topicId: topicFilter ?? 'top-limpe',
        subjectName: 'Direito Administrativo',
        topicName: 'Princípios da Administração Pública (LIMPE)',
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
      setSelectedLessonId(result.lesson.id);
      setStatusMessage(
        result.source === 'cache'
          ? 'Micro-lição carregada do cache local sem usar IA.'
          : 'Lição inicial offline salva neste dispositivo.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateReinforcement() {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await generateReinforcementMicroLesson({
        storage,
        clock,
        idGenerator,
        accountId,
        topicId: topicFilter ?? lessons[0]?.topicId ?? 'top-limpe',
        ...(aiRouter ? { aiRouter } : {}),
        ...(isOffline !== undefined ? { isOffline } : {}),
      });
      if (!result.ok) {
        setErrorMessage(result.message);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: learningModeQueryKeys.all(accountId) });
      setSelectedLessonId(result.lesson.id);
      setStatusMessage('Reforço salvo no cache local offline.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="guara-page flex min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-2 border-b border-border pb-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Estudar
        </span>
        <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
          Aprender
        </h1>
        <p className="prose-measure text-base text-muted-foreground">
          Micro-lições de fixação com cache offline neste dispositivo e sem limite de tentativas.
        </p>
      </header>

      {corruptedCount > 0 ? (
        <p
          data-testid="learning-corrupted-notice"
          role="status"
          className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground"
        >
          {corruptedCount === 1
            ? '1 registro inválido ou incompatível no cache local foi descartado com segurança.'
            : `${corruptedCount} registros inválidos ou incompatíveis no cache local foram descartados com segurança.`}
        </p>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-card px-4 py-3 text-sm text-foreground"
        >
          <span className="min-w-0 text-destructive">{errorMessage}</span>
          <Link
            to="/config/ia"
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
          >
            Configurar IA
          </Link>
        </div>
      ) : null}

      {statusMessage ? (
        <p role="status" className="text-sm text-muted-foreground">
          {statusMessage}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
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
          onClick={() => void handleGenerateReinforcement()}
        >
          Gerar reforço com meus erros
        </Button>
      </div>

      {isLoading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Carregando micro-lições…
        </p>
      ) : lessons.length === 0 ? (
        <section
          data-testid="learning-empty-state"
          className="flex flex-col items-start justify-between gap-5 rounded-xl border border-border bg-card p-6 sm:flex-row sm:items-center"
        >
          <div className="flex min-w-0 flex-col gap-2">
            <h2 className="font-display text-lg font-semibold text-foreground">
              Nenhuma micro-lição em cache neste dispositivo
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Carregue a lição inicial offline ou configure um provedor para gerar novos reforços.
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
        <section
          aria-label="Micro-lições disponíveis offline"
          data-testid="learning-cached-list"
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
        >
          {lessons.map((lesson) => {
            const mastery = masteryByTopicId[lesson.topicId];
            const masteryLabel = mastery
              ? MASTERY_LEVEL_LABELS[mastery.masteryLevel]
              : MASTERY_LEVEL_LABELS.beginner;
            return (
              <div
                key={lesson.id}
                className="flex flex-wrap items-center justify-between gap-3 p-4"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words font-medium text-foreground">
                      {lesson.title}
                    </span>
                    <Badge variant="outline">Disponível offline</Badge>
                    <Badge variant="secondary">{masteryLabel}</Badge>
                  </div>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {lesson.estimatedMinutes} min · {lesson.exercises.length} exercício(s) de fixação
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid={`learning-open-lesson-${lesson.id}`}
                  onClick={() => setSelectedLessonId(lesson.id)}
                >
                  Abrir lição
                </Button>
              </div>
            );
          })}
        </section>
      )}

      {selectedLesson ? (
        <section
          aria-label="Prévia da micro-lição selecionada"
          data-testid="learning-lesson-preview"
          className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
            <div className="flex min-w-0 flex-col gap-1">
              <Badge variant="outline">
                Exercício de fixação — não é questão oficial de prova
              </Badge>
              <h2 className="break-words font-display text-xl font-bold text-foreground">
                {selectedLesson.title}
              </h2>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedLessonId(null)}
            >
              Fechar
            </Button>
          </div>

          <div className="flex flex-col gap-3">
            {selectedLesson.cards.map((card) => (
              <article key={card.id} className="flex flex-col gap-1 border-b border-border pb-3 last:border-b-0 last:pb-0">
                <h3 className="break-words font-medium text-foreground">{card.title}</h3>
                <p className="prose-measure break-words text-sm text-muted-foreground">
                  {card.body}
                </p>
              </article>
            ))}
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-3">
            {selectedLesson.exercises.map((exercise) => (
              <div key={exercise.id} className="flex flex-col gap-1">
                <p className="break-words text-sm font-medium text-foreground">
                  {exercise.prompt}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  Dica: {exercise.hint}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default LearnRuntimeHostPage;

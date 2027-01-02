import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { AlertCircle, ArrowRight, ClipboardList, History } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  MOCK_EXAM_DEFAULT_DURATION_MINUTES,
  MOCK_EXAM_DEFAULT_QUESTION_COUNTS,
  MOCK_EXAM_MAX_DURATION_MINUTES,
  MOCK_EXAM_MAX_QUESTIONS,
  MOCK_EXAM_MIN_DURATION_MINUTES,
  MOCK_EXAM_MIN_QUESTIONS,
  filterEligibleMockExamQuestions,
  formatTargetPaceLabel,
  type MockExamFormat,
  type MockExamMode,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  GuaraMascot,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { MockExamConfigSchema } from '@guara/shared-schemas';
import {
  fetchStudyFocusPrefs,
  focusTimerQueryKeys,
} from '../../lib/focus-timer-client';
import {
  CRYPTO_MOCK_EXAM_ID_GEN,
  SYSTEM_MOCK_EXAM_CLOCK,
  fetchMockExamPool,
  mockExamQueryKeys,
  startMockExam,
} from '../../lib/mock-exam-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';

export interface MockExamConfigPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
}

export function MockExamConfigPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_MOCK_EXAM_CLOCK,
  idGenerator = CRYPTO_MOCK_EXAM_ID_GEN,
}: MockExamConfigPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const [formatOverride, setFormat] = useState<MockExamFormat | null>(null);
  const [modeOverride, setMode] = useState<MockExamMode | null>(null);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<readonly string[]>([]);
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [starting, setStarting] = useState(false);
  const [errorState, setErrorState] = useState<{
    readonly message: string;
    readonly availableCount?: number;
  } | null>(null);

  const { data: focusPrefs } = useQuery({
    queryKey: focusTimerQueryKeys.prefs(accountId),
    queryFn: () => fetchStudyFocusPrefs(storage, accountId),
  });
  const format: MockExamFormat = formatOverride ?? focusPrefs?.defaultMockFormat ?? 'cebraspe';
  const mode: MockExamMode = modeOverride ?? focusPrefs?.defaultMockMode ?? 'real_exam';

  const { data: profiles = [], isLoading: loadingProfiles } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);
  const activeExam = profiles.find((item) => item.id === activeExamId) ?? null;

  const { data: pool, isLoading: loadingPool } = useQuery({
    queryKey: mockExamQueryKeys.pool(accountId, activeExamId),
    queryFn: () => fetchMockExamPool(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const eligibleQuestions = useMemo(() => {
    if (!pool) return [];
    return filterEligibleMockExamQuestions({
      questions: pool.questions,
      packages: pool.packages,
      format,
      subjectIds: selectedSubjectIds,
    });
  }, [pool, format, selectedSubjectIds]);

  const targetPaceLabel = useMemo(
    () => formatTargetPaceLabel(durationMinutes, questionCount),
    [durationMinutes, questionCount],
  );

  function toggleSubject(subjectId: string) {
    setErrorState(null);
    setSelectedSubjectIds((current) =>
      current.includes(subjectId)
        ? current.filter((id) => id !== subjectId)
        : [...current, subjectId],
    );
  }

  async function handleStart() {
    if (!activeExamId || !pool) {
      return;
    }
    setErrorState(null);

    const parsed = MockExamConfigSchema.safeParse({
      examProfileId: activeExamId,
      format,
      mode,
      subjectIds: [...selectedSubjectIds],
      questionCount,
      durationMinutes,
    });
    if (!parsed.success) {
      setErrorState({
        message: 'Revise a quantidade de questões e o tempo total do simulado.',
      });
      return;
    }

    setStarting(true);
    try {
      const result = await startMockExam({
        storage,
        clock,
        idGenerator,
        accountId,
        config: parsed.data,
        availableQuestions: pool.questions,
        availablePackages: pool.packages,
      });

      if (!result.ok) {
        setErrorState({
          message: result.message,
          ...(result.availableCount !== undefined
            ? { availableCount: result.availableCount }
            : {}),
        });
        return;
      }

      await queryClient.invalidateQueries({ queryKey: mockExamQueryKeys.all(accountId) });
      void navigate({
        to: '/estudar/simulado/prova',
        search: { id: result.run.id },
      });
    } finally {
      setStarting(false);
    }
  }

  if (loadingProfiles) {
    return (
      <div className="guara-page flex flex-col gap-4" role="status" aria-live="polite">
        <p className="text-sm text-muted-foreground">Carregando configuração do simulado…</p>
      </div>
    );
  }

  if (!activeExam) {
    return (
      <div className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center">
        <GuaraMascot state="empty" size="md" alt="Guará aguardando configuração" />
        <h1 className="font-display text-2xl font-bold text-foreground">
          Configure um concurso primeiro
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Para montar simulados com suas provas reais, escolha ou cadastre um concurso ativo.
        </p>
        <Link
          to="/inicio-guiado/concurso"
          className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
        >
          Escolher concurso
        </Link>
      </div>
    );
  }

  const activeRun = pool?.activeRun ?? null;
  const historyCount = pool?.history.length ?? 0;

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
            Simulado
          </h1>
          <p className="text-sm text-muted-foreground">
            {activeExam.name} · Apenas questões reais de pacotes ativos.
          </p>
        </div>
        <Link
          to="/estudar/simulado/boletim"
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'gap-1.5')}
        >
          <History className="size-4" aria-hidden="true" />
          <span>Boletim{historyCount > 0 ? ` (${historyCount})` : ''}</span>
        </Link>
      </header>

      {activeRun ? (
        <section
          aria-label="Simulado em andamento"
          className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-warning-border bg-warning-soft px-4 py-3"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-semibold text-warning">
              Você tem um simulado em andamento
            </span>
            <span className="text-xs text-muted-foreground tabular">
              {activeRun.questionIds.length} questões ·{' '}
              {activeRun.mode === 'real_exam' ? 'Prova real' : 'Treino'}
            </span>
          </div>
          <Link
            to="/estudar/simulado/prova"
            search={{ id: activeRun.id }}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'gap-1.5')}
          >
            <span>Retomar prova</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </section>
      ) : null}

      <div className="grid min-w-0 gap-8 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <fieldset className="flex flex-col gap-3 border-b border-border pb-6">
            <legend className="mb-2 text-sm font-bold text-foreground">Formato da prova</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={format === 'cebraspe'}
                aria-describedby="mock-format-cebraspe-desc"
                onClick={() => {
                  setFormat('cebraspe');
                  setErrorState(null);
                }}
                className={cn(
                  'guara-pressable flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-4 text-left',
                  format === 'cebraspe'
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-card text-foreground hover:bg-secondary',
                )}
              >
                <span className="text-sm font-bold">Certo/Errado (Cebraspe)</span>
                <span
                  id="mock-format-cebraspe-desc"
                  className={cn(
                    'text-xs',
                    format === 'cebraspe' ? 'text-accent-foreground' : 'text-muted-foreground',
                  )}
                >
                  +1 por acerto, -1 por erro e 0 ao deixar em branco.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={format === 'standard'}
                aria-describedby="mock-format-standard-desc"
                onClick={() => {
                  setFormat('standard');
                  setErrorState(null);
                }}
                className={cn(
                  'guara-pressable flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-4 text-left',
                  format === 'standard'
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-card text-foreground hover:bg-secondary',
                )}
              >
                <span className="text-sm font-bold">Múltipla escolha</span>
                <span
                  id="mock-format-standard-desc"
                  className={cn(
                    'text-xs',
                    format === 'standard' ? 'text-accent-foreground' : 'text-muted-foreground',
                  )}
                >
                  Alternativas A–E ou A–D sem penalidade por erro.
                </span>
              </button>
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3 border-b border-border pb-6">
            <legend className="mb-2 text-sm font-bold text-foreground">Modo de aplicação</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={mode === 'real_exam'}
                aria-describedby="mock-mode-real-desc"
                onClick={() => setMode('real_exam')}
                className={cn(
                  'guara-pressable flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-4 text-left',
                  mode === 'real_exam'
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-card text-foreground hover:bg-secondary',
                )}
              >
                <span className="text-sm font-bold">Prova real</span>
                <span
                  id="mock-mode-real-desc"
                  className={cn(
                    'text-xs',
                    mode === 'real_exam' ? 'text-accent-foreground' : 'text-muted-foreground',
                  )}
                >
                  Sem pausa e gabarito revelado apenas após entregar.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={mode === 'training'}
                aria-describedby="mock-mode-training-desc"
                onClick={() => setMode('training')}
                className={cn(
                  'guara-pressable flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-4 text-left',
                  mode === 'training'
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-card text-foreground hover:bg-secondary',
                )}
              >
                <span className="text-sm font-bold">Treino</span>
                <span
                  id="mock-mode-training-desc"
                  className={cn(
                    'text-xs',
                    mode === 'training' ? 'text-accent-foreground' : 'text-muted-foreground',
                  )}
                >
                  Pausa permitida e feedback imediato após cada resposta.
                </span>
              </button>
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3 border-b border-border pb-6">
            <legend className="mb-2 text-sm font-bold text-foreground">Quantidade de questões</legend>
            <div className="flex flex-wrap items-center gap-2">
              {MOCK_EXAM_DEFAULT_QUESTION_COUNTS.map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-pressed={questionCount === count}
                  onClick={() => {
                    setQuestionCount(count);
                    setErrorState(null);
                  }}
                  className={cn(
                    'guara-pressable min-h-9 cursor-pointer rounded-md border px-3 font-mono text-sm font-semibold tabular',
                    questionCount === count
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-card text-foreground hover:bg-secondary',
                  )}
                >
                  {count}
                </button>
              ))}
              <div className="w-28">
                <Input
                  type="number"
                  aria-label="Quantidade personalizada"
                  min={MOCK_EXAM_MIN_QUESTIONS}
                  max={MOCK_EXAM_MAX_QUESTIONS}
                  value={String(questionCount)}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    setQuestionCount(Number.isFinite(parsed) ? parsed : 0);
                    setErrorState(null);
                  }}
                  className="font-mono tabular"
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground tabular">
              {loadingPool
                ? 'Contando questões reais disponíveis…'
                : `${eligibleQuestions.length} ${eligibleQuestions.length === 1 ? 'questão real disponível' : 'questões reais disponíveis'} neste formato.`}
            </p>
          </fieldset>

          <fieldset className="flex flex-col gap-3 border-b border-border pb-6">
            <legend className="mb-2 text-sm font-bold text-foreground">Tempo total</legend>
            <div className="flex flex-wrap items-center gap-2">
              {MOCK_EXAM_DEFAULT_DURATION_MINUTES.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={durationMinutes === minutes}
                  onClick={() => {
                    setDurationMinutes(minutes);
                    setErrorState(null);
                  }}
                  className={cn(
                    'guara-pressable min-h-9 cursor-pointer rounded-md border px-3 font-mono text-sm font-semibold tabular',
                    durationMinutes === minutes
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-card text-foreground hover:bg-secondary',
                  )}
                >
                  {minutes} min
                </button>
              ))}
              <div className="w-32">
                <Input
                  type="number"
                  aria-label="Tempo total em minutos"
                  min={MOCK_EXAM_MIN_DURATION_MINUTES}
                  max={MOCK_EXAM_MAX_DURATION_MINUTES}
                  value={String(durationMinutes)}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    setDurationMinutes(Number.isFinite(parsed) ? parsed : 0);
                    setErrorState(null);
                  }}
                  className="font-mono tabular"
                />
              </div>
            </div>
          </fieldset>

          {pool && pool.subjects.length > 0 ? (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-bold text-foreground">
                Matérias (opcional)
              </legend>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={selectedSubjectIds.length === 0}
                  onClick={() => {
                    setSelectedSubjectIds([]);
                    setErrorState(null);
                  }}
                  className={cn(
                    'guara-pressable min-h-8 cursor-pointer rounded-full border px-3 text-xs font-semibold',
                    selectedSubjectIds.length === 0
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-card text-foreground hover:bg-secondary',
                  )}
                >
                  Todas
                </button>
                {pool.subjects.map((subject) => {
                  const selected = selectedSubjectIds.includes(subject.id);
                  return (
                    <button
                      key={subject.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleSubject(subject.id)}
                      className={cn(
                        'guara-pressable min-h-8 cursor-pointer rounded-full border px-3 text-xs font-semibold',
                        selected
                          ? 'border-primary bg-accent text-accent-foreground'
                          : 'border-border bg-card text-foreground hover:bg-secondary',
                      )}
                    >
                      {subject.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4 self-start border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          <div className="flex items-center gap-2 text-foreground">
            <ClipboardList className="size-4" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold">Resumo da prova</h2>
          </div>

          <dl className="flex flex-col gap-3 border-b border-border pb-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Formato</dt>
              <dd className="font-semibold text-foreground">
                {format === 'cebraspe' ? 'Cebraspe (C/E)' : 'Múltipla escolha'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Modo</dt>
              <dd>
                <Badge variant={mode === 'real_exam' ? 'warning' : 'secondary'}>
                  {mode === 'real_exam' ? 'Prova real' : 'Treino'}
                </Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Questões</dt>
              <dd className="font-mono font-bold tabular text-foreground">{questionCount}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Duração</dt>
              <dd className="font-mono font-bold tabular text-foreground">{durationMinutes} min</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Ritmo alvo</dt>
              <dd className="font-mono text-xs font-bold tabular text-foreground">
                {targetPaceLabel}
              </dd>
            </div>
          </dl>

          {errorState ? (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="min-w-0 leading-snug">{errorState.message}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {errorState.availableCount !== undefined && errorState.availableCount > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuestionCount(errorState.availableCount!);
                      setErrorState(null);
                    }}
                  >
                    Ajustar para {errorState.availableCount}
                  </Button>
                ) : null}
                <Link
                  to="/edital/provas/importar-pdf"
                  className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                >
                  Importar PDF de prova
                </Link>
              </div>
            </div>
          ) : null}

          <Button
            type="button"
            variant="default"
            size="lg"
            disabled={starting || loadingPool}
            onClick={() => void handleStart()}
            className="w-full"
          >
            {starting ? 'Preparando prova…' : 'Iniciar simulado'}
          </Button>
        </aside>
      </div>
    </div>
  );
}

export default MockExamConfigPage;

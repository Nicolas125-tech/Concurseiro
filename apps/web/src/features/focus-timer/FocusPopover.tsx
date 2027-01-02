import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pause, Play, Settings2, Square, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_STUDY_FOCUS_PREFERENCES,
  MANUAL_FOCUS_MAX_MINUTES,
  MANUAL_FOCUS_MIN_MINUTES,
  POMODORO_PHASE_LABELS,
  advancePomodoroPhase,
  formatFocusClock,
  getElapsedMs,
  getPomodoroPhaseDurationMs,
  getPomodoroRemainingMs,
  getTodayCivilDate,
  pauseTimer,
  resumeTimer,
  startTimer,
  type DefaultFreeFocusMode,
  type FocusCategory,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import { Button, Field, FieldLabel, Input, cn } from '@guara/design-system';
import {
  CRYPTO_FOCUS_ID_GEN,
  SYSTEM_FOCUS_CLOCK,
  fetchFocusSubjects,
  fetchStudyFocusPrefs,
  finishFocusSession,
  focusTimerQueryKeys,
  logManualFocusTime,
  playFocusTimerEndCue,
} from '../../lib/focus-timer-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { useFocusTimerStore } from './focus-timer.store';

const RING_RADIUS = 46;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export interface FocusPopoverProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly placement?: 'sidebar' | 'mobile';
  readonly storage?: StoragePort;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
  readonly accountId?: string;
}

export function FocusPopover({
  open,
  onClose,
  placement = 'sidebar',
  storage = storageAdapter,
  clock = SYSTEM_FOCUS_CLOCK,
  idGenerator = CRYPTO_FOCUS_ID_GEN,
  accountId: accountIdProp,
}: FocusPopoverProps) {
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const pushToast = useUiStore((state) => state.pushToast);
  const accountId = accountIdProp ?? storeAccountId;

  const timer = useFocusTimerStore((state) => state.timer);
  const selectedTab = useFocusTimerStore((state) => state.selectedTab);
  const setSelectedTab = useFocusTimerStore((state) => state.setSelectedTab);
  const announcement = useFocusTimerStore((state) => state.announcement);
  const setAnnouncement = useFocusTimerStore((state) => state.setAnnouncement);
  const setTimer = useFocusTimerStore((state) => state.setTimer);
  const resetToIdle = useFocusTimerStore((state) => state.resetToIdle);

  const { data: prefs = DEFAULT_STUDY_FOCUS_PREFERENCES } = useQuery({
    queryKey: focusTimerQueryKeys.prefs(accountId),
    queryFn: () => fetchStudyFocusPrefs(storage, accountId),
  });

  const { data: subjects = [] } = useQuery({
    queryKey: focusTimerQueryKeys.subjects(accountId),
    queryFn: () => fetchFocusSubjects(storage, accountId),
  });

  const [nowMs, setNowMs] = useState(() => clock.nowMs());
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [freeModeChoice, setFreeModeChoice] = useState<DefaultFreeFocusMode | null>(null);
  const [busy, setBusy] = useState(false);

  const [manualCategory, setManualCategory] = useState<FocusCategory>('study');
  const [manualMinutes, setManualMinutes] = useState('30');
  const [manualDate, setManualDate] = useState(() => getTodayCivilDate(clock));
  const [manualError, setManualError] = useState<string | null>(null);

  const expiredKeyRef = useRef<string | null>(null);
  const effectiveFreeMode: DefaultFreeFocusMode =
    freeModeChoice ??
    (timer.mode === 'free_work' || timer.mode === 'free_study'
      ? timer.mode
      : prefs.defaultFreeMode);
  const effectiveSubjectId =
    timer.status !== 'idle' ? (timer.subjectId ?? '') : selectedSubjectId;

  const subjectById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of subjects) {
      map[s.id] = s.name;
    }
    return map;
  }, [subjects]);

  useEffect(() => {
    if (timer.status !== 'running') {
      return undefined;
    }
    const tick = () => {
      setNowMs(clock.nowMs());
    };
    const initial = globalThis.setTimeout(tick, 0);
    const interval = globalThis.setInterval(tick, 250);
    return () => {
      globalThis.clearTimeout(initial);
      globalThis.clearInterval(interval);
    };
  }, [clock, timer.status]);

  // Avança fase Pomodoro automaticamente ao atingir 00:00
  useEffect(() => {
    if (
      timer.mode !== 'pomodoro' ||
      timer.status !== 'running' ||
      expiredKeyRef.current === timer.idempotencyKey
    ) {
      return;
    }
    const remaining = getPomodoroRemainingMs(timer, prefs, nowMs);
    if (remaining > 0) {
      return;
    }
    expiredKeyRef.current = timer.idempotencyKey;
    const activePhase = timer.phase ?? 'focus';
    const nextKey = `pomo-${idGenerator.generate()}`;
    const result = advancePomodoroPhase(timer, prefs, nowMs, nextKey);

    playFocusTimerEndCue(prefs.soundOnFinish);

    const subjectLabel = timer.subjectId ? subjectById[timer.subjectId] : undefined;
    void (async () => {
      if (result.shouldLogFocus) {
        await finishFocusSession({
          storage,
          clock,
          idGenerator,
          accountId,
          timer,
          autoLogNetHours: prefs.autoLogNetHours,
          elapsedOverrideMs: getPomodoroPhaseDurationMs(activePhase, prefs),
          ...(subjectLabel ? { subjectLabel } : {}),
        });
        await queryClient.invalidateQueries({ queryKey: focusTimerQueryKeys.all(accountId) });
      }
      await setTimer(result.nextState, { accountId, storage, clock, idGenerator });
      const message =
        activePhase === 'focus'
          ? result.nextState.phase === 'long_break'
            ? 'Ciclo de foco concluído. Pausa longa iniciada.'
            : 'Ciclo de foco concluído. Pausa curta iniciada.'
          : 'Pausa concluída. Pronto para iniciar o próximo foco.';
      setAnnouncement(message);
      pushToast({ text: message, tone: 'success' });
    })();
  }, [
    accountId,
    clock,
    idGenerator,
    nowMs,
    prefs,
    pushToast,
    queryClient,
    setAnnouncement,
    setTimer,
    storage,
    subjectById,
    timer,
  ]);

  if (!open) {
    return null;
  }

  const elapsedMs = getElapsedMs(timer, nowMs);
  const currentPhase = timer.phase ?? 'focus';
  const isPomodoroTab = selectedTab === 'pomodoro';
  const isTimerActiveForPomodoro = timer.status !== 'idle' && timer.mode === 'pomodoro';
  const isTimerActiveForFree =
    timer.status !== 'idle' && (timer.mode === 'free_study' || timer.mode === 'free_work');

  const phaseDurationMs = getPomodoroPhaseDurationMs(currentPhase, prefs);
  const displayClockMs = isPomodoroTab
    ? isTimerActiveForPomodoro
      ? getPomodoroRemainingMs(timer, prefs, nowMs)
      : getPomodoroPhaseDurationMs('focus', prefs)
    : isTimerActiveForFree
      ? elapsedMs
      : 0;

  const progressFraction = isPomodoroTab
    ? isTimerActiveForPomodoro && phaseDurationMs > 0
      ? Math.min(1, Math.max(0, 1 - displayClockMs / phaseDurationMs))
      : 0
    : isTimerActiveForFree
      ? Math.min(1, (elapsedMs % 3_600_000) / 3_600_000)
      : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressFraction);

  async function handleStart(mode: 'pomodoro' | DefaultFreeFocusMode) {
    setBusy(true);
    try {
      const currentNow = clock.nowMs();
      setNowMs(currentNow);
      const next = startTimer({
        mode,
        ...(mode === 'pomodoro' ? { phase: 'focus' as const } : {}),
        ...(selectedSubjectId ? { subjectId: selectedSubjectId } : {}),
        nowMs: currentNow,
        idempotencyKey: `focus-${idGenerator.generate()}`,
      });
      await setTimer(next, { accountId, storage, clock, idGenerator });
      setAnnouncement(
        mode === 'pomodoro'
          ? 'Ciclo de foco Pomodoro iniciado.'
          : mode === 'free_work'
            ? 'Cronômetro de trabalho iniciado.'
            : 'Cronômetro de estudo iniciado.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handlePause() {
    setBusy(true);
    try {
      const currentNow = clock.nowMs();
      setNowMs(currentNow);
      await setTimer(pauseTimer(timer, currentNow), {
        accountId,
        storage,
        clock,
        idGenerator,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleResume() {
    setBusy(true);
    try {
      const currentNow = clock.nowMs();
      setNowMs(currentNow);
      await setTimer(resumeTimer(timer, currentNow), {
        accountId,
        storage,
        clock,
        idGenerator,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleFinish() {
    setBusy(true);
    try {
      const currentNow = clock.nowMs();
      setNowMs(currentNow);
      const subjectLabel = timer.subjectId ? subjectById[timer.subjectId] : undefined;
      const result = await finishFocusSession({
        storage,
        clock,
        idGenerator,
        accountId,
        timer,
        autoLogNetHours: prefs.autoLogNetHours,
        ...(subjectLabel ? { subjectLabel } : {}),
      });
      await resetToIdle(timer.mode, { accountId, storage, clock, idGenerator });
      if (result.persisted) {
        await queryClient.invalidateQueries({ queryKey: focusTimerQueryKeys.all(accountId) });
        pushToast({ text: result.message, tone: 'success' });
      } else {
        pushToast({ text: result.message, tone: 'default' });
      }
      setAnnouncement(result.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setManualError(null);

    const parsedMinutes =
      manualMinutes.trim().length === 0 ? Number.NaN : Number(manualMinutes.trim());
    if (!Number.isInteger(parsedMinutes)) {
      setManualError(
        `Informe um número inteiro entre ${MANUAL_FOCUS_MIN_MINUTES} e ${MANUAL_FOCUS_MAX_MINUTES} minutos.`,
      );
      return;
    }

    setBusy(true);
    try {
      const subjectLabel = selectedSubjectId ? subjectById[selectedSubjectId] : undefined;
      const res = await logManualFocusTime({
        storage,
        clock,
        idGenerator,
        accountId,
        input: {
          ...(selectedSubjectId ? { subjectId: selectedSubjectId } : {}),
          ...(subjectLabel ? { subjectLabel } : {}),
          minutes: parsedMinutes,
          category: manualCategory,
          civilDate: manualDate,
        },
      });
      if (!res.ok) {
        setManualError(res.error);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: focusTimerQueryKeys.all(accountId) });
      const msg = `Tempo registrado (${parsedMinutes} min).`;
      pushToast({ text: msg, tone: 'success' });
      setAnnouncement(msg);
      setManualMinutes('30');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Foco e cronômetro"
      data-testid="focus-popover"
      className={cn(
        'guara-popover z-50 rounded-lg border border-border bg-popover p-4 text-popover-foreground',
        placement === 'sidebar'
          ? 'absolute bottom-full left-0 mb-2 w-80 max-w-[90vw]'
          : 'fixed inset-x-3 top-14 mx-auto w-auto max-w-sm',
      )}
    >
      <div className="flex items-center justify-between gap-2 pb-3">
        <div className="flex min-w-0 flex-col">
          <h2 className="font-display text-sm font-bold text-foreground">Foco e tempo</h2>
          <p className="text-xs text-muted-foreground">
            Sessões a partir de 1 min entram nas horas líquidas.
          </p>
        </div>
        <button
          type="button"
          aria-label="Fechar foco"
          onClick={onClose}
          className="guara-pressable inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Modos de foco"
        className="mb-3 grid grid-cols-3 gap-1 rounded-md border border-border bg-background p-1"
      >
        {(
          [
            { id: 'pomodoro', label: 'Pomodoro' },
            { id: 'free', label: 'Livre' },
            { id: 'manual', label: 'Manual' },
          ] as const
        ).map((tab) => {
          const active = selectedTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSelectedTab(tab.id);
                setManualError(null);
              }}
              className={cn(
                'min-h-8 cursor-pointer rounded-sm px-2 text-xs font-semibold',
                active
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {selectedTab === 'manual' ? (
        <form
          onSubmit={(event) => void handleManualSubmit(event)}
          noValidate
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-foreground">Tipo</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'study', label: 'Estudo' },
                  { id: 'work', label: 'Trabalho' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={manualCategory === cat.id}
                  onClick={() => {
                    setManualCategory(cat.id);
                    setManualError(null);
                  }}
                  className={cn(
                    'min-h-9 cursor-pointer rounded-md border px-2 text-xs font-semibold',
                    manualCategory === cat.id
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-card text-foreground hover:bg-secondary',
                  )}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          <Field>
            <FieldLabel htmlFor="focus-manual-subject">Matéria (opcional)</FieldLabel>
            <select
              id="focus-manual-subject"
              value={selectedSubjectId}
              disabled={busy}
              onChange={(event) => setSelectedSubjectId(event.target.value)}
              className="guara-native-select min-h-9 w-full px-2.5 text-xs font-medium"
            >
              <option value="">Geral</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-2">
            <Field invalid={Boolean(manualError)}>
              <FieldLabel htmlFor="focus-manual-minutes">Minutos</FieldLabel>
              <Input
                id="focus-manual-minutes"
                type="number"
                inputMode="numeric"
                value={manualMinutes}
                disabled={busy}
                aria-invalid={manualError ? true : undefined}
                aria-describedby={manualError ? 'focus-manual-error' : undefined}
                onChange={(event) => {
                  setManualMinutes(event.target.value);
                  if (manualError) setManualError(null);
                }}
              />
            </Field>
            <Field invalid={Boolean(manualError)}>
              <FieldLabel htmlFor="focus-manual-date">Data</FieldLabel>
              <Input
                id="focus-manual-date"
                type="date"
                value={manualDate}
                disabled={busy}
                onChange={(event) => {
                  setManualDate(event.target.value);
                  if (manualError) setManualError(null);
                }}
              />
            </Field>
          </div>

          {manualError ? (
            <p
              id="focus-manual-error"
              role="alert"
              className="text-xs font-medium text-destructive"
            >
              {manualError}
            </p>
          ) : null}

          <Button type="submit" variant="default" size="sm" disabled={busy}>
            Registrar tempo
          </Button>
        </form>
      ) : (
        <div className="flex flex-col items-center gap-3">
          {!isPomodoroTab && timer.status === 'idle' ? (
            <div className="grid w-full grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'free_study', label: 'Estudo' },
                  { id: 'free_work', label: 'Trabalho' },
                ] as const
              ).map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  aria-pressed={effectiveFreeMode === choice.id}
                  onClick={() => setFreeModeChoice(choice.id)}
                  className={cn(
                    'min-h-8 cursor-pointer rounded-md border px-2 text-xs font-semibold',
                    effectiveFreeMode === choice.id
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-card text-foreground hover:bg-secondary',
                  )}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="relative flex size-28 items-center justify-center">
            <svg
              viewBox="0 0 112 112"
              className="size-full -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="56"
                cy="56"
                r={RING_RADIUS}
                fill="none"
                stroke="var(--border)"
                strokeWidth="6"
              />
              <circle
                cx="56"
                cy="56"
                r={RING_RADIUS}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                className="guara-focus-ring-progress"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                data-testid="focus-popover-clock"
                aria-live="off"
                className="font-mono text-xl font-bold tabular text-foreground"
              >
                {formatFocusClock(displayClockMs)}
              </span>
              <span className="text-xs text-muted-foreground">
                {isPomodoroTab
                  ? isTimerActiveForPomodoro
                    ? POMODORO_PHASE_LABELS[currentPhase]
                    : 'Foco'
                  : effectiveFreeMode === 'free_work'
                    ? 'Trabalho'
                    : 'Estudo'}
              </span>
            </div>
          </div>

          {isPomodoroTab ? (
            <p className="text-xs text-muted-foreground tabular">
              Ciclo {(timer.completedCycles % prefs.pomodoroCycles) + 1} de {prefs.pomodoroCycles}
            </p>
          ) : null}

          <div className="w-full">
            <label
              htmlFor="focus-subject-select"
              className="mb-1 block text-xs font-semibold text-muted-foreground"
            >
              Matéria (opcional)
            </label>
            <select
              id="focus-subject-select"
              value={effectiveSubjectId}
              disabled={busy || timer.status !== 'idle'}
              onChange={(event) => setSelectedSubjectId(event.target.value)}
              className="guara-native-select min-h-9 w-full px-2.5 text-xs font-medium"
            >
              <option value="">Geral</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex w-full flex-wrap items-center justify-center gap-2 pt-1">
            {timer.status === 'idle' ? (
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={busy}
                className="flex-1 gap-1.5"
                onClick={() =>
                  void handleStart(isPomodoroTab ? 'pomodoro' : effectiveFreeMode)
                }
              >
                <Play className="size-3.5" aria-hidden="true" />
                Iniciar
              </Button>
            ) : (
              <>
                {timer.status === 'running' ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={busy}
                    className="flex-1 gap-1.5"
                    onClick={() => void handlePause()}
                  >
                    <Pause className="size-3.5" aria-hidden="true" />
                    Pausar
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={busy}
                    className="flex-1 gap-1.5"
                    onClick={() => void handleResume()}
                  >
                    <Play className="size-3.5" aria-hidden="true" />
                    Retomar
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  className="gap-1.5"
                  onClick={() => void handleFinish()}
                >
                  <Square className="size-3.5" aria-hidden="true" />
                  Encerrar
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5">
        <Link
          to="/config/estudo"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <Settings2 className="size-3.5" aria-hidden="true" />
          Configurar foco e estudo
        </Link>
      </div>

      <span
        data-testid="focus-timer-announcement"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </span>
    </div>
  );
}

export default FocusPopover;

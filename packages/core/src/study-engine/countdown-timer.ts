export const EXPRESS_REVIEW_DURATION_MS = 5 * 60 * 1000;
export const EXPRESS_REVIEW_ONE_MINUTE_MS = 60 * 1000;

export type CountdownTimerStatus = 'running' | 'paused' | 'finished';

export interface CountdownTimerState {
  readonly durationMs: number;
  readonly remainingMs: number;
  readonly targetEndAtMs: number | null;
  readonly status: CountdownTimerStatus;
}

export type CountdownMilestoneMessage = '1 minuto restante' | 'Tempo encerrado';

function normalizeNonNegativeMs(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
}

export function createCountdown(durationMs: number, nowMs: number): CountdownTimerState {
  const safeDuration = normalizeNonNegativeMs(durationMs);
  if (safeDuration === 0) {
    return {
      durationMs: 0,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    };
  }

  return {
    durationMs: safeDuration,
    remainingMs: safeDuration,
    targetEndAtMs: nowMs + safeDuration,
    status: 'running',
  };
}

export function getRemainingMs(state: CountdownTimerState, nowMs: number): number {
  if (state.status !== 'running' || state.targetEndAtMs === null) {
    return normalizeNonNegativeMs(state.remainingMs);
  }
  if (!Number.isFinite(nowMs)) {
    return normalizeNonNegativeMs(state.remainingMs);
  }
  return Math.max(0, state.targetEndAtMs - nowMs);
}

export function syncCountdown(state: CountdownTimerState, nowMs: number): CountdownTimerState {
  if (state.status !== 'running') {
    return state;
  }
  const remaining = getRemainingMs(state, nowMs);
  if (remaining <= 0) {
    return {
      durationMs: state.durationMs,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    };
  }
  return {
    ...state,
    remainingMs: remaining,
  };
}

export function pauseCountdown(state: CountdownTimerState, nowMs: number): CountdownTimerState {
  if (state.status !== 'running') {
    return state;
  }
  const remaining = getRemainingMs(state, nowMs);
  if (remaining <= 0) {
    return {
      durationMs: state.durationMs,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    };
  }
  return {
    durationMs: state.durationMs,
    remainingMs: remaining,
    targetEndAtMs: null,
    status: 'paused',
  };
}

export function resumeCountdown(state: CountdownTimerState, nowMs: number): CountdownTimerState {
  if (state.status !== 'paused') {
    return state;
  }
  const remaining = normalizeNonNegativeMs(state.remainingMs);
  if (remaining <= 0) {
    return {
      durationMs: state.durationMs,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    };
  }
  return {
    durationMs: state.durationMs,
    remainingMs: remaining,
    targetEndAtMs: nowMs + remaining,
    status: 'running',
  };
}

export function getElapsedCountdownMs(state: CountdownTimerState, nowMs: number): number {
  const safeDuration = normalizeNonNegativeMs(state.durationMs);
  const remaining = getRemainingMs(state, nowMs);
  return Math.max(0, safeDuration - remaining);
}

export function getCountdownMilestoneAnnouncement(
  prevRemainingMs: number,
  nextRemainingMs: number,
): CountdownMilestoneMessage | null {
  const prev = normalizeNonNegativeMs(prevRemainingMs);
  const next = normalizeNonNegativeMs(nextRemainingMs);
  if (prev > 0 && next === 0) {
    return 'Tempo encerrado';
  }
  if (prev > EXPRESS_REVIEW_ONE_MINUTE_MS && next <= EXPRESS_REVIEW_ONE_MINUTE_MS && next > 0) {
    return '1 minuto restante';
  }
  return null;
}

export function formatCountdownClock(remainingMs: number): string {
  const totalSeconds = Math.ceil(normalizeNonNegativeMs(remainingMs) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

import { describe, expect, it } from 'vitest';
import {
  EXPRESS_REVIEW_DURATION_MS,
  createCountdown,
  formatCountdownClock,
  getCountdownMilestoneAnnouncement,
  getElapsedCountdownMs,
  getRemainingMs,
  pauseCountdown,
  resumeCountdown,
  syncCountdown,
} from './countdown-timer';

class FixedClockAdapter {
  private currentMs: number;
  constructor(initialMs: number) {
    this.currentMs = initialMs;
  }
  nowMs(): number {
    return this.currentMs;
  }
  advance(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}

describe('countdown-timer', () => {
  it('executa start → +120s → pause → +60s → resume → +180s → finished sem drift e sem ficar negativo', () => {
    const clock = new FixedClockAdapter(Date.parse('2027-01-01T12:00:00.000Z'));

    let state = createCountdown(EXPRESS_REVIEW_DURATION_MS, clock.nowMs());
    expect(state.status).toBe('running');
    expect(state.durationMs).toBe(300_000);
    expect(state.remainingMs).toBe(300_000);
    expect(state.targetEndAtMs).toBe(clock.nowMs() + 300_000);

    // Avança 120s
    clock.advance(120_000);
    expect(getRemainingMs(state, clock.nowMs())).toBe(180_000);
    expect(getElapsedCountdownMs(state, clock.nowMs())).toBe(120_000);

    // Pausa e avança 60s (tempo pausado não desconta)
    state = pauseCountdown(state, clock.nowMs());
    expect(state.status).toBe('paused');
    expect(state.targetEndAtMs).toBeNull();
    expect(state.remainingMs).toBe(180_000);

    clock.advance(60_000);
    expect(getRemainingMs(state, clock.nowMs())).toBe(180_000);
    expect(getElapsedCountdownMs(state, clock.nowMs())).toBe(120_000);

    // Retoma e avança 180s
    state = resumeCountdown(state, clock.nowMs());
    expect(state.status).toBe('running');
    expect(state.targetEndAtMs).toBe(clock.nowMs() + 180_000);

    clock.advance(180_000);
    expect(getRemainingMs(state, clock.nowMs())).toBe(0);
    state = syncCountdown(state, clock.nowMs());
    expect(state.status).toBe('finished');
    expect(state.remainingMs).toBe(0);
    expect(state.targetEndAtMs).toBeNull();

    // Avançar além do término nunca produz negativo
    clock.advance(45_000);
    expect(getRemainingMs(state, clock.nowMs())).toBe(0);
    expect(getElapsedCountdownMs(state, clock.nowMs())).toBe(300_000);
  });

  it('encerra imediatamente quando criado com duração zero ou negativa', () => {
    const nowMs = Date.parse('2027-01-01T12:00:00.000Z');
    const zeroState = createCountdown(0, nowMs);
    expect(zeroState).toEqual({
      durationMs: 0,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    });

    const negativeState = createCountdown(-5000, nowMs);
    expect(negativeState).toEqual({
      durationMs: 0,
      remainingMs: 0,
      targetEndAtMs: null,
      status: 'finished',
    });
  });

  it('anuncia apenas os marcos "1 minuto restante" e "Tempo encerrado"', () => {
    expect(getCountdownMilestoneAnnouncement(125_000, 124_000)).toBeNull();
    expect(getCountdownMilestoneAnnouncement(61_000, 60_500)).toBeNull();
    expect(getCountdownMilestoneAnnouncement(60_500, 60_000)).toBe('1 minuto restante');
    expect(getCountdownMilestoneAnnouncement(60_000, 59_000)).toBeNull();
    expect(getCountdownMilestoneAnnouncement(1_000, 0)).toBe('Tempo encerrado');
    expect(getCountdownMilestoneAnnouncement(0, 0)).toBeNull();
  });

  it('formata o cronômetro regressivo sem pular o segundo inicial ou exibir negativo', () => {
    expect(formatCountdownClock(300_000)).toBe('05:00');
    expect(formatCountdownClock(299_500)).toBe('05:00');
    expect(formatCountdownClock(299_000)).toBe('04:59');
    expect(formatCountdownClock(60_000)).toBe('01:00');
    expect(formatCountdownClock(500)).toBe('00:01');
    expect(formatCountdownClock(0)).toBe('00:00');
    expect(formatCountdownClock(-1200)).toBe('00:00');
  });
});

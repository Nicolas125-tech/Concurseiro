import { describe, expect, it } from 'vitest';
import type { ClockPort } from '../ports';
import { AiCircuitBreaker } from './circuit-breaker';

function createFakeClock(initialMs = 1_000_000): ClockPort & { advance(ms: number): void } {
  let now = initialMs;
  return {
    nowMs: () => now,
    nowIso: () => new Date(now).toISOString(),
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('AiCircuitBreaker', () => {
  it('abre apos N falhas consecutivas e bloqueia tentativas ate o cooldown', () => {
    const clock = createFakeClock();
    const breaker = new AiCircuitBreaker({ clock, failureThreshold: 3, cooldownMs: 30_000 });

    expect(breaker.getState('p1')).toBe('closed');
    expect(breaker.canAttempt('p1')).toBe(true);

    breaker.recordFailure('p1');
    breaker.recordFailure('p1');
    expect(breaker.getState('p1')).toBe('closed');
    expect(breaker.canAttempt('p1')).toBe(true);

    breaker.recordFailure('p1');
    expect(breaker.getState('p1')).toBe('open');
    expect(breaker.canAttempt('p1')).toBe(false);

    clock.advance(29_999);
    expect(breaker.canAttempt('p1')).toBe(false);

    clock.advance(1);
    expect(breaker.getState('p1')).toBe('half-open');
    expect(breaker.canAttempt('p1')).toBe(true);
  });

  it('fecha novamente em sucesso e reabre imediatamente se falhar em half-open', () => {
    const clock = createFakeClock();
    const breaker = new AiCircuitBreaker({ clock, failureThreshold: 2, cooldownMs: 10_000 });

    breaker.recordFailure('p1');
    breaker.recordFailure('p1');
    expect(breaker.getState('p1')).toBe('open');

    clock.advance(10_000);
    expect(breaker.getState('p1')).toBe('half-open');

    breaker.recordFailure('p1');
    expect(breaker.getState('p1')).toBe('open');
    expect(breaker.canAttempt('p1')).toBe(false);

    clock.advance(10_000);
    expect(breaker.getState('p1')).toBe('half-open');
    breaker.recordSuccess('p1');
    expect(breaker.getState('p1')).toBe('closed');
    expect(breaker.canAttempt('p1')).toBe(true);
  });

  it('isola estado entre provedores diferentes', () => {
    const clock = createFakeClock();
    const breaker = new AiCircuitBreaker({ clock, failureThreshold: 1, cooldownMs: 5_000 });
    breaker.recordFailure('p1');
    expect(breaker.canAttempt('p1')).toBe(false);
    expect(breaker.canAttempt('p2')).toBe(true);
  });
});

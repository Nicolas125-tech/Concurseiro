import { describe, expect, it, vi } from 'vitest';
import {
  NoopAudioFeedbackAdapter,
  WebAudioFeedbackAdapter,
  type AudioContextLike,
} from '../index';

function createFakeAudioContext(state: AudioContextState = 'running') {
  const start = vi.fn();
  const stop = vi.fn();
  const oscillator = {
    type: 'sine' as OscillatorType,
    frequency: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn(),
    start,
    stop,
  };
  const gainNode = {
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn(),
  };
  const resume = vi.fn(() => Promise.resolve());
  const ctx: AudioContextLike = {
    currentTime: 0,
    state,
    destination: {} as AudioDestinationNode,
    createOscillator: vi.fn(() => oscillator),
    createGain: vi.fn(() => gainNode),
    resume,
  };
  return { ctx, oscillator, gainNode, start, stop, resume };
}

describe('AudioFeedbackPort adapters', () => {
  it('NoopAudioFeedbackAdapter mantém estado sem disparar erros', () => {
    const adapter = new NoopAudioFeedbackAdapter();
    expect(adapter.isEnabled()).toBe(false);
    adapter.setEnabled(true);
    expect(adapter.isEnabled()).toBe(true);
    adapter.setVolume(140);
    expect(adapter.getVolume()).toBe(100);
    adapter.setVolume(-20);
    expect(adapter.getVolume()).toBe(0);
    expect(() => adapter.play('tap')).not.toThrow();
  });

  it('cria AudioContext apenas de forma preguiçosa ao reproduzir um cue', () => {
    const fake = createFakeAudioContext();
    const factory = vi.fn(() => fake.ctx);
    const adapter = new WebAudioFeedbackAdapter({
      initialEnabled: true,
      initialVolume: 60,
      audioContextFactory: factory,
    });

    expect(factory).not.toHaveBeenCalled();
    expect(adapter.tryPlay('complete')).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(fake.start).toHaveBeenCalledTimes(1);
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it('não cria contexto nem reproduz quando desativado ou volume zero', () => {
    const fake = createFakeAudioContext();
    const factory = vi.fn(() => fake.ctx);
    const adapter = new WebAudioFeedbackAdapter({
      initialEnabled: false,
      initialVolume: 80,
      audioContextFactory: factory,
    });

    expect(adapter.tryPlay('tap')).toBe(false);
    expect(factory).not.toHaveBeenCalled();

    adapter.setEnabled(true);
    adapter.setVolume(0);
    expect(adapter.tryPlay('tap')).toBe(false);
    expect(factory).not.toHaveBeenCalled();
  });

  it('degrada com segurança quando AudioContext está bloqueado ou lança exceção', () => {
    const factory = vi.fn(() => {
      throw new Error('AudioContext bloqueado pelo navegador');
    });
    const adapter = new WebAudioFeedbackAdapter({
      initialEnabled: true,
      initialVolume: 70,
      audioContextFactory: factory,
    });

    expect(() => adapter.play('tap')).not.toThrow();
    expect(adapter.tryPlay('tap')).toBe(false);
  });

  it('tenta retomar contexto suspenso sem lançar exceção', () => {
    const fake = createFakeAudioContext('suspended');
    const adapter = new WebAudioFeedbackAdapter({
      initialEnabled: true,
      initialVolume: 70,
      audioContextFactory: () => fake.ctx,
    });

    expect(adapter.tryPlay('correct')).toBe(true);
    expect(fake.resume).toHaveBeenCalledTimes(1);
  });
});

import type { AudioCue, AudioFeedbackPort } from '@guara/core/ports';

export interface AudioParamLike {
  setValueAtTime(value: number, startTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

export interface OscillatorNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  connect(destination: unknown): unknown;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface GainNodeLike {
  readonly gain: AudioParamLike;
  connect(destination: unknown): unknown;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: AudioContextState;
  readonly destination: AudioDestinationNode;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
  resume(): Promise<void>;
}

export interface WebAudioFeedbackOptions {
  readonly initialEnabled?: boolean;
  readonly initialVolume?: number;
  readonly audioContextFactory?: () => AudioContextLike | null;
}

interface CueProfile {
  readonly startFreq: number;
  readonly endFreq: number;
  readonly durationSec: number;
  readonly type: OscillatorType;
  readonly gainScale: number;
}

const CUE_PROFILES: Readonly<Record<AudioCue, CueProfile>> = {
  tap: { startFreq: 420, endFreq: 320, durationSec: 0.055, type: 'sine', gainScale: 0.7 },
  tick: { startFreq: 680, endFreq: 520, durationSec: 0.04, type: 'sine', gainScale: 0.5 },
  correct: { startFreq: 523.25, endFreq: 659.25, durationSec: 0.14, type: 'triangle', gainScale: 0.9 },
  wrong: { startFreq: 240, endFreq: 185, durationSec: 0.16, type: 'sine', gainScale: 0.85 },
  complete: { startFreq: 523.25, endFreq: 783.99, durationSec: 0.22, type: 'triangle', gainScale: 1 },
  timer_end: { startFreq: 587.33, endFreq: 880, durationSec: 0.28, type: 'sine', gainScale: 1 },
};

const MAX_PEAK_GAIN = 0.12;

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return 0;
  }
  return Math.round(Math.max(0, Math.min(100, volume)));
}

function defaultAudioContextFactory(): AudioContextLike | null {
  const scope = globalThis as typeof globalThis & {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (typeof Ctor !== 'function') {
    return null;
  }
  return new Ctor() as unknown as AudioContextLike;
}

export class WebAudioFeedbackAdapter implements AudioFeedbackPort {
  private enabled: boolean;
  private volume: number;
  private readonly audioContextFactory: () => AudioContextLike | null;
  private ctx: AudioContextLike | null = null;

  constructor(options: WebAudioFeedbackOptions = {}) {
    this.enabled = options.initialEnabled ?? true;
    this.volume = clampVolume(options.initialVolume ?? 70);
    this.audioContextFactory = options.audioContextFactory ?? defaultAudioContextFactory;
  }

  private getOrCreateContext(): AudioContextLike | null {
    if (this.ctx) {
      return this.ctx;
    }
    const created = this.audioContextFactory();
    if (!created) {
      return null;
    }
    this.ctx = created;
    return created;
  }

  tryPlay(cue: AudioCue): boolean {
    if (!this.enabled || this.volume <= 0) {
      return false;
    }
    try {
      const ctx = this.getOrCreateContext();
      if (!ctx) {
        return false;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {
          // Navegador manteve o contexto suspenso.
        });
      }
      const profile = CUE_PROFILES[cue];
      const now = ctx.currentTime;
      const peakGain = Math.max(0.001, (this.volume / 100) * MAX_PEAK_GAIN * profile.gainScale);

      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();
      oscillator.type = profile.type;
      oscillator.frequency.setValueAtTime(profile.startFreq, now);
      oscillator.frequency.exponentialRampToValueAtTime(profile.endFreq, now + profile.durationSec);

      gainNode.gain.setValueAtTime(peakGain, now);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + profile.durationSec);

      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);
      oscillator.start(now);
      oscillator.stop(now + profile.durationSec);
      return true;
    } catch {
      return false;
    }
  }

  play(cue: AudioCue): void {
    this.tryPlay(cue);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(volume: number): void {
    this.volume = clampVolume(volume);
  }
}

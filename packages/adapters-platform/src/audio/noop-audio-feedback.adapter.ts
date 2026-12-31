import type { AudioCue, AudioFeedbackPort } from '@guara/core/ports';

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return 0;
  }
  return Math.round(Math.max(0, Math.min(100, volume)));
}

export class NoopAudioFeedbackAdapter implements AudioFeedbackPort {
  private enabled: boolean;
  private volume: number;

  constructor(options: { readonly initialEnabled?: boolean; readonly initialVolume?: number } = {}) {
    this.enabled = options.initialEnabled ?? false;
    this.volume = clampVolume(options.initialVolume ?? 70);
  }

  play(cue: AudioCue): void {
    // Fallback silencioso intencional.
    void cue;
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

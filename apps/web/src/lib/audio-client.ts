import { WebAudioFeedbackAdapter } from '@guara/adapters-platform';
import type { AudioCue } from '@guara/core/ports';

export const audioFeedbackAdapter = new WebAudioFeedbackAdapter({
  initialEnabled: true,
  initialVolume: 70,
});

export function syncAudioPreferences(enabled: boolean, volume: number): void {
  audioFeedbackAdapter.setEnabled(enabled);
  audioFeedbackAdapter.setVolume(volume);
}

export function playFeedbackCue(cue: AudioCue): boolean {
  return audioFeedbackAdapter.tryPlay(cue);
}

export function playTestFeedbackCue(): boolean {
  return audioFeedbackAdapter.tryPlay('complete');
}

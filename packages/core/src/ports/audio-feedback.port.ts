export type AudioCue = 'tap' | 'correct' | 'wrong' | 'complete' | 'timer_end' | 'tick';

export interface AudioFeedbackPort {
  play(cue: AudioCue): void;
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  getVolume(): number;
  setVolume(volume: number): void;
}

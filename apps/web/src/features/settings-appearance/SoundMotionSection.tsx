import { Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { SOUND_VOLUME_MAX, SOUND_VOLUME_MIN } from '@guara/core';
import { Button, Field, FieldDescription, FieldGroup, FieldLabel, cn } from '@guara/design-system';
import { playTestFeedbackCue } from '../../lib/audio-client';

export interface SoundMotionSectionProps {
  readonly soundEnabled: boolean;
  readonly soundVolume: number;
  readonly reducedMotion: boolean;
  readonly systemPrefersReducedMotion: boolean;
  readonly onSoundEnabledChange: (enabled: boolean) => void;
  readonly onSoundVolumeChange: (volume: number) => void;
  readonly onReducedMotionChange: (enabled: boolean) => void;
}

export function SoundMotionSection({
  soundEnabled,
  soundVolume,
  reducedMotion,
  systemPrefersReducedMotion,
  onSoundEnabledChange,
  onSoundVolumeChange,
  onReducedMotionChange,
}: SoundMotionSectionProps) {
  const [soundStatus, setSoundStatus] = useState<string | null>(null);

  function handleTestSound() {
    if (!soundEnabled) {
      setSoundStatus('Ative os sons de feedback para testar o áudio.');
      return;
    }
    const played = playTestFeedbackCue();
    if (!played) {
      setSoundStatus('Áudio indisponível neste navegador.');
      return;
    }
    setSoundStatus('Som de confirmação reproduzido.');
  }

  return (
    <section aria-labelledby="titulo-sons-movimento" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h3
          id="titulo-sons-movimento"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          Sons e movimento
        </h3>
        <p className="prose-measure text-sm text-muted-foreground">
          Configure retornos sonoros sintéticos locais e reduza animações espaciais.
        </p>
      </div>

      <FieldGroup>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold text-foreground">Sons de feedback</span>
            <p className="text-xs text-muted-foreground">
              Sinais curtos gerados localmente ao concluir ações ou cronômetros.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Sons de feedback"
            aria-checked={soundEnabled}
            onClick={() => {
              setSoundStatus(null);
              onSoundEnabledChange(!soundEnabled);
            }}
            className={cn(
              'guara-pressable inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold cursor-pointer',
              soundEnabled
                ? 'border-primary bg-accent text-accent-foreground'
                : 'border-border bg-secondary text-muted-foreground',
            )}
          >
            {soundEnabled ? (
              <Volume2 className="size-4" aria-hidden="true" />
            ) : (
              <VolumeX className="size-4" aria-hidden="true" />
            )}
            <span>{soundEnabled ? 'Ativado' : 'Desativado'}</span>
          </button>
        </div>

        <Field disabled={!soundEnabled}>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="guara-sound-volume">Volume</FieldLabel>
            <span
              data-testid="sound-volume-value"
              className="font-mono text-sm font-semibold text-foreground tabular"
            >
              {soundVolume}%
            </span>
          </div>
          <input
            id="guara-sound-volume"
            type="range"
            min={SOUND_VOLUME_MIN}
            max={SOUND_VOLUME_MAX}
            step={5}
            value={soundVolume}
            disabled={!soundEnabled}
            aria-valuemin={SOUND_VOLUME_MIN}
            aria-valuemax={SOUND_VOLUME_MAX}
            aria-valuenow={soundVolume}
            aria-valuetext={`${soundVolume}%`}
            onChange={(event) => onSoundVolumeChange(Number(event.target.value))}
            className="guara-range-input w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          />
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              variant="secondary"
              size="sm"
              disabled={!soundEnabled}
              onClick={handleTestSound}
            >
              <Volume2 className="size-3.5" aria-hidden="true" />
              Testar som
            </Button>
            {soundStatus ? (
              <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
                {soundStatus}
              </p>
            ) : null}
          </div>
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold text-foreground">Movimento reduzido</span>
            <FieldDescription>
              Remove deslocamentos espaciais e mantém pistas rápidas de cor e opacidade em 80ms.
              {systemPrefersReducedMotion ? ' Preferência do sistema ativa neste dispositivo.' : ''}
            </FieldDescription>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Movimento reduzido"
            aria-checked={reducedMotion}
            onClick={() => onReducedMotionChange(!reducedMotion)}
            className={cn(
              'guara-pressable inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold cursor-pointer',
              reducedMotion
                ? 'border-primary bg-accent text-accent-foreground'
                : 'border-border bg-secondary text-muted-foreground',
            )}
          >
            <span>{reducedMotion ? 'Ativado' : 'Desativado'}</span>
          </button>
        </div>
      </FieldGroup>
    </section>
  );
}

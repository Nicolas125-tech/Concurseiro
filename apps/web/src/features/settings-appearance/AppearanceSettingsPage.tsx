import { useAppearanceStore } from '../../stores/appearance.store';
import { ColorEditorSection } from './ColorEditorSection';
import { SoundMotionSection } from './SoundMotionSection';
import { TypographyDensitySection } from './TypographyDensitySection';

export function AppearanceSettingsPage() {
  const preferences = useAppearanceStore((state) => state.preferences);
  const resolvedTheme = useAppearanceStore((state) => state.resolvedTheme);
  const systemPrefersReducedMotion = useAppearanceStore(
    (state) => state.systemPrefersReducedMotion,
  );
  const updatePreferences = useAppearanceStore((state) => state.updatePreferences);
  const setColorOverride = useAppearanceStore((state) => state.setColorOverride);
  const restoreDefaults = useAppearanceStore((state) => state.restoreDefaults);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Aparência e acessibilidade
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          Personalize tema, cores acessíveis, tamanho do texto, densidade, sons e movimento.
          Todas as mudanças são aplicadas imediatamente neste dispositivo.
        </p>
      </div>

      <ColorEditorSection
        preferences={preferences}
        resolvedTheme={resolvedTheme}
        onThemeModeChange={(themeMode) => updatePreferences({ themeMode })}
        onPresetChange={(presetId) => updatePreferences({ presetId, customColors: {} })}
        onColorChange={setColorOverride}
        onRestoreDefaults={restoreDefaults}
      />

      <TypographyDensitySection
        fontScale={preferences.fontScale}
        density={preferences.density}
        onFontScaleChange={(fontScale) =>
          updatePreferences({ fontScale }, { suppressTransitions: false })
        }
        onDensityChange={(density) =>
          updatePreferences({ density }, { suppressTransitions: false })
        }
      />

      <SoundMotionSection
        soundEnabled={preferences.soundEnabled}
        soundVolume={preferences.soundVolume}
        reducedMotion={preferences.reducedMotion}
        systemPrefersReducedMotion={systemPrefersReducedMotion}
        onSoundEnabledChange={(soundEnabled) =>
          updatePreferences({ soundEnabled }, { suppressTransitions: false })
        }
        onSoundVolumeChange={(soundVolume) =>
          updatePreferences({ soundVolume }, { suppressTransitions: false })
        }
        onReducedMotionChange={(reducedMotion) =>
          updatePreferences({ reducedMotion }, { suppressTransitions: false })
        }
      />
    </div>
  );
}

export default AppearanceSettingsPage;

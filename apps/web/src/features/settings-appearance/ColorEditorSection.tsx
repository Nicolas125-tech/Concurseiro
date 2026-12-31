import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import {
  THEME_PRESETS,
  evaluateAppearanceContrast,
  resolveEffectivePalette,
  type AppearancePreferences,
  type ColorOverrideResult,
  type ResolvedTheme,
  type ThemeColorRole,
  type ThemeMode,
} from '@guara/core';
import {
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from '@guara/design-system';

const COLOR_ROLE_FIELDS: readonly {
  readonly role: ThemeColorRole;
  readonly label: string;
  readonly pickerLabel: string;
  readonly description: string;
}[] = [
  {
    role: 'accent',
    label: 'Cor de destaque (hex)',
    pickerLabel: 'Selecionar cor de destaque',
    description: 'Botão principal, foco e indicadores ativos.',
  },
  {
    role: 'bg',
    label: 'Cor de fundo (hex)',
    pickerLabel: 'Selecionar cor de fundo',
    description: 'Superfície base da janela.',
  },
  {
    role: 'surface',
    label: 'Cor do cartão (hex)',
    pickerLabel: 'Selecionar cor do cartão',
    description: 'Painéis, formulários e barra lateral.',
  },
  {
    role: 'text',
    label: 'Cor do texto (hex)',
    pickerLabel: 'Selecionar cor do texto',
    description: 'Leitura principal e títulos.',
  },
];

function formatRatio(ratio: number): string {
  return `${ratio.toFixed(2).replace('.', ',')}:1`;
}

export interface ColorEditorSectionProps {
  readonly preferences: AppearancePreferences;
  readonly resolvedTheme: ResolvedTheme;
  readonly onThemeModeChange: (mode: ThemeMode) => void;
  readonly onPresetChange: (presetId: string) => void;
  readonly onColorChange: (role: ThemeColorRole, rawValue: string) => ColorOverrideResult;
  readonly onRestoreDefaults: () => void;
}

export function ColorEditorSection({
  preferences,
  resolvedTheme,
  onThemeModeChange,
  onPresetChange,
  onColorChange,
  onRestoreDefaults,
}: ColorEditorSectionProps) {
  const [drafts, setDrafts] = useState<Partial<Record<ThemeColorRole, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ThemeColorRole, string>>>({});

  const effectivePalette = resolveEffectivePalette(preferences, resolvedTheme);
  const contrastReport = evaluateAppearanceContrast(preferences, resolvedTheme);
  const lowestRatio = Math.min(...contrastReport.pairs.map((pair) => pair.check.ratio));
  const hasAnyError = Object.values(fieldErrors).some((msg) => Boolean(msg));

  function clearDraftState() {
    setDrafts({});
    setFieldErrors({});
  }

  function handleThemeChange(values: readonly string[]) {
    const next = values[0];
    if (next === 'light' || next === 'dark' || next === 'system') {
      clearDraftState();
      onThemeModeChange(next);
    }
  }

  function handlePresetSelect(presetId: string) {
    clearDraftState();
    onPresetChange(presetId);
  }

  function handleColorInput(role: ThemeColorRole, rawValue: string) {
    setDrafts((prev) => ({ ...prev, [role]: rawValue }));
    const result = onColorChange(role, rawValue);
    if (!result.ok) {
      setFieldErrors((prev) => ({ ...prev, [role]: result.error }));
      return;
    }
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[role];
      return next;
    });
  }

  function handleRestore() {
    clearDraftState();
    onRestoreDefaults();
  }

  return (
    <section
      aria-labelledby="titulo-tema-cores"
      className="flex flex-col gap-6 border-b border-border pb-6"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="titulo-tema-cores"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          Tema e cores
        </h3>
        <p className="prose-measure text-sm text-muted-foreground">
          Escolha a aparência base e ajuste cores com verificação automática de leitura.
        </p>
      </div>

      <Field>
        <FieldLabel id="label-modo-tema">Modo de tema</FieldLabel>
        <ToggleGroup
          aria-labelledby="label-modo-tema"
          value={[preferences.themeMode]}
          onValueChange={handleThemeChange}
        >
          <ToggleGroupItem value="light">Claro</ToggleGroupItem>
          <ToggleGroupItem value="dark">Escuro</ToggleGroupItem>
          <ToggleGroupItem value="system">Sistema</ToggleGroupItem>
        </ToggleGroup>
      </Field>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold text-foreground">Paletas disponíveis</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {THEME_PRESETS.map((preset) => {
            const swatch = resolvedTheme === 'dark' ? preset.dark : preset.light;
            const active = preferences.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => handlePresetSelect(preset.id)}
                className={cn(
                  'guara-pressable flex items-center gap-3 rounded-md border px-3 py-2.5 text-left cursor-pointer',
                  active
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-background text-foreground hover:bg-secondary',
                )}
              >
                <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                  <span
                    className="guara-color-dot size-4 rounded-full border border-border"
                    style={{ backgroundColor: swatch.accent }}
                  />
                  <span
                    className="guara-color-dot size-4 rounded-full border border-border"
                    style={{ backgroundColor: swatch.bg }}
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{preset.name}</span>
                  <span
                    className={cn(
                      'truncate text-xs',
                      active ? 'text-accent-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {preset.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-4 border-t border-border pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {contrastReport.passesAll ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="aa-status"
              className="flex flex-wrap items-center gap-2"
            >
              <Badge variant="success">
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                Aprovado AA
              </Badge>
              <span className="font-mono text-xs text-muted-foreground tabular">
                Menor contraste: {formatRatio(lowestRatio)}
              </span>
            </div>
          ) : (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="aa-status"
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
            >
              <Badge variant="danger">
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                Contraste insuficiente
              </Badge>
              <span>
                {contrastReport.issues
                  .map(
                    (issue) =>
                      `${issue.label}: ${formatRatio(issue.check.ratio)} (mínimo ${formatRatio(issue.minRatio)})`,
                  )
                  .join(' · ')}
              </span>
            </div>
          )}

          <Button variant="outline" size="sm" onClick={handleRestore}>
            <RotateCcw className="size-3.5" aria-hidden="true" />
            Restaurar padrão
          </Button>
        </div>

        <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {COLOR_ROLE_FIELDS.map((field) => {
            const inputId = `guara-color-${field.role}`;
            const errorId = `${inputId}-error`;
            const effectiveValue = effectivePalette[field.role];
            const draftValue = drafts[field.role] ?? effectiveValue;
            const errorMessage = fieldErrors[field.role];

            return (
              <Field key={field.role} invalid={Boolean(errorMessage)}>
                <FieldLabel htmlFor={inputId}>{field.label}</FieldLabel>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={field.pickerLabel}
                    value={effectiveValue}
                    onChange={(event) => handleColorInput(field.role, event.target.value)}
                    className="guara-color-picker size-11 shrink-0 cursor-pointer rounded-md border border-input bg-card p-1"
                  />
                  <Input
                    id={inputId}
                    value={draftValue}
                    onChange={(event) => handleColorInput(field.role, event.target.value)}
                    aria-invalid={errorMessage ? true : undefined}
                    aria-describedby={errorMessage ? errorId : undefined}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono tabular"
                  />
                </div>
                {errorMessage ? (
                  <FieldDescription id={errorId} role="alert">
                    {errorMessage}
                  </FieldDescription>
                ) : (
                  <FieldDescription>{field.description}</FieldDescription>
                )}
              </Field>
            );
          })}
        </FieldGroup>

        {hasAnyError ? (
          <p className="text-xs text-muted-foreground">
            Entradas inválidas são ignoradas para proteger a leitura e não alteram o tema salvo.
          </p>
        ) : null}
      </div>
    </section>
  );
}

import { FONT_SCALE_MAX, FONT_SCALE_MIN, FONT_SCALE_STEP, type DensityMode } from '@guara/core';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  ToggleGroup,
  ToggleGroupItem,
} from '@guara/design-system';

export interface TypographyDensitySectionProps {
  readonly fontScale: number;
  readonly density: DensityMode;
  readonly onFontScaleChange: (scale: number) => void;
  readonly onDensityChange: (density: DensityMode) => void;
}

export function TypographyDensitySection({
  fontScale,
  density,
  onFontScaleChange,
  onDensityChange,
}: TypographyDensitySectionProps) {
  const minPercent = Math.round(FONT_SCALE_MIN * 100);
  const maxPercent = Math.round(FONT_SCALE_MAX * 100);
  const stepPercent = Math.round(FONT_SCALE_STEP * 100);
  const currentPercent = Math.round(fontScale * 100);

  function handleDensityChange(values: readonly string[]) {
    const next = values[0];
    if (next === 'comfortable' || next === 'compact') {
      onDensityChange(next);
    }
  }

  return (
    <section
      aria-labelledby="titulo-texto-densidade"
      className="flex flex-col gap-5 border-b border-border pb-6"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="titulo-texto-densidade"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          Texto e densidade
        </h3>
        <p className="prose-measure text-sm text-muted-foreground">
          Ajuste a escala global da fonte e o espaçamento dos controles.
        </p>
      </div>

      <FieldGroup>
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="guara-font-scale">Tamanho da fonte</FieldLabel>
            <span
              data-testid="font-scale-value"
              className="font-mono text-sm font-semibold text-foreground tabular"
            >
              {currentPercent}%
            </span>
          </div>
          <input
            id="guara-font-scale"
            type="range"
            min={minPercent}
            max={maxPercent}
            step={stepPercent}
            value={currentPercent}
            aria-valuemin={minPercent}
            aria-valuemax={maxPercent}
            aria-valuenow={currentPercent}
            aria-valuetext={`${currentPercent}%`}
            onChange={(event) => onFontScaleChange(Number(event.target.value) / 100)}
            className="guara-range-input w-full cursor-pointer"
          />
          <div className="flex items-center justify-between font-mono text-xs text-muted-foreground tabular">
            <span>{minPercent}%</span>
            <span>100%</span>
            <span>{maxPercent}%</span>
          </div>
          <FieldDescription>
            A escala se aplica imediatamente a toda a interface sem quebrar o layout.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel id="label-densidade">Densidade da interface</FieldLabel>
          <ToggleGroup
            aria-labelledby="label-densidade"
            value={[density]}
            onValueChange={handleDensityChange}
          >
            <ToggleGroupItem value="comfortable">Confortável</ToggleGroupItem>
            <ToggleGroupItem value="compact">Compacta</ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>
            Compacta reduz margens e altura de controles para mostrar mais itens por tela.
          </FieldDescription>
        </Field>
      </FieldGroup>
    </section>
  );
}

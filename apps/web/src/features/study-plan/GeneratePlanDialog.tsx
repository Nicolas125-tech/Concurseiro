import { useState, type FormEvent } from 'react';
import {
  STUDY_DAY_SHORT_LABELS,
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MIN_MINUTES,
} from '@guara/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  cn,
} from '@guara/design-system';
import { GeneratePlanConfigSchema } from '@guara/shared-schemas';

export interface GeneratePlanDialogProps {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly defaultWeekStartDate: string;
  readonly defaultDailyMinutes: number;
  readonly defaultStudyDays: readonly number[];
  readonly topicCount: number;
  readonly onOpenChange: (open: boolean) => void;
  readonly onGenerate: (input: {
    readonly weekStartDate: string;
    readonly dailyMinutes: number;
    readonly studyDays: readonly number[];
    readonly useAiOrdering: boolean;
  }) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}

const ORDERED_DAY_CODES = [1, 2, 3, 4, 5, 6, 0] as const;

interface GeneratePlanFieldsProps {
  readonly busy: boolean;
  readonly defaultWeekStartDate: string;
  readonly defaultDailyMinutes: number;
  readonly defaultStudyDays: readonly number[];
  readonly topicCount: number;
  readonly onClose: () => void;
  readonly onGenerate: GeneratePlanDialogProps['onGenerate'];
}

function GeneratePlanFields({
  busy,
  defaultWeekStartDate,
  defaultDailyMinutes,
  defaultStudyDays,
  topicCount,
  onClose,
  onGenerate,
}: GeneratePlanFieldsProps) {
  const [weekStartDate, setWeekStartDate] = useState(defaultWeekStartDate);
  const [dailyMinutesInput, setDailyMinutesInput] = useState(String(defaultDailyMinutes));
  const [studyDays, setStudyDays] = useState<readonly number[]>(defaultStudyDays);
  const [useAiOrdering, setUseAiOrdering] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function toggleDay(day: number) {
    setErrorMessage(null);
    setStudyDays((prev) => {
      if (prev.includes(day)) {
        return prev.filter((item) => item !== day);
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const parsedMinutes = /^\d+$/.test(dailyMinutesInput.trim())
      ? Number.parseInt(dailyMinutesInput.trim(), 10)
      : Number.NaN;

    const validation = GeneratePlanConfigSchema.safeParse({
      weekStartDate,
      dailyMinutes: parsedMinutes,
      studyDays,
      useAiOrdering,
    });

    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Revise os dados antes de gerar o plano.',
      );
      return;
    }

    const result = await onGenerate({
      weekStartDate: validation.data.weekStartDate,
      dailyMinutes: validation.data.dailyMinutes,
      studyDays: validation.data.studyDays,
      useAiOrdering: validation.data.useAiOrdering,
    });

    if (!result.ok) {
      setErrorMessage(
        result.error ?? 'Não foi possível gerar o plano para esta semana.',
      );
      return;
    }

    onClose();
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="generate-week-start">Início da semana</FieldLabel>
          <Input
            id="generate-week-start"
            type="date"
            value={weekStartDate}
            disabled={busy}
            onChange={(event) => {
              setWeekStartDate(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
          />
          <FieldDescription>
            Os blocos serão distribuídos apenas nos dias ativos dentro desta semana.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="generate-daily-minutes">Limite diário (minutos)</FieldLabel>
          <Input
            id="generate-daily-minutes"
            type="number"
            min={STUDY_PLAN_MIN_MINUTES}
            max={720}
            step={15}
            value={dailyMinutesInput}
            disabled={busy}
            className="font-mono tabular"
            onChange={(event) => {
              setDailyMinutesInput(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
          />
          <FieldDescription>
            Cada dia respeitará no máximo este tempo. Blocos individuais ficam entre{' '}
            {STUDY_PLAN_MIN_MINUTES} e {STUDY_PLAN_MAX_MINUTES} min.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel id="generate-study-days-label">Dias de estudo</FieldLabel>
          <div
            role="group"
            aria-labelledby="generate-study-days-label"
            className="flex flex-wrap gap-1.5"
          >
            {ORDERED_DAY_CODES.map((day) => {
              const active = studyDays.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  disabled={busy}
                  aria-pressed={active}
                  onClick={() => toggleDay(day)}
                  className={cn(
                    'min-h-8 rounded-sm border px-2.5 text-xs font-semibold transition-colors',
                    active
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {STUDY_DAY_SHORT_LABELS[day]}
                </button>
              );
            })}
          </div>
        </Field>

        <Field>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
            <input
              id="generate-use-ai"
              type="checkbox"
              checked={useAiOrdering}
              disabled={busy}
              onChange={(event) => setUseAiOrdering(event.target.checked)}
              className="guara-checkbox mt-0.5 size-4"
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">Sugerir ordem com IA</span>
              <span className="text-xs text-muted-foreground">
                Opcional e não bloqueante. Sem conexão ou provedor ativo, o plano automático é
                mantido normalmente.
              </span>
            </span>
          </label>
        </Field>
      </FieldGroup>

      {topicCount === 0 ? (
        <p className="text-xs text-muted-foreground">
          Este concurso ainda não possui tópicos cadastrados no edital.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground tabular">
          {topicCount} {topicCount === 1 ? 'tópico disponível' : 'tópicos disponíveis'} para
          distribuição ponderada (Alta 3 : Média 2 : Baixa 1). Blocos concluídos ou manuais não
          serão removidos.
        </p>
      )}

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? 'Gerando…' : 'Confirmar geração'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function GeneratePlanDialog({
  open,
  busy = false,
  defaultWeekStartDate,
  defaultDailyMinutes,
  defaultStudyDays,
  topicCount,
  onOpenChange,
  onGenerate,
}: GeneratePlanDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,34rem)]">
        <DialogHeader>
          <DialogTitle>Gerar plano semanal</DialogTitle>
          <DialogDescription>
            Distribui seus tópicos pelos dias ativos respeitando pesos e limite diário.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <GeneratePlanFields
            key={`${defaultWeekStartDate}-${defaultDailyMinutes}-${defaultStudyDays.join(',')}`}
            busy={busy}
            defaultWeekStartDate={defaultWeekStartDate}
            defaultDailyMinutes={defaultDailyMinutes}
            defaultStudyDays={defaultStudyDays}
            topicCount={topicCount}
            onClose={() => onOpenChange(false)}
            onGenerate={onGenerate}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

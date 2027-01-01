import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_STUDY_FOCUS_PREFERENCES,
  POMODORO_CYCLES_RANGE,
  POMODORO_FOCUS_RANGE,
  POMODORO_LONG_BREAK_RANGE,
  POMODORO_SHORT_BREAK_RANGE,
  SM2_DAILY_LIMIT_PREF_RANGE,
  type DefaultFreeFocusMode,
  type DefaultMockFormatPref,
  type DefaultMockModePref,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  cn,
} from '@guara/design-system';
import { StudyFocusPreferencesSchema } from '@guara/shared-schemas';
import { flashcardsQueryKeys } from '../../lib/flashcards-client';
import {
  CRYPTO_FOCUS_ID_GEN,
  SYSTEM_FOCUS_CLOCK,
  fetchStudyFocusPrefs,
  focusTimerQueryKeys,
  saveStudyFocusPrefs,
} from '../../lib/focus-timer-client';
import { storageAdapter } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';

export interface StudyFocusSettingsPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
  readonly idGenerator?: IdGeneratorPort;
}

function parseIntegerInput(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return Number.NaN;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}

const KEYBOARD_SHORTCUTS: readonly { readonly keys: string; readonly action: string }[] = [
  { keys: 'Ctrl+K / Alt+Q', action: 'Abrir busca e registro rápido' },
  { keys: 'Espaço', action: 'Virar cartão de flashcard (fora de campos de texto)' },
  { keys: 'A–E', action: 'Selecionar alternativa nas sessões de questões' },
  { keys: '1–4', action: 'Avaliar flashcard virado (Errei, Difícil, Bom, Fácil)' },
  { keys: '1–7', action: 'Navegar entre as seções da barra lateral' },
];

export function StudyFocusSettingsPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_FOCUS_CLOCK,
  idGenerator = CRYPTO_FOCUS_ID_GEN,
}: StudyFocusSettingsPageProps) {
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const [pomodoroFocusMin, setPomodoroFocusMin] = useState(
    String(DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroFocusMin),
  );
  const [pomodoroShortBreakMin, setPomodoroShortBreakMin] = useState(
    String(DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroShortBreakMin),
  );
  const [pomodoroLongBreakMin, setPomodoroLongBreakMin] = useState(
    String(DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroLongBreakMin),
  );
  const [pomodoroCycles, setPomodoroCycles] = useState(
    String(DEFAULT_STUDY_FOCUS_PREFERENCES.pomodoroCycles),
  );
  const [defaultFreeMode, setDefaultFreeMode] = useState<DefaultFreeFocusMode>(
    DEFAULT_STUDY_FOCUS_PREFERENCES.defaultFreeMode,
  );
  const [soundOnFinish, setSoundOnFinish] = useState(
    DEFAULT_STUDY_FOCUS_PREFERENCES.soundOnFinish,
  );
  const [autoLogNetHours, setAutoLogNetHours] = useState(
    DEFAULT_STUDY_FOCUS_PREFERENCES.autoLogNetHours,
  );
  const [sm2DailyLimit, setSm2DailyLimit] = useState(
    String(DEFAULT_STUDY_FOCUS_PREFERENCES.sm2DailyLimit),
  );
  const [defaultMockFormat, setDefaultMockFormat] = useState<DefaultMockFormatPref>(
    DEFAULT_STUDY_FOCUS_PREFERENCES.defaultMockFormat,
  );
  const [defaultMockMode, setDefaultMockMode] = useState<DefaultMockModePref>(
    DEFAULT_STUDY_FOCUS_PREFERENCES.defaultMockMode,
  );

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchStudyFocusPrefs(storage, accountId)
      .then((prefs) => {
        if (!active) return;
        setPomodoroFocusMin(String(prefs.pomodoroFocusMin));
        setPomodoroShortBreakMin(String(prefs.pomodoroShortBreakMin));
        setPomodoroLongBreakMin(String(prefs.pomodoroLongBreakMin));
        setPomodoroCycles(String(prefs.pomodoroCycles));
        setDefaultFreeMode(prefs.defaultFreeMode);
        setSoundOnFinish(prefs.soundOnFinish);
        setAutoLogNetHours(prefs.autoLogNetHours);
        setSm2DailyLimit(String(prefs.sm2DailyLimit));
        setDefaultMockFormat(prefs.defaultMockFormat);
        setDefaultMockMode(prefs.defaultMockMode);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountId, storage]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    const candidate = {
      pomodoroFocusMin: parseIntegerInput(pomodoroFocusMin),
      pomodoroShortBreakMin: parseIntegerInput(pomodoroShortBreakMin),
      pomodoroLongBreakMin: parseIntegerInput(pomodoroLongBreakMin),
      pomodoroCycles: parseIntegerInput(pomodoroCycles),
      defaultFreeMode,
      soundOnFinish,
      autoLogNetHours,
      sm2DailyLimit: parseIntegerInput(sm2DailyLimit),
      defaultMockFormat,
      defaultMockMode,
    };

    const parsed = StudyFocusPreferencesSchema.safeParse(candidate);
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Revise os valores informados antes de salvar.',
      );
      return;
    }

    setSaving(true);
    try {
      const saved = await saveStudyFocusPrefs({
        storage,
        clock,
        idGenerator,
        accountId,
        prefs: parsed.data,
      });
      if (!saved.ok) {
        setErrorMessage(saved.error);
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: focusTimerQueryKeys.all(accountId) }),
        queryClient.invalidateQueries({ queryKey: flashcardsQueryKeys.all(accountId) }),
      ]);
      setStatusMessage('Preferências de estudo e foco salvas neste dispositivo.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível salvar as preferências neste navegador.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Estudo e foco
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          Configure ciclos Pomodoro, registro de horas líquidas, revisões diárias e padrões do simulado.
        </p>
      </div>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="flex min-w-0 flex-col gap-6"
      >
        <section className="flex flex-col gap-3">
          <h3 className="font-display text-base font-bold text-foreground">Pomodoro</h3>
          <FieldGroup className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
            <Field invalid={Boolean(errorMessage)}>
              <FieldLabel htmlFor="c04-pomo-focus">
                Foco ({POMODORO_FOCUS_RANGE.min}–{POMODORO_FOCUS_RANGE.max} min)
              </FieldLabel>
              <Input
                id="c04-pomo-focus"
                type="number"
                inputMode="numeric"
                value={pomodoroFocusMin}
                disabled={loading || saving}
                aria-invalid={errorMessage ? true : undefined}
                aria-describedby={errorMessage ? 'c04-study-error' : undefined}
                onChange={(event) => {
                  setPomodoroFocusMin(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
              />
            </Field>
            <Field invalid={Boolean(errorMessage)}>
              <FieldLabel htmlFor="c04-pomo-short">
                Pausa curta ({POMODORO_SHORT_BREAK_RANGE.min}–{POMODORO_SHORT_BREAK_RANGE.max} min)
              </FieldLabel>
              <Input
                id="c04-pomo-short"
                type="number"
                inputMode="numeric"
                value={pomodoroShortBreakMin}
                disabled={loading || saving}
                onChange={(event) => {
                  setPomodoroShortBreakMin(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
              />
            </Field>
            <Field invalid={Boolean(errorMessage)}>
              <FieldLabel htmlFor="c04-pomo-long">
                Pausa longa ({POMODORO_LONG_BREAK_RANGE.min}–{POMODORO_LONG_BREAK_RANGE.max} min)
              </FieldLabel>
              <Input
                id="c04-pomo-long"
                type="number"
                inputMode="numeric"
                value={pomodoroLongBreakMin}
                disabled={loading || saving}
                onChange={(event) => {
                  setPomodoroLongBreakMin(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
              />
            </Field>
            <Field invalid={Boolean(errorMessage)}>
              <FieldLabel htmlFor="c04-pomo-cycles">
                Ciclos até pausa longa ({POMODORO_CYCLES_RANGE.min}–{POMODORO_CYCLES_RANGE.max})
              </FieldLabel>
              <Input
                id="c04-pomo-cycles"
                type="number"
                inputMode="numeric"
                value={pomodoroCycles}
                disabled={loading || saving}
                onChange={(event) => {
                  setPomodoroCycles(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
              />
            </Field>
          </FieldGroup>
        </section>

        <section className="flex flex-col gap-3 border-t border-border pt-5">
          <h3 className="font-display text-base font-bold text-foreground">
            Cronômetro livre e horas líquidas
          </h3>
          <FieldGroup className="max-w-lg gap-4">
            <Field>
              <FieldLabel htmlFor="c04-free-mode">Modo padrão do cronômetro livre</FieldLabel>
              <select
                id="c04-free-mode"
                value={defaultFreeMode}
                disabled={loading || saving}
                onChange={(event) =>
                  setDefaultFreeMode(event.target.value as DefaultFreeFocusMode)
                }
                className="guara-native-select min-h-11 w-full px-3 text-sm font-medium"
              >
                <option value="free_study">Estudo</option>
                <option value="free_work">Trabalho</option>
              </select>
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">
                  Som ao finalizar ciclo
                </span>
                <span className="text-xs text-muted-foreground">
                  Reproduz aviso sonoro discreto ao encerrar foco ou pausa no Pomodoro.
                </span>
              </div>
              <button
                id="c04-sound-finish"
                type="button"
                role="switch"
                aria-label="Som ao finalizar ciclo"
                aria-checked={soundOnFinish}
                disabled={loading || saving}
                onClick={() => setSoundOnFinish((prev) => !prev)}
                className={cn(
                  'guara-pressable inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm font-semibold cursor-pointer',
                  soundOnFinish
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-secondary text-muted-foreground',
                )}
              >
                {soundOnFinish ? 'Ativado' : 'Desativado'}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">
                  Registro automático a partir de 1 minuto
                </span>
                <span className="text-xs text-muted-foreground">
                  Sessões abaixo de 1 minuto são descartadas automaticamente.
                </span>
              </div>
              <button
                id="c04-auto-log"
                type="button"
                role="switch"
                aria-label="Registro automático a partir de 1 minuto"
                aria-checked={autoLogNetHours}
                disabled={loading || saving}
                onClick={() => setAutoLogNetHours((prev) => !prev)}
                className={cn(
                  'guara-pressable inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm font-semibold cursor-pointer',
                  autoLogNetHours
                    ? 'border-primary bg-accent text-accent-foreground'
                    : 'border-border bg-secondary text-muted-foreground',
                )}
              >
                {autoLogNetHours ? 'Ativado' : 'Desativado'}
              </button>
            </div>
          </FieldGroup>
        </section>

        <section className="flex flex-col gap-3 border-t border-border pt-5">
          <h3 className="font-display text-base font-bold text-foreground">
            Revisões e flashcards
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Caderno de Erros usa cadência fixa de 1, 3 e 7 dias e conclui o item após 3 acertos seguidos.
          </p>
          <FieldGroup className="max-w-xs">
            <Field invalid={Boolean(errorMessage)}>
              <FieldLabel htmlFor="c04-sm2-limit">
                Limite diário de cartões novos (SM-2)
              </FieldLabel>
              <Input
                id="c04-sm2-limit"
                type="number"
                inputMode="numeric"
                value={sm2DailyLimit}
                disabled={loading || saving}
                onChange={(event) => {
                  setSm2DailyLimit(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
              />
              <FieldDescription>
                Faixa permitida: {SM2_DAILY_LIMIT_PREF_RANGE.min} a{' '}
                {SM2_DAILY_LIMIT_PREF_RANGE.max} cartões por dia.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </section>

        <section className="flex flex-col gap-3 border-t border-border pt-5">
          <h3 className="font-display text-base font-bold text-foreground">
            Padrão do Simulado
          </h3>
          <FieldGroup className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="c04-mock-format">Formato padrão</FieldLabel>
              <select
                id="c04-mock-format"
                value={defaultMockFormat}
                disabled={loading || saving}
                onChange={(event) =>
                  setDefaultMockFormat(event.target.value as DefaultMockFormatPref)
                }
                className="guara-native-select min-h-11 w-full px-3 text-sm font-medium"
              >
                <option value="cebraspe">Certo / Errado (Cebraspe)</option>
                <option value="standard">Múltipla escolha (A–E / A–D)</option>
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="c04-mock-mode">Modo padrão</FieldLabel>
              <select
                id="c04-mock-mode"
                value={defaultMockMode}
                disabled={loading || saving}
                onChange={(event) =>
                  setDefaultMockMode(event.target.value as DefaultMockModePref)
                }
                className="guara-native-select min-h-11 w-full px-3 text-sm font-medium"
              >
                <option value="real_exam">Prova real</option>
                <option value="training">Treino</option>
              </select>
            </Field>
          </FieldGroup>
        </section>

        {errorMessage ? (
          <p
            id="c04-study-error"
            role="alert"
            className="text-sm font-medium text-destructive"
          >
            {errorMessage}
          </p>
        ) : null}

        {statusMessage ? (
          <p role="status" aria-live="polite" className="text-sm font-medium text-success">
            {statusMessage}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" variant="default" size="md" disabled={loading || saving}>
            {saving ? 'Salvando…' : 'Salvar preferências'}
          </Button>
        </div>
      </form>

      <section
        aria-label="Atalhos de teclado"
        className="flex flex-col gap-3 border-t border-border pt-5"
      >
        <h3 className="font-display text-base font-bold text-foreground">
          Atalhos de teclado
        </h3>
        <dl className="flex max-w-2xl flex-col divide-y divide-border border-y border-border">
          {KEYBOARD_SHORTCUTS.map((item) => (
            <div
              key={item.keys}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
            >
              <dt className="text-foreground">{item.action}</dt>
              <dd className="shrink-0 font-mono text-xs text-muted-foreground">{item.keys}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export default StudyFocusSettingsPage;

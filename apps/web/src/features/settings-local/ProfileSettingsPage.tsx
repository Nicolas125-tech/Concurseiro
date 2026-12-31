import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  COMMON_TIMEZONES,
  resolveDefaultTimezone,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
} from '@guara/design-system';
import { UserProfileLocalSchema } from '@guara/shared-schemas';
import {
  getUserProfile,
  saveUserProfile,
  storageAdapter,
} from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';

export interface ProfileSettingsPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

export function ProfileSettingsPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: ProfileSettingsPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const detectedTimezone = useMemo(() => resolveDefaultTimezone(), []);

  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState(detectedTimezone);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const timezoneOptions = useMemo(() => {
    const base = new Set<string>(COMMON_TIMEZONES);
    base.add(detectedTimezone);
    if (timezone.trim().length > 0) {
      base.add(timezone.trim());
    }
    return Array.from(base);
  }, [detectedTimezone, timezone]);

  useEffect(() => {
    let active = true;
    void getUserProfile(storage, accountId)
      .then((profile) => {
        if (!active) {
          return;
        }
        if (profile) {
          setDisplayName(profile.displayName);
          setTimezone(profile.timezone || detectedTimezone);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [accountId, detectedTimezone, storage]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);

    const validation = UserProfileLocalSchema.safeParse({
      displayName,
      timezone,
      updatedAt: new Date().toISOString(),
    });

    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Revise os dados do perfil antes de salvar.',
      );
      return;
    }

    setSaving(true);
    try {
      const saved = await saveUserProfile(
        {
          displayName: validation.data.displayName,
          timezone: validation.data.timezone,
        },
        storage,
        accountId,
      );
      setDisplayName(saved.displayName);
      setTimezone(saved.timezone);
      setStatusMessage('Perfil salvo neste dispositivo.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível salvar o perfil neste navegador.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Perfil
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          Defina como o aplicativo identifica você e o fuso horário usado nas metas diárias.
        </p>
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-5">
        <FieldGroup className="max-w-lg">
          <Field invalid={Boolean(errorMessage)}>
            <FieldLabel htmlFor="guara-profile-name">Nome de exibição</FieldLabel>
            <Input
              id="guara-profile-name"
              value={displayName}
              disabled={loading || saving}
              placeholder="Ex.: Ana Beatriz"
              autoComplete="name"
              aria-invalid={errorMessage ? true : undefined}
              aria-describedby={errorMessage ? 'guara-profile-error' : undefined}
              onChange={(event) => {
                setDisplayName(event.target.value);
                if (errorMessage) {
                  setErrorMessage(null);
                }
              }}
            />
            <FieldDescription>
              Exibido apenas neste dispositivo enquanto você usa o modo local.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-profile-timezone">Fuso horário</FieldLabel>
            <select
              id="guara-profile-timezone"
              value={timezone}
              disabled={loading || saving}
              onChange={(event) => setTimezone(event.target.value)}
              className="guara-native-select min-h-11 w-full px-3 text-sm font-medium"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
            <FieldDescription>
              Detectado automaticamente pelo navegador: {detectedTimezone}.
            </FieldDescription>
          </Field>
        </FieldGroup>

        {errorMessage ? (
          <p
            id="guara-profile-error"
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
            {saving ? 'Salvando…' : 'Salvar perfil'}
          </Button>
        </div>
      </form>
    </div>
  );
}

export default ProfileSettingsPage;

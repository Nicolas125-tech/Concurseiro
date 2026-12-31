import { Link, useNavigate } from '@tanstack/react-router';
import { AlertTriangle, Download, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { WIPE_CONFIRMATION_WORD } from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  GuaraLogo,
  Input,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  buildDatedFilename,
  createLocalBackupEnvelope,
  storageAdapter,
  triggerBrowserDownload,
  wipeAllLocalData,
} from '../../lib/storage-client';
import { useAppearanceStore } from '../../stores/appearance.store';
import { useUiStore } from '../../stores/ui.store';

export interface DeleteLocalDataPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

export function DeleteLocalDataPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: DeleteLocalDataPageProps) {
  const navigate = useNavigate();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const appearance = useAppearanceStore((state) => state.preferences);
  const resetAppearanceAfterWipe = useAppearanceStore((state) => state.resetAfterWipe);

  const [confirmationText, setConfirmationText] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);

  const isExactMatch = confirmationText === WIPE_CONFIRMATION_WORD;
  const mismatchError =
    confirmationText.length > 0 && !isExactMatch
      ? `Digite exatamente ${WIPE_CONFIRMATION_WORD} em letras maiúsculas para confirmar a exclusão.`
      : null;
  const activeAlert = submitError ?? mismatchError;

  async function handleDownloadBackup() {
    setSubmitError(null);
    setBackupStatus(null);
    setBusy(true);
    try {
      const envelope = await createLocalBackupEnvelope(storage, accountId, appearance);
      const filename = buildDatedFilename('guara-backup', 'json');
      triggerBrowserDownload(
        filename,
        JSON.stringify(envelope, null, 2),
        'application/json;charset=utf-8',
      );
      setBackupStatus('Backup baixado. Seus dados continuam salvos até você confirmar a exclusão.');
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : 'Não foi possível gerar o backup agora.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setBusy(true);
    try {
      await wipeAllLocalData(confirmationText, {
        storage,
        accountId,
        resetAppearance: resetAppearanceAfterWipe,
      });
      await navigate({ to: '/acesso/encerrado', replace: true });
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : `Digite exatamente ${WIPE_CONFIRMATION_WORD} em letras maiúsculas para confirmar a exclusão.`,
      );
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3 sm:px-6">
        <Link to="/hoje" aria-label="Ir para Hoje" className="inline-flex items-center">
          <GuaraLogo size="sm" />
        </Link>
      </header>

      <main
        id="conteudo-principal"
        tabIndex={-1}
        className="flex flex-1 items-center justify-center px-4 py-10"
      >
        <section className="flex w-full max-w-xl flex-col gap-6 rounded-xl border border-destructive-border bg-card p-6 sm:p-8">
          <div className="flex flex-col gap-2 border-b border-border pb-4">
            <div className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
              <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
                Apagar dados locais
              </h1>
            </div>
            <p className="prose-measure text-sm text-muted-foreground">
              Esta ação é irreversível e remove perfil, concursos, sessões de estudo, eventos de
              XP e preferências de aparência salvos neste navegador.
            </p>
          </div>

          <div className="flex flex-col gap-3 border-b border-border pb-5">
            <p className="text-sm font-medium text-foreground">
              Recomendamos baixar uma cópia antes de continuar.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="md"
                disabled={busy}
                onClick={() => void handleDownloadBackup()}
              >
                <Download className="size-4" aria-hidden="true" />
                Baixar backup agora
              </Button>
            </div>
            {backupStatus ? (
              <p role="status" aria-live="polite" className="text-sm font-medium text-success">
                {backupStatus}
              </p>
            ) : null}
          </div>

          <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-4">
            <Field invalid={Boolean(activeAlert)}>
              <FieldLabel htmlFor="guara-wipe-confirm">
                Digite {WIPE_CONFIRMATION_WORD} para confirmar
              </FieldLabel>
              <Input
                id="guara-wipe-confirm"
                value={confirmationText}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                placeholder={WIPE_CONFIRMATION_WORD}
                aria-invalid={activeAlert ? true : undefined}
                aria-describedby={activeAlert ? 'guara-wipe-error' : undefined}
                onChange={(event) => {
                  setConfirmationText(event.target.value);
                  if (submitError) {
                    setSubmitError(null);
                  }
                }}
              />
              <FieldDescription>
                A confirmação diferencia maiúsculas de minúsculas.
              </FieldDescription>
            </Field>

            {activeAlert ? (
              <p
                id="guara-wipe-error"
                role="alert"
                className="text-sm font-medium text-destructive"
              >
                {activeAlert}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                type="submit"
                variant="danger"
                size="md"
                disabled={busy || !isExactMatch}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {busy ? 'Apagando…' : 'Apagar todos os dados locais'}
              </Button>
              <Link
                to="/config/dados"
                className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
              >
                Cancelar
              </Link>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}

export default DeleteLocalDataPage;

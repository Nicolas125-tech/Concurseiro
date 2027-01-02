import { Link } from '@tanstack/react-router';
import { Download, FileSpreadsheet, Trash2, Upload } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import {
  computeBackupImportPreview,
  type AppearancePreferences,
  type BackupImportPreview,
  type GuaraBackupEnvelope,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  buttonVariants,
  cn,
} from '@guara/design-system';
import {
  MAX_BACKUP_BYTES,
  parseAndValidateBackupJson,
  type BackupEnvelopeDto,
} from '@guara/shared-schemas';
import {
  applyBackupImport,
  buildDatedFilename,
  buildStudyHistoryCsv,
  collectBackupSnapshot,
  createLocalBackupEnvelope,
  storageAdapter,
  triggerBrowserDownload,
} from '../../lib/storage-client';
import { useAppearanceStore } from '../../stores/appearance.store';
import { useUiStore } from '../../stores/ui.store';

export interface DataBackupSettingsPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

function toCoreAppearance(
  raw: NonNullable<BackupEnvelopeDto['data']['appearance']>,
): AppearancePreferences {
  return {
    themeMode: raw.themeMode,
    presetId: raw.presetId,
    density: raw.density,
    fontScale: raw.fontScale,
    soundEnabled: raw.soundEnabled,
    soundVolume: raw.soundVolume,
    reducedMotion: raw.reducedMotion,
    customColors: {
      ...(raw.customColors.accent ? { accent: raw.customColors.accent } : {}),
      ...(raw.customColors.bg ? { bg: raw.customColors.bg } : {}),
      ...(raw.customColors.surface ? { surface: raw.customColors.surface } : {}),
      ...(raw.customColors.text ? { text: raw.customColors.text } : {}),
    },
  };
}

function toCoreEnvelope(dto: BackupEnvelopeDto): GuaraBackupEnvelope {
  return {
    format: dto.format,
    schemaVersion: dto.schemaVersion,
    exportedAt: dto.exportedAt,
    accountScope: dto.accountScope,
    checksumSha256: dto.checksumSha256,
    data: {
      profile: dto.data.profile,
      examProfiles: dto.data.examProfiles.map((item) => ({
        id: item.id,
        accountId: item.accountId,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
        revision: item.revision,
        name: item.name,
        category: item.category,
        questionFormat: item.questionFormat,
        targetExam: item.targetExam,
        level: item.level,
        aiGuidelines: item.aiGuidelines,
        radarArea: item.radarArea,
        radarKeywords: item.radarKeywords,
        ...(item.board !== undefined ? { board: item.board } : {}),
        ...(item.examDate !== undefined ? { examDate: item.examDate } : {}),
        status: item.status,
      })),
      sessionLogs: dto.data.sessionLogs.map((item) => ({
        id: item.id,
        accountId: item.accountId,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
        revision: item.revision,
        startedAt: item.startedAt,
        idempotencyKey: item.idempotencyKey,
        totalQuestions: item.totalQuestions,
        correctQuestions: item.correctQuestions,
        subjectQuery: item.subjectQuery,
        ...(item.subjectId !== undefined ? { subjectId: item.subjectId } : {}),
        ...(item.board !== undefined ? { board: item.board } : {}),
        ...(item.mode !== undefined ? { mode: item.mode } : {}),
        ...(item.focusCategory !== undefined
          ? { focusCategory: item.focusCategory }
          : {}),
        ...(item.durationSeconds !== undefined
          ? { durationSeconds: item.durationSeconds }
          : {}),
        ...(item.durationMinutes !== undefined
          ? { durationMinutes: item.durationMinutes }
          : {}),
      })),
      xpEvents: dto.data.xpEvents.map((item) => ({
        id: item.id,
        accountId: item.accountId,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
        revision: item.revision,
        idempotencyKey: item.idempotencyKey,
        points: item.points,
        reason: item.reason,
        ...(item.source !== undefined ? { source: item.source } : {}),
        ...(item.amount !== undefined ? { amount: item.amount } : {}),
        ...(item.civilDate !== undefined ? { civilDate: item.civilDate } : {}),
        ...(item.referenceId !== undefined ? { referenceId: item.referenceId } : {}),
      })),
      ...(dto.data.studyBlocks
        ? {
            studyBlocks: dto.data.studyBlocks.map((item) => ({
              id: item.id,
              accountId: item.accountId,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
              revision: item.revision,
              examProfileId: item.examProfileId,
              subjectId: item.subjectId,
              ...(item.topicId !== undefined ? { topicId: item.topicId } : {}),
              title: item.title,
              plannedDate: item.plannedDate,
              plannedMinutes: item.plannedMinutes,
              weight: item.weight,
              status: item.status,
              source: item.source,
              orderIndex: item.orderIndex,
              ...(item.notes !== undefined ? { notes: item.notes } : {}),
              ...(item.completedAt !== undefined ? { completedAt: item.completedAt } : {}),
              ...(item.postponedFromDate !== undefined
                ? { postponedFromDate: item.postponedFromDate }
                : {}),
            })),
          }
        : {}),
      ...(dto.data.questionAttempts
        ? {
            questionAttempts: dto.data.questionAttempts.map((item) => ({
              id: item.id,
              accountId: item.accountId,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
              revision: item.revision,
              sessionId: item.sessionId,
              examProfileId: item.examProfileId,
              questionId: item.questionId,
              ...(item.subjectId !== undefined ? { subjectId: item.subjectId } : {}),
              ...(item.topicId !== undefined ? { topicId: item.topicId } : {}),
              ...(item.selectedOption !== undefined ? { selectedOption: item.selectedOption } : {}),
              isCorrect: item.isCorrect,
              struckOptions: item.struckOptions,
              elapsedMs: item.elapsedMs,
              idempotencyKey: item.idempotencyKey,
            })),
          }
        : {}),
      ...(dto.data.questionReports
        ? {
            questionReports: dto.data.questionReports.map((item) => ({
              id: item.id,
              accountId: item.accountId,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
              revision: item.revision,
              questionId: item.questionId,
              reason: item.reason,
              ...(item.details !== undefined ? { details: item.details } : {}),
              status: item.status,
            })),
          }
        : {}),
      ...(dto.data.flashcardDecks
        ? {
            flashcardDecks: dto.data.flashcardDecks.map((item) => ({
              id: item.id,
              accountId: item.accountId,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
              revision: item.revision,
              name: item.name,
              ...(item.description !== undefined ? { description: item.description } : {}),
              ...(item.subjectId !== undefined ? { subjectId: item.subjectId } : {}),
              ...(item.topicId !== undefined ? { topicId: item.topicId } : {}),
            })),
          }
        : {}),
      ...(dto.data.flashcards
        ? {
            flashcards: dto.data.flashcards.map((item) => ({
              id: item.id,
              accountId: item.accountId,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              ...(item.deletedAt !== undefined ? { deletedAt: item.deletedAt } : {}),
              revision: item.revision,
              deckId: item.deckId,
              ...(item.subjectId !== undefined ? { subjectId: item.subjectId } : {}),
              ...(item.topicId !== undefined ? { topicId: item.topicId } : {}),
              front: item.front,
              back: item.back,
              sm2: {
                repetitions: item.sm2.repetitions,
                intervalDays: item.sm2.intervalDays,
                easeFactor: item.sm2.easeFactor,
                nextReviewDate: item.sm2.nextReviewDate,
                ...(item.sm2.lastReviewedAt !== undefined
                  ? { lastReviewedAt: item.sm2.lastReviewedAt }
                  : {}),
              },
              nextReviewDate: item.nextReviewDate ?? item.sm2.nextReviewDate,
              ...(item.sourceErrorEntryId !== undefined
                ? { sourceErrorEntryId: item.sourceErrorEntryId }
                : {}),
              idempotencyKey: item.idempotencyKey,
            })),
          }
        : {}),
      ...(dto.data.learningLessonCache
        ? {
            learningLessonCache: dto.data.learningLessonCache.map((lesson) => ({
              id: lesson.id,
              accountId: lesson.accountId,
              createdAt: lesson.createdAt,
              updatedAt: lesson.updatedAt,
              ...(lesson.deletedAt !== undefined ? { deletedAt: lesson.deletedAt } : {}),
              revision: lesson.revision,
              subjectId: lesson.subjectId,
              topicId: lesson.topicId,
              kind: lesson.kind,
              title: lesson.title,
              estimatedMinutes: lesson.estimatedMinutes,
              cacheKey: lesson.cacheKey,
              cards: lesson.cards,
              exercises: lesson.exercises.map((ex) => ({
                id: ex.id,
                origin: ex.origin,
                format: ex.format,
                prompt: ex.prompt,
                ...(ex.options !== undefined ? { options: ex.options } : {}),
                ...(ex.chips !== undefined ? { chips: ex.chips } : {}),
                correctAnswer: ex.correctAnswer,
                hint: ex.hint,
                explanationDetailed: ex.explanationDetailed,
                explanationConcise: ex.explanationConcise,
              })),
            })),
          }
        : {}),
      ...(dto.data.learningProgress
        ? {
            learningProgress: dto.data.learningProgress.map((prog) => ({
              id: prog.id,
              accountId: prog.accountId,
              createdAt: prog.createdAt,
              updatedAt: prog.updatedAt,
              ...(prog.deletedAt !== undefined ? { deletedAt: prog.deletedAt } : {}),
              revision: prog.revision,
              topicId: prog.topicId,
              subjectId: prog.subjectId,
              masteryLevel: prog.masteryLevel,
              completedLessonsCount: prog.completedLessonsCount,
              firstTryAccuracyPercent: prog.firstTryAccuracyPercent,
              ...(prog.lastCompletedAt !== undefined
                ? { lastCompletedAt: prog.lastCompletedAt }
                : {}),
            })),
          }
        : {}),
      ...(dto.data.taxonomy_aliases
        ? {
            taxonomy_aliases: dto.data.taxonomy_aliases.map((alias) => ({
              id: alias.id,
              accountId: alias.accountId,
              createdAt: alias.createdAt,
              updatedAt: alias.updatedAt,
              ...(alias.deletedAt !== undefined ? { deletedAt: alias.deletedAt } : {}),
              revision: alias.revision,
              dimension: alias.dimension,
              aliasKey: alias.aliasKey,
              canonicalKey: alias.canonicalKey,
              displayLabel: alias.displayLabel,
            })),
          }
        : {}),
      ...(dto.data.appearance
        ? { appearance: toCoreAppearance(dto.data.appearance) }
        : {}),
    },
  };
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.readAsText(file, 'utf-8');
  });
}

function formatProfileAction(action: 'create' | 'update' | 'skip'): string {
  if (action === 'create') {
    return 'Criar novo perfil';
  }
  if (action === 'update') {
    return 'Atualizar perfil atual';
  }
  return 'Sem alteração';
}

export function DataBackupSettingsPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: DataBackupSettingsPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;
  const appearance = useAppearanceStore((state) => state.preferences);
  const updateAppearance = useAppearanceStore((state) => state.updatePreferences);

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<BackupImportPreview | null>(null);

  async function handleExportJson() {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const envelope = await createLocalBackupEnvelope(storage, accountId, appearance);
      const filename = buildDatedFilename('guara-backup', 'json');
      triggerBrowserDownload(
        filename,
        JSON.stringify(envelope, null, 2),
        'application/json;charset=utf-8',
      );
      setStatusMessage(
        `Backup JSON gerado (${envelope.data.examProfiles.length} concursos, ${envelope.data.sessionLogs.length} sessões e ${envelope.data.xpEvents.length} registros de XP).`,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível exportar o backup JSON.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleExportCsv() {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const { csv, count } = await buildStudyHistoryCsv(storage, accountId);
      const filename = buildDatedFilename('guara-historico', 'csv');
      triggerBrowserDownload(filename, csv, 'text/csv;charset=utf-8');
      setStatusMessage(`Histórico CSV gerado com ${count} sessões.`);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível exportar o arquivo CSV.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) {
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);
    setPreview(null);

    if (file.size > MAX_BACKUP_BYTES) {
      setErrorMessage('O arquivo excede o limite máximo permitido de 10 MB.');
      return;
    }

    setBusy(true);
    try {
      const rawText = await readFileAsText(file);
      const validated = parseAndValidateBackupJson(rawText, { maxBytes: MAX_BACKUP_BYTES });
      if (!validated.ok) {
        setErrorMessage(validated.error);
        return;
      }

      const envelope = toCoreEnvelope(validated.value);
      const existing = await collectBackupSnapshot(storage, accountId);
      const computedPreview = await computeBackupImportPreview(envelope, {
        profile: existing.profile,
        examProfiles: existing.examProfiles,
        sessionLogs: existing.sessionLogs,
        xpEvents: existing.xpEvents,
        ...(existing.studyBlocks ? { studyBlocks: existing.studyBlocks } : {}),
        ...(existing.questionAttempts ? { questionAttempts: existing.questionAttempts } : {}),
        ...(existing.questionReports ? { questionReports: existing.questionReports } : {}),
        ...(existing.flashcardDecks ? { flashcardDecks: existing.flashcardDecks } : {}),
        ...(existing.flashcards ? { flashcards: existing.flashcards } : {}),
        ...(existing.learningLessonCache
          ? { learningLessonCache: existing.learningLessonCache }
          : {}),
        ...(existing.learningProgress ? { learningProgress: existing.learningProgress } : {}),
        ...(existing.taxonomy_aliases ? { taxonomy_aliases: existing.taxonomy_aliases } : {}),
      });

      setPreview(computedPreview);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível validar o arquivo de backup.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyImport() {
    if (!preview) {
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await applyBackupImport(preview, storage, accountId, (importedAppearance) => {
        updateAppearance(importedAppearance, { suppressTransitions: true });
      });
      setStatusMessage(
        `Importação concluída: ${preview.totals.newItems} novos itens adicionados e ${preview.totals.duplicateItems} duplicados ignorados.`,
      );
      setPreview(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível aplicar a importação.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Sincronização e dados
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          Seus registros ficam salvos localmente neste navegador. Exporte cópias de segurança ou
          restaure um backup com conferência prévia.
        </p>
      </div>

      {errorMessage ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {statusMessage ? (
        <p role="status" aria-live="polite" className="text-sm font-medium text-success">
          {statusMessage}
        </p>
      ) : null}

      <section
        aria-labelledby="titulo-exportar-json"
        className="flex flex-col gap-3 border-b border-border pb-6"
      >
        <div className="flex flex-col gap-1">
          <h3
            id="titulo-exportar-json"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Exportar backup JSON
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Gera um arquivo estruturado com código de integridade SHA-256. Chaves, senhas e
            tokens nunca são incluídos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="default"
            size="md"
            disabled={busy}
            onClick={() => void handleExportJson()}
          >
            <Download className="size-4" aria-hidden="true" />
            Exportar backup JSON
          </Button>
        </div>
      </section>

      <section
        aria-labelledby="titulo-importar-json"
        className="flex flex-col gap-4 border-b border-border pb-6"
      >
        <div className="flex flex-col gap-1">
          <h3
            id="titulo-importar-json"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Importar backup JSON
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Arquivos passam por verificação estrita de formato, limite de 10 MB e integridade
            antes de qualquer gravação.
          </p>
        </div>

        <Field className="max-w-lg">
          <FieldLabel htmlFor="guara-backup-file">Selecionar arquivo de backup JSON</FieldLabel>
          <input
            id="guara-backup-file"
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(event) => void handleFileSelected(event)}
            className="block w-full cursor-pointer rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-secondary-foreground"
          />
          <FieldDescription>
            Você verá a prévia com itens novos e duplicados antes de confirmar.
          </FieldDescription>
        </Field>

        {preview ? (
          <div
            data-testid="backup-import-preview"
            className="flex flex-col gap-4 border-t border-border pt-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                Prévia da importação
              </span>
              <Badge variant="outline">
                {preview.totals.newItems} novos · {preview.totals.duplicateItems} duplicados
              </Badge>
            </div>

            <dl className="flex flex-col divide-y divide-border text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Perfil</dt>
                <dd className="font-medium text-foreground">
                  {formatProfileAction(preview.profile.action)}
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Concursos</dt>
                <dd className="font-mono tabular text-foreground">
                  <span data-testid="preview-exams-new">{preview.examProfiles.newItems}</span>{' '}
                  novos ·{' '}
                  <span data-testid="preview-exams-dup">
                    {preview.examProfiles.duplicateItems}
                  </span>{' '}
                  duplicados
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Sessões de estudo</dt>
                <dd className="font-mono tabular text-foreground">
                  <span data-testid="preview-sessions-new">{preview.sessionLogs.newItems}</span>{' '}
                  novas ·{' '}
                  <span data-testid="preview-sessions-dup">
                    {preview.sessionLogs.duplicateItems}
                  </span>{' '}
                  duplicadas
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Eventos de XP</dt>
                <dd className="font-mono tabular text-foreground">
                  <span data-testid="preview-xp-new">{preview.xpEvents.newItems}</span> novos ·{' '}
                  <span data-testid="preview-xp-dup">{preview.xpEvents.duplicateItems}</span>{' '}
                  duplicados
                </dd>
              </div>
              {preview.studyBlocks.newItems > 0 || preview.studyBlocks.duplicateItems > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Blocos do plano</dt>
                  <dd className="font-mono tabular text-foreground">
                    <span data-testid="preview-study-blocks-new">
                      {preview.studyBlocks.newItems}
                    </span>{' '}
                    novos ·{' '}
                    <span data-testid="preview-study-blocks-dup">
                      {preview.studyBlocks.duplicateItems}
                    </span>{' '}
                    duplicados
                  </dd>
                </div>
              ) : null}
              {preview.questionAttempts.newItems > 0 ||
              preview.questionAttempts.duplicateItems > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Tentativas de questões</dt>
                  <dd className="font-mono tabular text-foreground">
                    <span data-testid="preview-attempts-new">
                      {preview.questionAttempts.newItems}
                    </span>{' '}
                    novas ·{' '}
                    <span data-testid="preview-attempts-dup">
                      {preview.questionAttempts.duplicateItems}
                    </span>{' '}
                    duplicadas
                  </dd>
                </div>
              ) : null}
              {preview.questionReports.newItems > 0 ||
              preview.questionReports.duplicateItems > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Reportes de questões</dt>
                  <dd className="font-mono tabular text-foreground">
                    <span data-testid="preview-reports-new">
                      {preview.questionReports.newItems}
                    </span>{' '}
                    novos ·{' '}
                    <span data-testid="preview-reports-dup">
                      {preview.questionReports.duplicateItems}
                    </span>{' '}
                    duplicados
                  </dd>
                </div>
              ) : null}
              {preview.flashcardDecks.newItems > 0 ||
              preview.flashcardDecks.duplicateItems > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Baralhos de flashcards</dt>
                  <dd className="font-mono tabular text-foreground">
                    <span data-testid="preview-flashcard-decks-new">
                      {preview.flashcardDecks.newItems}
                    </span>{' '}
                    novos ·{' '}
                    <span data-testid="preview-flashcard-decks-dup">
                      {preview.flashcardDecks.duplicateItems}
                    </span>{' '}
                    duplicados
                  </dd>
                </div>
              ) : null}
              {preview.flashcards.newItems > 0 || preview.flashcards.duplicateItems > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Flashcards</dt>
                  <dd className="font-mono tabular text-foreground">
                    <span data-testid="preview-flashcards-new">
                      {preview.flashcards.newItems}
                    </span>{' '}
                    novos ·{' '}
                    <span data-testid="preview-flashcards-dup">
                      {preview.flashcards.duplicateItems}
                    </span>{' '}
                    duplicados
                  </dd>
                </div>
              ) : null}
              {preview.taxonomy_aliases.newItems > 0 ||
              preview.taxonomy_aliases.duplicateItems > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted-foreground">Equivalências de taxonomia</dt>
                  <dd className="font-mono tabular text-foreground">
                    <span data-testid="preview-taxonomy-aliases-new">
                      {preview.taxonomy_aliases.newItems}
                    </span>{' '}
                    novas ·{' '}
                    <span data-testid="preview-taxonomy-aliases-dup">
                      {preview.taxonomy_aliases.duplicateItems}
                    </span>{' '}
                    duplicadas
                  </dd>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-muted-foreground">Aparência</dt>
                <dd className="font-medium text-foreground">
                  {preview.appearance.action === 'apply' ? 'Aplicar preferências' : 'Sem alteração'}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="md"
                disabled={busy}
                onClick={() => void handleApplyImport()}
              >
                <Upload className="size-4" aria-hidden="true" />
                Aplicar importação
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="md"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                Cancelar prévia
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <section
        aria-labelledby="titulo-exportar-csv"
        className="flex flex-col gap-3 border-b border-border pb-6"
      >
        <div className="flex flex-col gap-1">
          <h3
            id="titulo-exportar-csv"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Exportar histórico em CSV
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Baixe suas sessões em formato de planilha com proteção automática contra fórmulas
            perigosas.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={() => void handleExportCsv()}
          >
            <FileSpreadsheet className="size-4" aria-hidden="true" />
            Exportar CSV
          </Button>
        </div>
      </section>

      <section aria-labelledby="titulo-zona-perigo" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3
            id="titulo-zona-perigo"
            className="font-display text-lg font-bold tracking-tight text-destructive"
          >
            Apagar dados locais
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Remove concursos, sessões, preferências e cache deste navegador de forma irreversível.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/conta/excluir"
            className={cn(
              buttonVariants({ variant: 'outline', size: 'md' }),
              'text-destructive',
            )}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Apagar dados locais
          </Link>
        </div>
      </section>
    </div>
  );
}

export default DataBackupSettingsPage;

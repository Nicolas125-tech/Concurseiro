import { Link } from '@tanstack/react-router';
import { Archive, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  EXAM_CATEGORIES,
  EXAM_LEVEL_OPTIONS,
  QUESTION_FORMAT_OPTIONS,
  getExamLevelLabel,
  getQuestionFormatLabel,
  resolveFinalSprintStatus,
  type ExamLevelOption,
  type ExamProfileRecord,
  type QuestionFormatOption,
} from '@guara/core';
import type { StoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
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
  ToggleGroup,
  ToggleGroupItem,
  buttonVariants,
  cn,
} from '@guara/design-system';
import { ExamProfileSettingsSchema } from '@guara/shared-schemas';
import {
  fetchFinalSprintManualEnabled,
  finalSprintQueryKeys,
  updateFinalSprintManualEnabled,
} from '../../lib/final-sprint-client';
import {
  listExamProfiles,
  queryClient,
  saveExamProfile,
  setExamProfileArchived,
  storageAdapter,
} from '../../lib/storage-client';
import {
  createSyllabusExamProfile,
  deleteSyllabusExamProfile,
  invalidateSyllabusQueries,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { FinalSprintBadge } from '../questions-session/FinalSprintBadge';
import { ExamFormDialog } from '../syllabus/ExamFormDialog';
import type { UpsertExamProfileInput } from '@guara/core';

export interface ExamProfileSettingsPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
}

interface FormState {
  readonly name: string;
  readonly category: string;
  readonly questionFormat: QuestionFormatOption;
  readonly targetExam: string;
  readonly level: ExamLevelOption;
  readonly board: string;
  readonly examDate: string;
  readonly aiGuidelines: string;
  readonly radarArea: string;
  readonly radarKeywordsText: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  category: 'Administrativa',
  questionFormat: 'auto',
  targetExam: '',
  level: 'superior',
  board: '',
  examDate: '',
  aiGuidelines: '',
  radarArea: '',
  radarKeywordsText: '',
};

function parseKeywords(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function ExamProfileSettingsPage({
  storage = storageAdapter,
  accountId: accountIdProp,
}: ExamProfileSettingsPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const accountId = accountIdProp ?? storeAccountId;

  const [exams, setExams] = useState<readonly ExamProfileRecord[]>([]);
  const [sprintManualById, setSprintManualById] = useState<Readonly<Record<string, boolean>>>({});
  const [togglingSprintId, setTogglingSprintId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ExamProfileRecord | null>(null);
  const [quickDialogOpen, setQuickDialogOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void listExamProfiles(storage, accountId)
      .then(async (rows) => {
        const entries = await Promise.all(
          rows.map(
            async (exam) =>
              [exam.id, await fetchFinalSprintManualEnabled(exam.id, storage, accountId)] as const,
          ),
        );
        if (active) {
          setExams(rows);
          setSprintManualById(Object.fromEntries(entries));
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
  }, [accountId, storage]);

  function updateField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errorMessage) {
      setErrorMessage(null);
    }
  }

  function startEdit(exam: ExamProfileRecord) {
    setEditingId(exam.id);
    setErrorMessage(null);
    setStatusMessage(null);
    setForm({
      name: exam.name,
      category: exam.category,
      questionFormat: exam.questionFormat,
      targetExam: exam.targetExam,
      level: exam.level,
      board: exam.board ?? '',
      examDate: exam.examDate ?? '',
      aiGuidelines: exam.aiGuidelines,
      radarArea: exam.radarArea,
      radarKeywordsText: exam.radarKeywords.join(', '),
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setErrorMessage(null);
  }

  async function refreshList() {
    const rows = await listExamProfiles(storage, accountId);
    const entries = await Promise.all(
      rows.map(
        async (exam) =>
          [exam.id, await fetchFinalSprintManualEnabled(exam.id, storage, accountId)] as const,
      ),
    );
    setExams(rows);
    setSprintManualById(Object.fromEntries(entries));
    await invalidateSyllabusQueries(accountId, queryClient);
  }

  async function handleToggleFinalSprint(examId: string, nextEnabled: boolean) {
    setTogglingSprintId(examId);
    setErrorMessage(null);
    try {
      await updateFinalSprintManualEnabled({
        examProfileId: examId,
        enabled: nextEnabled,
        storage,
        accountId,
      });
      setSprintManualById((prev) => ({ ...prev, [examId]: nextEnabled }));
      await queryClient.invalidateQueries({
        queryKey: finalSprintQueryKeys.all(accountId),
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível atualizar a preferência de Reta Final.',
      );
    } finally {
      setTogglingSprintId(null);
    }
  }

  async function handleQuickCreate(input: UpsertExamProfileInput) {
    setSaving(true);
    try {
      await createSyllabusExamProfile(input, storage, accountId);
      await refreshList();
      setStatusMessage('Concurso criado neste dispositivo.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);

    const keywords = parseKeywords(form.radarKeywordsText);
    const trimmedDate = form.examDate.trim();
    const validation = ExamProfileSettingsSchema.safeParse({
      name: form.name,
      category: form.category,
      questionFormat: form.questionFormat,
      targetExam: form.targetExam,
      level: form.level,
      aiGuidelines: form.aiGuidelines,
      radarArea: form.radarArea,
      radarKeywords: keywords,
      ...(form.board.trim() ? { board: form.board.trim() } : {}),
      ...(trimmedDate ? { examDate: trimmedDate } : { examDate: null }),
    });

    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Revise os campos do concurso antes de salvar.',
      );
      return;
    }

    setSaving(true);
    try {
      await saveExamProfile(
        {
          ...(editingId ? { id: editingId } : {}),
          name: validation.data.name,
          category: validation.data.category,
          questionFormat: validation.data.questionFormat,
          targetExam: validation.data.targetExam,
          level: validation.data.level,
          aiGuidelines: validation.data.aiGuidelines,
          radarArea: validation.data.radarArea,
          radarKeywords: validation.data.radarKeywords,
          ...(validation.data.board ? { board: validation.data.board } : {}),
          examDate: validation.data.examDate ?? null,
        },
        storage,
        accountId,
      );
      await refreshList();
      setStatusMessage(
        editingId
          ? 'Concurso atualizado neste dispositivo.'
          : 'Concurso salvo neste dispositivo.',
      );
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível salvar o concurso.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleArchive(exam: ExamProfileRecord) {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const nextArchived = exam.status !== 'archived';
      await setExamProfileArchived(exam.id, nextArchived, storage, accountId);
      await refreshList();
      setStatusMessage(nextArchived ? 'Concurso arquivado.' : 'Concurso reativado.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível atualizar o status do concurso.',
      );
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) {
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await deleteSyllabusExamProfile(pendingDelete.id, storage, accountId);
      if (editingId === pendingDelete.id) {
        cancelEdit();
      }
      useUiStore.getState().setActiveExamProfileId(result.nextActiveExamProfileId);
      setPendingDelete(null);
      await refreshList();
      setStatusMessage('Concurso excluído deste dispositivo.');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível excluir o concurso.',
      );
      setPendingDelete(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
            Concursos e metas
          </h2>
          <p className="prose-measure text-sm text-muted-foreground">
            Configure o perfil da prova, formato padrão de questões e palavras-chave do radar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setQuickDialogOpen(true)}
          >
            Cadastro rápido
          </Button>
          <Link
            to="/inicio-guiado/concurso"
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            Refazer configuração inicial
          </Link>
        </div>
      </div>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="flex flex-col gap-5 border-b border-border pb-6"
      >
        <h3 className="font-display text-lg font-bold tracking-tight text-foreground">
          {editingId ? 'Editar concurso' : 'Perfil da prova'}
        </h3>

        <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field invalid={Boolean(errorMessage && form.name.trim().length === 0)}>
            <FieldLabel htmlFor="guara-exam-name">Nome do concurso</FieldLabel>
            <Input
              id="guara-exam-name"
              value={form.name}
              disabled={saving}
              placeholder="Ex.: Receita Federal 2027"
              aria-invalid={errorMessage && form.name.trim().length === 0 ? true : undefined}
              onChange={(event) => updateField('name', event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-exam-category">Categoria ou tipo de prova</FieldLabel>
            <select
              id="guara-exam-category"
              value={form.category}
              disabled={saving}
              onChange={(event) => updateField('category', event.target.value)}
              className="guara-native-select min-h-11 w-full px-3 text-sm font-medium"
            >
              {EXAM_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-exam-target">Exame ou instituição alvo</FieldLabel>
            <Input
              id="guara-exam-target"
              value={form.targetExam}
              disabled={saving}
              placeholder="Ex.: Auditor-Fiscal da Receita Federal"
              onChange={(event) => updateField('targetExam', event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-exam-board">Banca padrão (opcional)</FieldLabel>
            <Input
              id="guara-exam-board"
              value={form.board}
              disabled={saving}
              placeholder="Ex.: Cebraspe, FGV, FCC"
              onChange={(event) => updateField('board', event.target.value)}
            />
          </Field>

          <Field className="sm:col-span-2">
            <FieldLabel id="label-exam-format">Formato padrão de questões</FieldLabel>
            <ToggleGroup
              aria-labelledby="label-exam-format"
              value={[form.questionFormat]}
              onValueChange={(values) => {
                const next = values[0];
                if (next && QUESTION_FORMAT_OPTIONS.some((opt) => opt.value === next)) {
                  updateField('questionFormat', next as QuestionFormatOption);
                }
              }}
              className="flex-wrap"
            >
              {QUESTION_FORMAT_OPTIONS.map((option) => (
                <ToggleGroupItem key={option.value} value={option.value}>
                  {option.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>

          <Field>
            <FieldLabel id="label-exam-level">Nível</FieldLabel>
            <ToggleGroup
              aria-labelledby="label-exam-level"
              value={[form.level]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === 'medio' || next === 'superior') {
                  updateField('level', next);
                }
              }}
            >
              {EXAM_LEVEL_OPTIONS.map((option) => (
                <ToggleGroupItem key={option.value} value={option.value}>
                  {option.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-exam-date">Data prevista da prova</FieldLabel>
            <Input
              id="guara-exam-date"
              type="date"
              value={form.examDate}
              disabled={saving}
              onChange={(event) => updateField('examDate', event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-exam-radar-area">Área do radar</FieldLabel>
            <Input
              id="guara-exam-radar-area"
              value={form.radarArea}
              disabled={saving}
              placeholder="Ex.: Fiscal e Tributária"
              onChange={(event) => updateField('radarArea', event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="guara-exam-radar-keywords">Palavras-chave do radar</FieldLabel>
            <Input
              id="guara-exam-radar-keywords"
              value={form.radarKeywordsText}
              disabled={saving}
              placeholder="Ex.: auditor, receita, tributos"
              onChange={(event) => updateField('radarKeywordsText', event.target.value)}
            />
            <FieldDescription>Separe por vírgula.</FieldDescription>
          </Field>

          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="guara-exam-guidelines">Orientações para IA</FieldLabel>
            <textarea
              id="guara-exam-guidelines"
              rows={3}
              value={form.aiGuidelines}
              disabled={saving}
              placeholder="Ex.: Priorizar letra da lei, jurisprudência recente e explicações objetivas."
              onChange={(event) => updateField('aiGuidelines', event.target.value)}
              className="min-h-24 w-full rounded-md border border-input bg-card px-3.5 py-2 text-base text-foreground placeholder:text-muted-foreground sm:text-sm"
            />
          </Field>
        </FieldGroup>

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

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="default" size="md" disabled={saving}>
            {saving
              ? 'Salvando…'
              : editingId
                ? 'Salvar alterações'
                : 'Salvar concurso'}
          </Button>
          {editingId ? (
            <Button type="button" variant="ghost" size="md" onClick={cancelEdit}>
              Cancelar edição
            </Button>
          ) : null}
        </div>
      </form>

      <section aria-labelledby="titulo-lista-concursos" className="flex flex-col gap-3">
        <h3
          id="titulo-lista-concursos"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          Meus concursos locais
        </h3>

        {loading ? (
          <p role="status" className="text-sm text-muted-foreground">
            Carregando concursos…
          </p>
        ) : exams.length === 0 ? (
          <p className="prose-measure text-sm text-muted-foreground">
            Nenhum concurso cadastrado ainda. Use o formulário acima para adicionar seu primeiro
            objetivo de estudo.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {exams.map((exam) => (
              <li
                key={exam.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{exam.name}</span>
                    <Badge variant={exam.status === 'archived' ? 'secondary' : 'success'}>
                      {exam.status === 'archived' ? 'Arquivado' : 'Ativo'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {exam.category} · {getQuestionFormatLabel(exam.questionFormat)} ·{' '}
                    {getExamLevelLabel(exam.level)}
                    {exam.targetExam ? ` · ${exam.targetExam}` : ''}
                    {exam.board ? ` · Banca: ${exam.board}` : ''}
                  </p>
                  {exam.radarKeywords.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Radar: {exam.radarKeywords.join(', ')}
                    </p>
                  ) : null}
                  {exam.status === 'active' ? (
                    <FinalSprintBadge
                      status={resolveFinalSprintStatus(
                        exam.examDate,
                        new Date().toISOString(),
                        sprintManualById[exam.id] ?? false,
                        exam.status,
                      )}
                      showManualToggle
                      manualEnabled={sprintManualById[exam.id] ?? false}
                      busy={togglingSprintId === exam.id}
                      onToggleManual={(next) => void handleToggleFinalSprint(exam.id, next)}
                      className="pt-1"
                    />
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => startEdit(exam)}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                    Editar
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleToggleArchive(exam)}
                  >
                    <Archive className="size-3.5" aria-hidden="true" />
                    {exam.status === 'archived' ? 'Reativar' : 'Arquivar'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPendingDelete(exam)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Excluir
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ExamFormDialog
        open={quickDialogOpen}
        editingExam={null}
        busy={saving}
        onOpenChange={setQuickDialogOpen}
        onSave={handleQuickCreate}
      />

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDelete(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excluir concurso local</DialogTitle>
            <DialogDescription>
              Confirma a exclusão de <strong>{pendingDelete?.name}</strong>? Essa ação remove o
              registro da sua lista local.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}>
              Cancelar
            </DialogClose>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => void handleConfirmDelete()}
            >
              Confirmar exclusão
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default ExamProfileSettingsPage;

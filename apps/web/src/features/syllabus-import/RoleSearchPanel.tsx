import { Link } from '@tanstack/react-router';
import { AlertCircle, Loader2, Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ExamProfile, SyllabusImportDraft } from '@guara/core';
import {
  Button,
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
import { RoleSearchFormSchema } from '@guara/shared-schemas';
import {
  buildDiffFromCatalog,
  searchSyllabusByRoleWithAi,
  type AiRouterExecutor,
  type SyllabusCatalogSnapshot,
} from '../../lib/syllabus-import-client';

export interface RoleSearchPanelProps {
  readonly accountId: string;
  readonly targetExam: ExamProfile;
  readonly catalog: SyllabusCatalogSnapshot;
  readonly aiRouter: AiRouterExecutor;
  readonly onDraftReady: (draft: SyllabusImportDraft, notice: string | null) => void;
}

export function RoleSearchPanel({
  accountId,
  targetExam,
  catalog,
  aiRouter,
  onDraftReady,
}: RoleSearchPanelProps) {
  const [role, setRole] = useState('');
  const [agency, setAgency] = useState('');
  const [board, setBoard] = useState(targetExam.board ?? '');
  const [level, setLevel] = useState<'medio' | 'superior'>(targetExam.level);
  const [area, setArea] = useState(targetExam.category);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInvalidField(null);
    setOfflineNotice(null);

    const parsed = RoleSearchFormSchema.safeParse({
      role,
      ...(agency.trim() ? { agency } : {}),
      ...(board.trim() ? { board } : {}),
      level,
      ...(area.trim() ? { area } : {}),
    });

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setInvalidField(typeof firstIssue?.path[0] === 'string' ? firstIssue.path[0] : 'role');
      setErrorMessage(
        firstIssue?.message ?? 'Revise os dados do cargo antes de gerar a sugestão.',
      );
      return;
    }

    setBusy(true);
    try {
      const result = await searchSyllabusByRoleWithAi({
        aiRouter,
        query: {
          role: parsed.data.role,
          level: parsed.data.level,
          ...(parsed.data.agency ? { agency: parsed.data.agency } : {}),
          ...(parsed.data.board ? { board: parsed.data.board } : {}),
          ...(parsed.data.area ? { area: parsed.data.area } : {}),
        },
      });

      if (!result.ok) {
        if (result.code === 'NO_AVAILABLE_PROVIDER' || result.code === 'OFFLINE') {
          setOfflineNotice(
            'Nenhum provedor de IA está disponível agora. Conecte um provedor em Configurações para gerar sugestões ou importe o PDF do edital.',
          );
          return;
        }
        setErrorMessage(result.message);
        return;
      }

      const diffSubjects = buildDiffFromCatalog({
        accountId,
        targetExamProfileId: targetExam.id,
        draftSubjects: result.subjects,
        catalog,
      });

      onDraftReady(
        {
          targetExamProfileId: targetExam.id,
          source: 'role_search_ai',
          subjects: diffSubjects,
        },
        'Sugestão gerada com IA. Confira cada matéria e tópico com o edital oficial antes de salvar.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
      className="flex min-w-0 max-w-2xl flex-col gap-5"
    >
      <p className="prose-measure text-sm text-muted-foreground">
        Informe o cargo e a banca para montar uma proposta inicial de matérias e tópicos. Tudo
        passa pela revisão obrigatória antes de gravar no seu edital.
      </p>

      <FieldGroup>
        <Field invalid={invalidField === 'role'}>
          <FieldLabel htmlFor="role-search-role">Cargo desejado</FieldLabel>
          <Input
            id="role-search-role"
            value={role}
            disabled={busy}
            placeholder="Ex.: Analista Judiciário — Área Administrativa"
            aria-invalid={invalidField === 'role' ? true : undefined}
            aria-describedby={invalidField === 'role' ? 'role-search-error' : undefined}
            onChange={(event) => {
              setRole(event.target.value);
              if (errorMessage) {
                setErrorMessage(null);
                setInvalidField(null);
              }
            }}
          />
        </Field>

        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <Field invalid={invalidField === 'agency'}>
            <FieldLabel htmlFor="role-search-agency">Órgão (opcional)</FieldLabel>
            <Input
              id="role-search-agency"
              value={agency}
              disabled={busy}
              placeholder="Ex.: TRF 4ª Região"
              aria-invalid={invalidField === 'agency' ? true : undefined}
              onChange={(event) => setAgency(event.target.value)}
            />
          </Field>

          <Field invalid={invalidField === 'board'}>
            <FieldLabel htmlFor="role-search-board">Banca (opcional)</FieldLabel>
            <Input
              id="role-search-board"
              value={board}
              disabled={busy}
              placeholder="Ex.: FCC, Cebraspe, FGV"
              aria-invalid={invalidField === 'board' ? true : undefined}
              onChange={(event) => setBoard(event.target.value)}
            />
          </Field>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel id="role-search-level-label">Nível</FieldLabel>
            <ToggleGroup
              aria-labelledby="role-search-level-label"
              value={[level]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === 'medio' || next === 'superior') {
                  setLevel(next);
                }
              }}
            >
              <ToggleGroupItem value="medio">Médio</ToggleGroupItem>
              <ToggleGroupItem value="superior">Superior</ToggleGroupItem>
            </ToggleGroup>
          </Field>

          <Field invalid={invalidField === 'area'}>
            <FieldLabel htmlFor="role-search-area">Área (opcional)</FieldLabel>
            <Input
              id="role-search-area"
              value={area}
              disabled={busy}
              placeholder="Ex.: Tribunais, Fiscal, Policial"
              aria-invalid={invalidField === 'area' ? true : undefined}
              onChange={(event) => setArea(event.target.value)}
            />
            <FieldDescription>Ajuda a calibrar as disciplinas sugeridas.</FieldDescription>
          </Field>
        </div>
      </FieldGroup>

      {errorMessage ? (
        <p id="role-search-error" role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {offlineNotice ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-start gap-3 border-l-2 border-warning-border bg-warning-soft px-4 py-3 text-sm text-foreground"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <p className="prose-measure">{offlineNotice}</p>
          </div>
          <Link
            to="/config/ia"
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
          >
            Configurar IA
          </Link>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button type="submit" variant="default" size="md" disabled={busy}>
          {busy ? (
            <Loader2 data-icon="inline-start" className="size-4" aria-hidden="true" />
          ) : (
            <Sparkles data-icon="inline-start" className="size-4" aria-hidden="true" />
          )}
          {busy ? 'Gerando sugestão…' : 'Gerar sugestão de edital'}
        </Button>
      </div>
    </form>
  );
}

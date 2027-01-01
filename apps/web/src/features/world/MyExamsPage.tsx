import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  classifyAndSortExams,
  formatExamDatePtBr,
  getExamStatusLabel,
  type ExamCountdownKind,
  type ExamProfile,
  type RankedExam,
} from '@guara/core';
import type { ClockPort, StoragePort } from '@guara/core/ports';
import { Badge, Button, GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import { storageAdapter } from '../../lib/storage-client';
import {
  activateExamProfile,
  fetchActiveExamProfiles,
  invalidateSyllabusQueries,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { WorldTabsLayout } from './WorldTabsLayout';

const SYSTEM_CLOCK: ClockPort = {
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
};

export interface MyExamsPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
}

function getStatusBadgeVariant(kind: ExamCountdownKind): 'default' | 'secondary' | 'warning' {
  switch (kind) {
    case 'final_sprint':
    case 'today':
      return 'warning';
    case 'upcoming':
      return 'default';
    case 'past':
    case 'undated':
    case 'archived':
      return 'secondary';
  }
}

function buildSubtitle(visibleCount: number, finalSprintCount: number, archivedCount: number): string {
  if (visibleCount === 0 && archivedCount === 0) {
    return 'Acompanhe datas, bancas e contagem regressiva das suas provas.';
  }
  if (visibleCount === 0) {
    return archivedCount === 1 ? '1 prova arquivada.' : `${archivedCount} provas arquivadas.`;
  }
  const base = visibleCount === 1 ? '1 prova acompanhada' : `${visibleCount} provas acompanhadas`;
  if (finalSprintCount > 0) {
    return `${base} · ${finalSprintCount} em reta final`;
  }
  return base;
}

interface ExamRowProps {
  readonly entry: RankedExam<ExamProfile>;
  readonly opening: boolean;
  readonly onOpenInSyllabus: (examId: string) => void;
}

function ExamRow({ entry, opening, onOpenInSyllabus }: ExamRowProps) {
  const { exam, countdown } = entry;
  const isFinalSprint = countdown.kind === 'final_sprint' || countdown.kind === 'today';
  const isMutedCountdown =
    countdown.kind === 'past' || countdown.kind === 'undated' || countdown.kind === 'archived';
  const isArchived = countdown.kind === 'archived';
  const formattedDate = formatExamDatePtBr(exam.examDate);

  return (
    <li
      data-testid={`my-exam-row-${exam.id}`}
      className="flex min-w-0 flex-col gap-3 border-b border-border py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words text-base font-semibold text-foreground">
            {exam.name}
          </span>
          <Badge variant={getStatusBadgeVariant(countdown.kind)}>
            {getExamStatusLabel(countdown.kind)}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {exam.board ? <span>{exam.board} · </span> : null}
          <span className="tabular-nums">{formattedDate}</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:shrink-0 sm:justify-end">
        <span
          data-testid={`exam-countdown-${exam.id}`}
          className={cn(
            'inline-flex items-center whitespace-nowrap font-mono text-sm font-semibold tabular-nums',
            isFinalSprint
              ? 'rounded-md border border-warning-border bg-warning-soft px-2.5 py-0.5 text-warning'
              : isMutedCountdown
                ? 'text-muted-foreground'
                : 'text-foreground',
          )}
        >
          {countdown.label}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {!isArchived ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={opening}
              onClick={() => onOpenInSyllabus(exam.id)}
            >
              Abrir no Edital
            </Button>
          ) : null}
          <Link
            to="/config/concursos"
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
          >
            Editar em Concursos
          </Link>
        </div>
      </div>
    </li>
  );
}

export function MyExamsPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_CLOCK,
}: MyExamsPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const setActiveExamProfileId = useUiStore((state) => state.setActiveExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const [archivedOpen, setArchivedOpen] = useState(false);
  const [openingExamId, setOpeningExamId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: exams = [], isLoading, isError } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });

  const todayIso = clock.nowIso();
  const { visibleExams, archivedExams, finalSprintCount } = useMemo(() => {
    const ranked = classifyAndSortExams(exams, todayIso);
    const visible: RankedExam<ExamProfile>[] = [];
    const archived: RankedExam<ExamProfile>[] = [];
    let finalSprint = 0;

    for (const entry of ranked) {
      if (entry.countdown.kind === 'archived') {
        archived.push(entry);
      } else {
        visible.push(entry);
        if (entry.countdown.kind === 'final_sprint' || entry.countdown.kind === 'today') {
          finalSprint += 1;
        }
      }
    }

    return {
      visibleExams: visible,
      archivedExams: archived,
      finalSprintCount: finalSprint,
    };
  }, [exams, todayIso]);

  async function handleOpenInSyllabus(examId: string) {
    setActionError(null);
    setOpeningExamId(examId);
    try {
      await activateExamProfile(examId, storage, accountId);
      setActiveExamProfileId(examId);
      queryClient.setQueryData(syllabusQueryKeys.activeExamId(accountId), examId);
      await invalidateSyllabusQueries(accountId, queryClient);
      await navigate({ to: '/edital' });
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Não foi possível ativar este concurso no Edital.',
      );
    } finally {
      setOpeningExamId(null);
    }
  }

  const subtitle = isLoading
    ? undefined
    : buildSubtitle(visibleExams.length, finalSprintCount, archivedExams.length);

  return (
    <WorldTabsLayout activeTab="my-exams" subtitle={subtitle}>
      <div className="flex min-w-0 flex-col gap-6">
        {actionError ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {actionError}
          </p>
        ) : null}

        {isLoading ? (
          <p role="status" className="py-8 text-sm text-muted-foreground">
            Carregando provas…
          </p>
        ) : isError ? (
          <p role="alert" className="py-8 text-sm font-medium text-destructive">
            Não foi possível carregar suas provas neste dispositivo.
          </p>
        ) : visibleExams.length === 0 && archivedExams.length === 0 ? (
          <div className="flex flex-col items-center gap-5 py-10 text-center">
            <GuaraMascot
              state="empty"
              alt="Lobo-guará em repouso aguardando o cadastro de provas."
              size="md"
            />
            <div className="flex flex-col gap-2">
              <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
                Nenhuma prova cadastrada
              </h2>
              <p className="prose-measure text-sm text-muted-foreground">
                Cadastre sua próxima prova para acompanhar data, banca e contagem regressiva em um
                só lugar.
              </p>
            </div>
            <Link
              to="/config/concursos"
              className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
            >
              Cadastrar minha prova
            </Link>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-6">
            {visibleExams.length > 0 ? (
              <ul
                aria-label="Provas acompanhadas"
                className="flex min-w-0 flex-col border-t border-border"
              >
                {visibleExams.map((entry) => (
                  <ExamRow
                    key={entry.exam.id}
                    entry={entry}
                    opening={openingExamId === entry.exam.id}
                    onOpenInSyllabus={(id) => void handleOpenInSyllabus(id)}
                  />
                ))}
              </ul>
            ) : (
              <div className="flex flex-col items-start gap-3 border-t border-border py-6">
                <p className="text-sm text-muted-foreground">
                  Nenhuma prova ativa no momento.
                </p>
                <Link
                  to="/config/concursos"
                  className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
                >
                  Cadastrar minha prova
                </Link>
              </div>
            )}

            {archivedExams.length > 0 ? (
              <section className="flex min-w-0 flex-col gap-2">
                <button
                  type="button"
                  aria-expanded={archivedOpen}
                  aria-controls="world-archived-exams-list"
                  onClick={() => setArchivedOpen((prev) => !prev)}
                  className="guara-pressable inline-flex min-h-9 w-fit cursor-pointer items-center gap-2 rounded-md px-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'size-4 transition-transform duration-150',
                      archivedOpen ? 'rotate-180' : 'rotate-0',
                    )}
                  />
                  <span>Provas arquivadas ({archivedExams.length})</span>
                </button>

                {archivedOpen ? (
                  <ul
                    id="world-archived-exams-list"
                    aria-label="Provas arquivadas"
                    className="flex min-w-0 flex-col border-t border-border"
                  >
                    {archivedExams.map((entry) => (
                      <ExamRow
                        key={entry.exam.id}
                        entry={entry}
                        opening={false}
                        onOpenInSyllabus={(id) => void handleOpenInSyllabus(id)}
                      />
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}
          </div>
        )}
      </div>
    </WorldTabsLayout>
  );
}

export default MyExamsPage;

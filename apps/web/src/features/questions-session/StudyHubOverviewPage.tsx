import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, BookOpenCheck, ClipboardList, GraduationCap, MessageSquareText } from 'lucide-react';
import { useMemo } from 'react';
import { resolveFinalSprintStatus } from '@guara/core';
import type { ClockPort, StoragePort } from '@guara/core/ports';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';
import {
  fetchFinalSprintManualEnabled,
  finalSprintQueryKeys,
} from '../../lib/final-sprint-client';
import { SYSTEM_QUESTION_SESSION_CLOCK } from '../../lib/question-session-client';
import { storageAdapter } from '../../lib/storage-client';
import {
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { FinalSprintBadge } from './FinalSprintBadge';

export interface StudyHubOverviewPageProps {
  readonly storage?: StoragePort;
  readonly accountId?: string;
  readonly clock?: ClockPort;
}

const STUDY_DESTINATIONS = [
  {
    to: '/estudar/aprender',
    title: 'Aprender',
    description: 'Micro-lições diretas por matéria para consolidar a teoria antes da prática.',
    icon: GraduationCap,
  },
  {
    to: '/estudar/questoes',
    title: 'Questões',
    description: 'Sessões ponderadas e modo reforço em ambiente focado com material ao lado.',
    icon: BookOpenCheck,
  },
  {
    to: '/estudar/simulado',
    title: 'Simulado',
    description: 'Provas cronometradas com correção no formato escolhido e boletim detalhado.',
    icon: ClipboardList,
  },
  {
    to: '/estudar/sala-de-aula',
    title: 'Sala de Aula',
    description: 'Explicação ativa para identificar pontos que ainda pedem revisão.',
    icon: MessageSquareText,
  },
] as const;

export function StudyHubOverviewPage({
  storage = storageAdapter,
  accountId: accountIdProp,
  clock = SYSTEM_QUESTION_SESSION_CLOCK,
}: StudyHubOverviewPageProps) {
  const storeAccountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const accountId = accountIdProp ?? storeAccountId;

  const { data: profiles = [], isLoading } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });
  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeExamId = resolveEffectiveActiveExamId(profiles, storedExamId, storeActiveExamId);
  const activeExam = profiles.find((item) => item.id === activeExamId) ?? null;

  const { data: finalSprintManual = false } = useQuery({
    queryKey: finalSprintQueryKeys.manual(accountId, activeExamId),
    queryFn: () => fetchFinalSprintManualEnabled(activeExamId!, storage, accountId),
    enabled: Boolean(activeExamId),
  });

  const finalSprintStatus = useMemo(
    () =>
      activeExam
        ? resolveFinalSprintStatus(
            activeExam.examDate,
            clock.nowIso(),
            finalSprintManual,
            activeExam.status,
          )
        : null,
    [activeExam, clock, finalSprintManual],
  );

  return (
    <div className="guara-page flex min-w-0 flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-3xl font-bold tracking-tight text-foreground">
              Estudar
            </h1>
            {finalSprintStatus ? <FinalSprintBadge status={finalSprintStatus} /> : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {activeExam ? activeExam.name : 'Escolha como prefere avançar nos estudos hoje.'}
          </p>
        </div>
        {activeExam ? (
          <Link
            to="/estudar/questoes"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Resolver questões
          </Link>
        ) : null}
      </header>

      {isLoading ? (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          Carregando opções de estudo…
        </p>
      ) : !activeExam ? (
        <section
          data-testid="study-hub-empty"
          className="flex flex-col items-center gap-5 py-10 text-center"
        >
          <GuaraMascot
            state="empty"
            alt="Lobo-guará aguardando a seleção de um concurso ativo."
            size="md"
          />
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
              Defina um concurso ativo
            </h2>
            <p className="prose-measure text-sm text-muted-foreground">
              Configure seu concurso para direcionar questões, simulados e revisões para o seu edital.
            </p>
          </div>
          <Link
            to="/inicio-guiado/concurso"
            className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
          >
            Configurar concurso
          </Link>
        </section>
      ) : (
        <ul aria-label="Modos de estudo" className="flex flex-col border-t border-border">
          {STUDY_DESTINATIONS.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.to} className="border-b border-border">
                <Link
                  to={item.to}
                  className="guara-pressable flex min-w-0 items-center justify-between gap-4 py-5 transition-colors hover:bg-secondary/60 sm:px-2"
                >
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-foreground">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-display text-base font-bold text-foreground">
                        {item.title}
                      </span>
                      <span className="prose-measure text-sm text-muted-foreground">
                        {item.description}
                      </span>
                    </div>
                  </div>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default StudyHubOverviewPage;

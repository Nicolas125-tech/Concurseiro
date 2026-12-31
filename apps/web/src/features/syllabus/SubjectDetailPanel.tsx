import { Link } from '@tanstack/react-router';
import { ChevronRight, Plus } from 'lucide-react';
import {
  getWeightLabel,
  type MilestoneKey,
  type SubjectSnapshotItem,
  type TopicWeight,
} from '@guara/core';
import { Badge, Button, cn } from '@guara/design-system';
import { MilestoneCheckRow } from './MilestoneCheckRow';

export interface SubjectDetailPanelProps {
  readonly subjectItem: SubjectSnapshotItem;
  readonly showBackLink?: boolean;
  readonly isPrimaryCta?: boolean;
  readonly busyLinkId?: string | null;
  readonly onToggleMilestone: (
    linkId: string,
    milestone: MilestoneKey,
    nextValue: boolean,
  ) => void;
  readonly onChangeWeight: (linkId: string, weight: TopicWeight) => void;
  readonly onAddTopic: (subjectName: string) => void;
}

const WEIGHT_OPTIONS: readonly TopicWeight[] = ['high', 'medium', 'low'];

export function SubjectDetailPanel({
  subjectItem,
  showBackLink = false,
  isPrimaryCta = false,
  busyLinkId = null,
  onToggleMilestone,
  onChangeWeight,
  onAddTopic,
}: SubjectDetailPanelProps) {
  const { subject, progress, topics } = subjectItem;

  return (
    <section
      aria-label={`Tópicos de ${subject.name}`}
      data-testid="subject-detail-panel"
      className="flex min-w-0 flex-1 flex-col gap-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {showBackLink ? (
            <Link
              to="/edital"
              className="inline-flex w-fit items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              Voltar para Edital
            </Link>
          ) : null}

          <div className="flex flex-wrap items-baseline gap-3">
            <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
              {subject.name}
            </h2>
            <span className="font-mono text-sm font-semibold text-foreground tabular">
              {progress}%
            </span>
            <span className="text-xs text-muted-foreground tabular">
              {topics.length} {topics.length === 1 ? 'tópico' : 'tópicos'}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label={`Progresso de ${subject.name}`}
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            className="guara-progress-track w-full max-w-md"
          >
            <div
              className="guara-progress-fill guara-onboarding-progress-fill"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress / 100))})` }}
            />
          </div>
        </div>

        <Button
          type="button"
          variant={isPrimaryCta ? 'default' : 'secondary'}
          size="sm"
          onClick={() => onAddTopic(subject.name)}
        >
          <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
          Adicionar tópico
        </Button>
      </div>

      {topics.length === 0 ? (
        <div className="flex flex-col items-start gap-3 py-6">
          <p className="prose-measure text-sm text-muted-foreground">
            Nenhum tópico cadastrado nesta matéria ainda.
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onAddTopic(subject.name)}
          >
            Adicionar primeiro tópico
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border" data-testid="topics-list">
          {topics.map((item) => {
            const { link, topic, progress: itemProgress, sharedExamCount } = item;
            const isShared = sharedExamCount > 1;
            const isBusy = busyLinkId === link.id;
            return (
              <li
                key={link.id}
                data-testid={`topic-row-${link.id}`}
                className="flex min-w-0 flex-col gap-3 py-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <Link
                      to="/edital/topico/$id"
                      params={{ id: link.id }}
                      className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-foreground hover:text-primary"
                    >
                      <span className="min-w-0 break-words">{topic.name}</span>
                      <ChevronRight
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Link>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {link.decoupled ? (
                        <Badge variant="warning">Desacoplado</Badge>
                      ) : isShared ? (
                        <Badge variant="outline">
                          Compartilhado com {sharedExamCount} concursos
                        </Badge>
                      ) : (
                        <span>Exclusivo deste concurso</span>
                      )}
                      <span className="font-mono tabular">
                        {item.completedMilestones}/5 marcos
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <label className="sr-only" htmlFor={`weight-${link.id}`}>
                      Peso de {topic.name}
                    </label>
                    <select
                      id={`weight-${link.id}`}
                      value={link.weight}
                      disabled={isBusy}
                      aria-label={`Peso de ${topic.name}`}
                      onChange={(event) =>
                        onChangeWeight(link.id, event.target.value as TopicWeight)
                      }
                      className="guara-native-select min-h-8 px-2 text-xs font-medium"
                    >
                      {WEIGHT_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          Peso {getWeightLabel(option)}
                        </option>
                      ))}
                    </select>

                    <span
                      data-testid={`topic-progress-${link.id}`}
                      className={cn(
                        'min-w-10 text-right font-mono text-sm font-semibold tabular',
                        itemProgress === 100 ? 'text-success' : 'text-foreground',
                      )}
                    >
                      {itemProgress}%
                    </span>
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-label={`Avanço em ${topic.name}`}
                  aria-valuenow={itemProgress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="guara-progress-track w-full"
                >
                  <div
                    className="guara-progress-fill guara-onboarding-progress-fill"
                    style={{ transform: `scaleX(${Math.max(0, Math.min(1, itemProgress / 100))})` }}
                  />
                </div>

                <MilestoneCheckRow
                  linkId={link.id}
                  topicName={topic.name}
                  milestones={link.milestones}
                  disabled={isBusy}
                  onToggle={(milestone, nextValue) =>
                    onToggleMilestone(link.id, milestone, nextValue)
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

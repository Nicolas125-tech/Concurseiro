import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  getSubjectCanonicalKey,
  normalizeKey,
  summarizeSyllabusDiff,
  type DraftSubject,
  type DraftTopic,
  type DraftTopicStatus,
  type SyllabusImportDraft,
  type TopicWeight,
} from '@guara/core';
import { Badge, Button, Input, cn } from '@guara/design-system';
import type { SyllabusCatalogSnapshot } from '../../lib/syllabus-import-client';

export interface SyllabusReviewTableProps {
  readonly accountId: string;
  readonly draft: SyllabusImportDraft;
  readonly catalog: SyllabusCatalogSnapshot;
  readonly busy: boolean;
  readonly notice: string | null;
  readonly onDraftChange: (next: SyllabusImportDraft) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

const WEIGHT_OPTIONS: readonly { readonly value: TopicWeight; readonly label: string }[] = [
  { value: 'high', label: 'Alta' },
  { value: 'medium', label: 'Média' },
  { value: 'low', label: 'Baixa' },
];

function recomputeStatusesPreservingRows(
  draft: SyllabusImportDraft,
  accountId: string,
  catalog: SyllabusCatalogSnapshot,
): SyllabusImportDraft {
  const subjectsByKey = new Map<string, string>();
  const subjectKeyById = new Map<string, string>();
  for (const subject of catalog.subjects) {
    if (subject.accountId !== accountId || subject.deletedAt) {
      continue;
    }
    const key = getSubjectCanonicalKey(subject);
    subjectsByKey.set(key, subject.id);
    subjectKeyById.set(subject.id, key);
  }

  const topicsByCanonicalKey = new Map<string, string>();
  const topicsBySubjectAndKey = new Map<string, string>();
  for (const topic of catalog.topics) {
    if (topic.accountId !== accountId || topic.deletedAt) {
      continue;
    }
    const slug = topic.key || normalizeKey(topic.name);
    topicsBySubjectAndKey.set(`${topic.subjectId}::${slug}`, topic.id);
    if (topic.canonicalKey) {
      topicsByCanonicalKey.set(topic.canonicalKey, topic.id);
    }
    const sKey = subjectKeyById.get(topic.subjectId);
    if (sKey) {
      topicsByCanonicalKey.set(`${sKey}:${slug}`, topic.id);
    }
  }

  const linkedTopicIds = new Set<string>();
  for (const link of catalog.links) {
    if (
      link.accountId === accountId &&
      !link.deletedAt &&
      link.examProfileId === draft.targetExamProfileId
    ) {
      linkedTopicIds.add(link.topicId);
    }
  }

  const seenDraftKeysBySubject = new Map<string, Set<string>>();

  const nextSubjects: DraftSubject[] = draft.subjects.map((subject) => {
    const subjectKey = normalizeKey(subject.name);
    const existingSubjectId = subjectKey ? subjectsByKey.get(subjectKey) : undefined;
    const seenKeys = subjectKey
      ? (seenDraftKeysBySubject.get(subjectKey) ?? new Set<string>())
      : new Set<string>();
    if (subjectKey) {
      seenDraftKeysBySubject.set(subjectKey, seenKeys);
    }

    const nextTopics: DraftTopic[] = subject.topics.map((topic) => {
      const topicKey = normalizeKey(topic.name);
      if (!subjectKey || !topicKey) {
        return {
          tempId: topic.tempId,
          name: topic.name,
          weight: topic.weight,
          selected: topic.selected,
          status: 'new' as DraftTopicStatus,
        };
      }

      const canonicalKey = `${subjectKey}:${topicKey}`;
      const existingTopicId =
        topicsByCanonicalKey.get(canonicalKey) ??
        (existingSubjectId
          ? topicsBySubjectAndKey.get(`${existingSubjectId}::${topicKey}`)
          : undefined);

      let status: DraftTopicStatus = 'new';
      if (existingTopicId && linkedTopicIds.has(existingTopicId)) {
        status = 'duplicate';
        seenKeys.add(topicKey);
      } else if (seenKeys.has(topicKey)) {
        status = 'duplicate';
      } else {
        seenKeys.add(topicKey);
        status = existingTopicId ? 'link_existing' : 'new';
      }

      const nextSelected = status === 'duplicate' ? false : topic.status === 'duplicate' ? true : topic.selected;

      return {
        tempId: topic.tempId,
        name: topic.name,
        weight: topic.weight,
        selected: nextSelected,
        status,
        ...(existingTopicId ? { existingTopicId } : {}),
      };
    });

    return {
      tempId: subject.tempId,
      name: subject.name,
      ...(existingSubjectId ? { existingSubjectId } : {}),
      topics: nextTopics,
    };
  });

  return {
    ...draft,
    subjects: nextSubjects,
  };
}

function getStatusBadge(status: DraftTopicStatus): {
  readonly label: string;
  readonly variant: 'default' | 'outline' | 'secondary';
} {
  if (status === 'link_existing') {
    return { label: 'Vinculado', variant: 'outline' };
  }
  if (status === 'duplicate') {
    return { label: 'Duplicado', variant: 'secondary' };
  }
  return { label: 'Novo', variant: 'default' };
}

export function SyllabusReviewTable({
  accountId,
  draft,
  catalog,
  busy,
  notice,
  onDraftChange,
  onCancel,
  onConfirm,
}: SyllabusReviewTableProps) {
  const seqRef = useRef(0);
  const [validationError, setValidationError] = useState<string | null>(null);

  const nextTempId = (prefix: string) => {
    seqRef.current += 1;
    return `${prefix}-manual-${seqRef.current}`;
  };

  const summary = useMemo(() => summarizeSyllabusDiff(draft.subjects), [draft.subjects]);

  function applyUpdate(updater: (current: SyllabusImportDraft) => SyllabusImportDraft) {
    setValidationError(null);
    onDraftChange(recomputeStatusesPreservingRows(updater(draft), accountId, catalog));
  }

  function handleSubjectNameChange(subjectTempId: string, name: string) {
    applyUpdate((current) => ({
      ...current,
      subjects: current.subjects.map((subject) =>
        subject.tempId === subjectTempId ? { ...subject, name } : subject,
      ),
    }));
  }

  function handleRemoveSubject(subjectTempId: string) {
    applyUpdate((current) => ({
      ...current,
      subjects: current.subjects.filter((subject) => subject.tempId !== subjectTempId),
    }));
  }

  function handleAddSubject() {
    applyUpdate((current) => ({
      ...current,
      subjects: [
        ...current.subjects,
        {
          tempId: nextTempId('subj'),
          name: '',
          topics: [
            {
              tempId: nextTempId('top'),
              name: '',
              weight: 'medium',
              selected: true,
              status: 'new',
            },
          ],
        },
      ],
    }));
  }

  function handleAddTopic(subjectTempId: string) {
    applyUpdate((current) => ({
      ...current,
      subjects: current.subjects.map((subject) =>
        subject.tempId === subjectTempId
          ? {
              ...subject,
              topics: [
                ...subject.topics,
                {
                  tempId: nextTempId('top'),
                  name: '',
                  weight: 'medium',
                  selected: true,
                  status: 'new',
                },
              ],
            }
          : subject,
      ),
    }));
  }

  function handleTopicChange(
    subjectTempId: string,
    topicTempId: string,
    patch: Partial<Pick<DraftTopic, 'name' | 'weight' | 'selected'>>,
  ) {
    applyUpdate((current) => ({
      ...current,
      subjects: current.subjects.map((subject) =>
        subject.tempId === subjectTempId
          ? {
              ...subject,
              topics: subject.topics.map((topic) =>
                topic.tempId === topicTempId ? { ...topic, ...patch } : topic,
              ),
            }
          : subject,
      ),
    }));
  }

  function handleRemoveTopic(subjectTempId: string, topicTempId: string) {
    applyUpdate((current) => ({
      ...current,
      subjects: current.subjects
        .map((subject) =>
          subject.tempId === subjectTempId
            ? {
                ...subject,
                topics: subject.topics.filter((topic) => topic.tempId !== topicTempId),
              }
            : subject,
        )
        .filter((subject) => subject.topics.length > 0),
    }));
  }

  function handleConfirmClick() {
    setValidationError(null);
    for (const subject of draft.subjects) {
      const hasSelected = subject.topics.some((topic) => topic.selected);
      if (!hasSelected) {
        continue;
      }
      if (!subject.name.trim()) {
        setValidationError('Preencha o nome de todas as matérias selecionadas.');
        return;
      }
      for (const topic of subject.topics) {
        if (topic.selected && !topic.name.trim()) {
          setValidationError('Preencha o nome de todos os tópicos selecionados.');
          return;
        }
      }
    }
    if (summary.totalSelected === 0) {
      setValidationError('Selecione ao menos um tópico novo ou vinculado para importar.');
      return;
    }
    onConfirm();
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
            Revisar antes de salvar
          </h2>
          <p
            data-testid="syllabus-review-summary"
            aria-live="polite"
            className="font-mono text-sm text-muted-foreground tabular-nums"
          >
            {summary.selectedNew} novos · {summary.selectedLinkExisting} vinculados ·{' '}
            {summary.totalIgnored} ignorados
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={handleAddSubject}
        >
          <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
          Adicionar matéria
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'flex items-start gap-2 border-l-2 px-4 py-3 text-sm text-foreground',
            draft.source === 'role_search_ai'
              ? 'border-warning-border bg-warning-soft'
              : 'border-primary bg-accent',
          )}
        >
          {draft.source === 'role_search_ai' ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          ) : null}
          <p className="prose-measure">{notice}</p>
        </div>
      ) : null}

      {validationError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {validationError}
        </p>
      ) : null}

      {draft.subjects.length === 0 ? (
        <div className="flex flex-col items-start gap-3 border-t border-border py-8">
          <p className="text-sm text-muted-foreground">
            Nenhuma matéria na lista. Adicione uma matéria manualmente ou volte para enviar outro arquivo.
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={handleAddSubject}>
            <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
            Adicionar matéria
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          {draft.subjects.map((subject, sIdx) => (
            <section
              key={subject.tempId}
              aria-label={`Matéria ${sIdx + 1}`}
              className="flex min-w-0 flex-col gap-3 border-t border-border pt-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <label className="sr-only" htmlFor={`review-subj-${subject.tempId}`}>
                    Nome da matéria {sIdx + 1}
                  </label>
                  <Input
                    id={`review-subj-${subject.tempId}`}
                    value={subject.name}
                    disabled={busy}
                    placeholder="Nome da matéria"
                    onChange={(event) => handleSubjectNameChange(subject.tempId, event.target.value)}
                    className="font-display font-bold"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => handleAddTopic(subject.tempId)}
                  >
                    <Plus data-icon="inline-start" className="size-4" aria-hidden="true" />
                    Tópico
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Remover matéria ${subject.name || sIdx + 1}`}
                    onClick={() => handleRemoveSubject(subject.tempId)}
                  >
                    <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <ul className="flex min-w-0 flex-col">
                {subject.topics.map((topic, tIdx) => {
                  const badgeMeta = getStatusBadge(topic.status);
                  const isDuplicate = topic.status === 'duplicate';
                  return (
                    <li
                      key={topic.tempId}
                      data-testid={`review-topic-row-${topic.tempId}`}
                      className="flex min-w-0 flex-col gap-2 border-b border-border py-3 sm:flex-row sm:items-center sm:gap-3"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={topic.selected && !isDuplicate}
                          disabled={busy || isDuplicate}
                          aria-label={`Incluir tópico ${topic.name || tIdx + 1}`}
                          onChange={(event) =>
                            handleTopicChange(subject.tempId, topic.tempId, {
                              selected: event.target.checked,
                            })
                          }
                          className="guara-checkbox size-4 shrink-0 cursor-pointer accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <label
                            className="sr-only"
                            htmlFor={`review-top-${subject.tempId}-${topic.tempId}`}
                          >
                            Nome do tópico {tIdx + 1} de {subject.name || sIdx + 1}
                          </label>
                          <Input
                            id={`review-top-${subject.tempId}-${topic.tempId}`}
                            value={topic.name}
                            disabled={busy}
                            placeholder="Nome do tópico"
                            onChange={(event) =>
                              handleTopicChange(subject.tempId, topic.tempId, {
                                name: event.target.value,
                              })
                            }
                            className={cn(isDuplicate && 'text-muted-foreground')}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <label
                          className="sr-only"
                          htmlFor={`review-weight-${subject.tempId}-${topic.tempId}`}
                        >
                          Peso do tópico {topic.name || tIdx + 1}
                        </label>
                        <select
                          id={`review-weight-${subject.tempId}-${topic.tempId}`}
                          value={topic.weight}
                          disabled={busy || isDuplicate}
                          onChange={(event) =>
                            handleTopicChange(subject.tempId, topic.tempId, {
                              weight: event.target.value as TopicWeight,
                            })
                          }
                          className="guara-native-select min-h-9 px-2 text-xs font-medium"
                        >
                          {WEIGHT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <Badge variant={badgeMeta.variant}>{badgeMeta.label}</Badge>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          aria-label={`Remover tópico ${topic.name || tIdx + 1}`}
                          onClick={() => handleRemoveTopic(subject.tempId, topic.tempId)}
                        >
                          <Trash2 className="size-4 text-muted-foreground" aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        <Button type="button" variant="ghost" size="md" disabled={busy} onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          type="button"
          variant="default"
          size="md"
          disabled={busy || summary.totalSelected === 0}
          onClick={handleConfirmClick}
        >
          {busy ? 'Salvando…' : 'Confirmar importação'}
        </Button>
      </div>
    </div>
  );
}

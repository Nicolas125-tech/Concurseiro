import { ChevronLeft, ChevronRight, RotateCcw, Search, X } from 'lucide-react';
import { startTransition, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  QUESTION_SEARCH_MAX_QUERY_LENGTH,
  validateQuestionSearchYearRange,
  type QuestionAnswerStatus,
  type Subject,
  type Topic,
} from '@guara/core';
import type { QuestionSearchFacets } from '@guara/core/ports';
import { Button, Input } from '@guara/design-system';

const ANSWER_STATUS_OPTIONS: readonly { readonly value: QuestionAnswerStatus; readonly label: string }[] = [
  { value: 'valid', label: 'Válida' },
  { value: 'changed', label: 'Alterada' },
  { value: 'annulled', label: 'Anulada' },
];

export interface QuestionSearchBarProps {
  readonly query: string;
  readonly boardKeys: readonly string[];
  readonly agencyKeys: readonly string[];
  readonly roleKeys: readonly string[];
  readonly answerStatuses: readonly QuestionAnswerStatus[];
  readonly yearFromRaw: string;
  readonly yearToRaw: string;
  readonly subjectIds?: readonly string[];
  readonly topicIds?: readonly string[];
  readonly subjects?: readonly Subject[];
  readonly topics?: readonly Topic[];
  readonly showHierarchy?: boolean;
  readonly facets?: QuestionSearchFacets | undefined;
  readonly total: number;
  readonly isLoading?: boolean;
  readonly hasActiveFilters: boolean;
  readonly onQueryChange: (nextQuery: string) => void;
  readonly onBoardChange: (nextBoardKeys: readonly string[]) => void;
  readonly onAgencyChange: (nextAgencyKeys: readonly string[]) => void;
  readonly onRoleChange: (nextRoleKeys: readonly string[]) => void;
  readonly onAnswerStatusChange: (nextStatuses: readonly QuestionAnswerStatus[]) => void;
  readonly onSubjectChange?: (nextSubjectIds: readonly string[]) => void;
  readonly onTopicChange?: (nextTopicIds: readonly string[]) => void;
  readonly onYearRangeChange: (yearFrom?: number, yearTo?: number) => void;
  readonly onYearRawChange?: (yearFromRaw: string, yearToRaw: string) => void;
  readonly showClearButton?: boolean;
  readonly onClearFilters: () => void;
  readonly extraFilterSlot?: ReactNode;
  readonly canPrevPage?: boolean;
  readonly canNextPage?: boolean;
  readonly pageNumber?: number;
  readonly onPrevPage?: () => void;
  readonly onNextPage?: () => void;
}

export function formatRealQuestionsCount(total: number): string {
  return total === 1
    ? '1 questão real encontrada'
    : `${total} questões reais encontradas`;
}

export function QuestionSearchBar({
  query,
  boardKeys,
  agencyKeys,
  roleKeys,
  answerStatuses,
  yearFromRaw,
  yearToRaw,
  subjectIds = [],
  topicIds = [],
  subjects = [],
  topics = [],
  showHierarchy = false,
  facets,
  total,
  isLoading = false,
  hasActiveFilters,
  onQueryChange,
  onBoardChange,
  onAgencyChange,
  onRoleChange,
  onAnswerStatusChange,
  onSubjectChange,
  onTopicChange,
  onYearRangeChange,
  onYearRawChange,
  showClearButton = true,
  onClearFilters,
  extraFilterSlot,
  canPrevPage = false,
  canNextPage = false,
  pageNumber = 1,
  onPrevPage,
  onNextPage,
}: QuestionSearchBarProps) {
  const idPrefix = useId();
  const [draftState, setDraftState] = useState<{ readonly base: string; readonly value: string }>({
    base: query,
    value: query,
  });
  const [yearDraft, setYearDraft] = useState<{
    readonly baseFrom: string;
    readonly baseTo: string;
    readonly from: string;
    readonly to: string;
  }>({
    baseFrom: yearFromRaw,
    baseTo: yearToRaw,
    from: yearFromRaw,
    to: yearToRaw,
  });
  const debounceRef = useRef<number | null>(null);

  const draftQuery = draftState.base === query ? draftState.value : query;
  const yearDraftMatchesProps =
    yearDraft.baseFrom === yearFromRaw && yearDraft.baseTo === yearToRaw;
  const localYearFrom = yearDraftMatchesProps ? yearDraft.from : yearFromRaw;
  const localYearTo = yearDraftMatchesProps ? yearDraft.to : yearToRaw;
  const yearCheck = validateQuestionSearchYearRange(localYearFrom, localYearTo);
  const yearError = yearCheck.ok ? null : yearCheck.message;

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, []);

  function commitQuery(next: string) {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const truncated = next.slice(0, QUESTION_SEARCH_MAX_QUERY_LENGTH);
    setDraftState({ base: query, value: truncated });
    startTransition(() => {
      onQueryChange(truncated);
    });
  }

  function handleQueryInput(next: string) {
    const truncated = next.slice(0, QUESTION_SEARCH_MAX_QUERY_LENGTH);
    setDraftState({ base: query, value: truncated });
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      startTransition(() => {
        onQueryChange(truncated);
      });
    }, 120);
  }

  function handleYearChange(nextFrom: string, nextTo: string) {
    setYearDraft({ baseFrom: yearFromRaw, baseTo: yearToRaw, from: nextFrom, to: nextTo });
    onYearRawChange?.(nextFrom, nextTo);
    const validation = validateQuestionSearchYearRange(nextFrom, nextTo);
    if (!validation.ok) {
      return;
    }
    startTransition(() => {
      onYearRangeChange(validation.yearFrom, validation.yearTo);
    });
  }

  function handleClearAll() {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setDraftState({ base: query, value: '' });
    setYearDraft({ baseFrom: yearFromRaw, baseTo: yearToRaw, from: '', to: '' });
    startTransition(() => {
      onClearFilters();
    });
  }

  const selectedSubjectId = subjectIds[0] ?? '';
  const selectedTopicId = topicIds[0] ?? '';
  const availableTopics = selectedSubjectId
    ? topics.filter((topic) => topic.subjectId === selectedSubjectId)
    : topics;

  const boards = facets?.boards ?? [];
  const agencies = facets?.agencies ?? [];
  const roles = facets?.roles ?? [];
  const statusTotals = facets?.statuses[0];

  const showClear =
    showClearButton && (hasActiveFilters || Boolean(draftQuery.trim()) || Boolean(yearError));
  const activeMultiChips: { readonly id: string; readonly label: string; readonly onRemove: () => void }[] = [];
  if (boardKeys.length > 1) {
    for (const key of boardKeys) {
      const label = boards.find((item) => item.key === key)?.label ?? key;
      activeMultiChips.push({
        id: `board:${key}`,
        label: `Banca: ${label}`,
        onRemove: () => onBoardChange(boardKeys.filter((item) => item !== key)),
      });
    }
  }
  if (agencyKeys.length > 1) {
    for (const key of agencyKeys) {
      const label = agencies.find((item) => item.key === key)?.label ?? key;
      activeMultiChips.push({
        id: `agency:${key}`,
        label: `Órgão: ${label}`,
        onRemove: () => onAgencyChange(agencyKeys.filter((item) => item !== key)),
      });
    }
  }
  if (answerStatuses.length > 1) {
    for (const status of answerStatuses) {
      const label = ANSWER_STATUS_OPTIONS.find((item) => item.value === status)?.label ?? status;
      activeMultiChips.push({
        id: `status:${status}`,
        label: `Gabarito: ${label}`,
        onRemove: () => onAnswerStatusChange(answerStatuses.filter((item) => item !== status)),
      });
    }
  }

  const showPagination = Boolean((onPrevPage || onNextPage) && (canPrevPage || canNextPage));

  return (
    <section
      aria-label="Busca e filtros de questões reais"
      className="flex min-w-0 flex-col gap-4 border-b border-border pb-5"
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-q`} className="text-sm font-semibold text-foreground">
            Buscar questões reais
          </label>
          <div className="relative min-w-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id={`${idPrefix}-q`}
              name="q"
              type="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={QUESTION_SEARCH_MAX_QUERY_LENGTH}
              value={draftQuery}
              placeholder="Buscar enunciado ou alternativa…"
              onChange={(event) => handleQueryInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  commitQuery(draftQuery);
                }
              }}
              className="pl-9 pr-9"
            />
            {draftQuery ? (
              <button
                type="button"
                aria-label="Limpar texto da busca"
                onClick={() => {
                  commitQuery('');
                }}
                className="guara-pressable absolute right-2 top-1/2 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {showClear ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClearAll}
            className="w-fit shrink-0"
          >
            <RotateCcw data-icon="inline-start" aria-hidden="true" />
            Limpar filtros
          </Button>
        ) : null}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {showHierarchy && onSubjectChange ? (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${idPrefix}-subject`} className="text-xs font-semibold text-foreground">
              Matéria
            </label>
            <select
              id={`${idPrefix}-subject`}
              aria-label="Matéria"
              value={selectedSubjectId}
              onChange={(event) => {
                const next = event.target.value;
                startTransition(() => {
                  onSubjectChange(next ? [next] : []);
                  onTopicChange?.([]);
                });
              }}
              className="guara-native-select min-h-10 w-full min-w-0 px-3 text-sm"
            >
              <option value="">Todas as matérias</option>
              {subjects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {showHierarchy && onTopicChange ? (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${idPrefix}-topic`} className="text-xs font-semibold text-foreground">
              Tópico
            </label>
            <select
              id={`${idPrefix}-topic`}
              aria-label="Tópico"
              value={selectedTopicId}
              onChange={(event) => {
                const next = event.target.value;
                startTransition(() => {
                  onTopicChange(next ? [next] : []);
                });
              }}
              className="guara-native-select min-h-10 w-full min-w-0 px-3 text-sm"
            >
              <option value="">Todos os tópicos</option>
              {availableTopics.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${idPrefix}-board`} className="text-xs font-semibold text-foreground">
            Filtrar por banca
          </label>
          <select
            id={`${idPrefix}-board`}
            value={boardKeys.length === 1 ? (boardKeys[0] ?? '') : ''}
            onChange={(event) => {
              const next = event.target.value;
              startTransition(() => {
                onBoardChange(next ? [next] : []);
              });
            }}
            className="guara-native-select min-h-10 w-full min-w-0 px-3 text-sm"
          >
            <option value="">Todas as bancas</option>
            {boards.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${idPrefix}-agency`} className="text-xs font-semibold text-foreground">
            Filtrar por órgão
          </label>
          <select
            id={`${idPrefix}-agency`}
            value={agencyKeys.length === 1 ? (agencyKeys[0] ?? '') : ''}
            onChange={(event) => {
              const next = event.target.value;
              startTransition(() => {
                onAgencyChange(next ? [next] : []);
              });
            }}
            className="guara-native-select min-h-10 w-full min-w-0 px-3 text-sm"
          >
            <option value="">Todos os órgãos</option>
            {agencies.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${idPrefix}-role`} className="text-xs font-semibold text-foreground">
            Filtrar por cargo
          </label>
          <select
            id={`${idPrefix}-role`}
            value={roleKeys.length === 1 ? (roleKeys[0] ?? '') : ''}
            onChange={(event) => {
              const next = event.target.value;
              startTransition(() => {
                onRoleChange(next ? [next] : []);
              });
            }}
            className="guara-native-select min-h-10 w-full min-w-0 px-3 text-sm"
          >
            <option value="">Todos os cargos</option>
            {roles.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${idPrefix}-answer-status`} className="text-xs font-semibold text-foreground">
            Status do gabarito
          </label>
          <select
            id={`${idPrefix}-answer-status`}
            aria-label="Filtrar por status do gabarito"
            value={answerStatuses.length === 1 ? (answerStatuses[0] ?? '') : ''}
            onChange={(event) => {
              const next = event.target.value as '' | QuestionAnswerStatus;
              startTransition(() => {
                onAnswerStatusChange(next ? [next] : []);
              });
            }}
            className="guara-native-select min-h-10 w-full min-w-0 px-3 text-sm"
          >
            <option value="">Todos os gabaritos</option>
            {ANSWER_STATUS_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${idPrefix}-year-from`} className="text-xs font-semibold text-foreground">
            Ano inicial
          </label>
          <Input
            id={`${idPrefix}-year-from`}
            name="yearFrom"
            type="number"
            inputMode="numeric"
            placeholder={String(QUESTION_MIN_YEAR)}
            value={localYearFrom}
            aria-invalid={Boolean(yearError)}
            onChange={(event) => handleYearChange(event.target.value, localYearTo)}
            className="min-h-10 tabular-nums"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${idPrefix}-year-to`} className="text-xs font-semibold text-foreground">
            Ano final
          </label>
          <Input
            id={`${idPrefix}-year-to`}
            name="yearTo"
            type="number"
            inputMode="numeric"
            placeholder={String(QUESTION_MAX_YEAR)}
            value={localYearTo}
            aria-invalid={Boolean(yearError)}
            onChange={(event) => handleYearChange(localYearFrom, event.target.value)}
            className="min-h-10 tabular-nums"
          />
        </div>

        {extraFilterSlot}
      </div>

      {yearError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {yearError}
        </p>
      ) : null}

      {activeMultiChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" aria-label="Filtros combinados ativos">
          {activeMultiChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onRemove}
              className="guara-chip-btn guara-pressable inline-flex cursor-pointer items-center gap-1 px-2.5 py-1 text-xs font-medium"
            >
              <span>{chip.label}</span>
              <X className="size-3" aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <p
            role="status"
            aria-live="polite"
            data-testid="question-search-count"
            className="text-sm text-muted-foreground tabular-nums"
          >
            {isLoading ? 'Buscando questões reais…' : formatRealQuestionsCount(total)}
          </p>
          {statusTotals && total > 0 ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              Válidas: {statusTotals.valid} · Alteradas: {statusTotals.changed} · Anuladas:{' '}
              {statusTotals.annulled}
            </p>
          ) : null}
        </div>

        {showPagination ? (
          <nav aria-label="Paginação de questões reais" className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!canPrevPage}
              onClick={onPrevPage}
            >
              <ChevronLeft data-icon="inline-start" aria-hidden="true" />
              Anterior
            </Button>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              Página {pageNumber}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!canNextPage}
              onClick={onNextPage}
            >
              Próxima
              <ChevronRight data-icon="inline-end" aria-hidden="true" />
            </Button>
          </nav>
        ) : null}
      </div>
    </section>
  );
}

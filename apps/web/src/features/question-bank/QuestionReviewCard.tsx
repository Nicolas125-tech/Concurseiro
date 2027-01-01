import { ImagePlus, Trash2 } from 'lucide-react';
import {
  IMAGE_ALT_TEXT_MAX_LENGTH,
  type DraftQuestion,
  type DraftQuestionAsset,
  type DraftSharedPassage,
  type QuestionAnswerStatus,
  type QuestionDedupStatus,
  type Subject,
  type Topic,
} from '@guara/core';
import type { ObjectStoragePort } from '@guara/core/ports';
import {
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  cn,
} from '@guara/design-system';
import { AssetPreviewImage } from './AssetPreviewImage';

export interface QuestionReviewCardProps {
  readonly index: number;
  readonly question: DraftQuestion;
  readonly dedupStatus: QuestionDedupStatus;
  readonly passages: readonly DraftSharedPassage[];
  readonly assets: readonly DraftQuestionAsset[];
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly objectStorage: ObjectStoragePort;
  readonly onChange: (next: DraftQuestion) => void;
  readonly onOpenCropDialog: () => void;
  readonly onRemoveAsset: (assetTempId: string) => void;
  readonly onUpdateAssetAlt: (assetTempId: string, altText: string) => void;
}

const STATUS_BADGE_MAP: Readonly<
  Record<QuestionAnswerStatus, { readonly label: string; readonly variant: 'success' | 'danger' | 'warning' }>
> = {
  valid: { label: 'Válida', variant: 'success' },
  annulled: { label: 'Anulada', variant: 'danger' },
  changed: { label: 'Alterada', variant: 'warning' },
};

export function QuestionReviewCard({
  index,
  question,
  dedupStatus,
  passages,
  assets,
  subjects,
  topics,
  objectStorage,
  onChange,
  onOpenCropDialog,
  onRemoveAsset,
  onUpdateAssetAlt,
}: QuestionReviewCardProps) {
  const statusInfo = STATUS_BADGE_MAP[question.answerStatus];
  const isDuplicate = dedupStatus === 'duplicate';
  const attachedAssets = assets.filter((asset) => question.assetTempIds.includes(asset.tempId));
  const availableTopics = question.subjectId
    ? topics.filter((topic) => topic.subjectId === question.subjectId)
    : topics;
  const fieldPrefix = `review-q-${question.tempId}`;

  return (
    <li
      data-testid={`review-question-row-${index + 1}`}
      className={cn(
        'flex min-w-0 flex-col gap-4 py-5',
        isDuplicate ? 'opacity-80' : '',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={`${fieldPrefix}-selected`}
            type="checkbox"
            checked={question.selected}
            disabled={isDuplicate}
            onChange={(event) => onChange({ ...question, selected: event.target.checked })}
            className="size-4 accent-primary"
          />
          <label
            htmlFor={`${fieldPrefix}-selected`}
            className="text-sm font-semibold text-foreground"
          >
            {question.questionNumber ? `Questão ${question.questionNumber}` : `Item ${index + 1}`}
          </label>
          <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
          {isDuplicate ? <Badge variant="outline">Duplicada</Badge> : null}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenCropDialog}
        >
          <ImagePlus data-icon="inline-start" aria-hidden="true" />
          Anexar ou recortar imagem
        </Button>
      </div>

      <Field>
        <FieldLabel htmlFor={`${fieldPrefix}-statement`}>Enunciado</FieldLabel>
        <textarea
          id={`${fieldPrefix}-statement`}
          rows={3}
          value={question.statement}
          onChange={(event) => onChange({ ...question, statement: event.target.value })}
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
        />
      </Field>

      {question.alternatives.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold text-muted-foreground">Alternativas</span>
          {question.alternatives.map((alt, altIndex) => (
            <div key={`${question.tempId}-${alt.letter}`} className="flex min-w-0 items-center gap-2">
              <span className="w-9 shrink-0 font-mono text-xs font-semibold text-foreground">
                {alt.letter === 'C_TF' ? 'C' : alt.letter === 'E_TF' ? 'E' : `${alt.letter})`}
              </span>
              <Input
                aria-label={`Alternativa ${alt.letter} da questão ${question.questionNumber ?? index + 1}`}
                value={alt.text}
                onChange={(event) => {
                  const nextAlts = question.alternatives.map((item, i) =>
                    i === altIndex ? { ...item, text: event.target.value } : item,
                  );
                  onChange({ ...question, alternatives: nextAlts });
                }}
              />
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field>
          <FieldLabel htmlFor={`${fieldPrefix}-status`}>Status</FieldLabel>
          <select
            id={`${fieldPrefix}-status`}
            value={question.answerStatus}
            onChange={(event) => {
              const nextStatus = event.target.value as QuestionAnswerStatus;
              if (nextStatus === 'annulled') {
                const { officialAnswer: _omitted, ...rest } = question;
                void _omitted;
                onChange({ ...rest, answerStatus: nextStatus });
              } else {
                onChange({ ...question, answerStatus: nextStatus });
              }
            }}
            className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
          >
            <option value="valid">Válida</option>
            <option value="changed">Alterada</option>
            <option value="annulled">Anulada</option>
          </select>
        </Field>

        <Field disabled={question.answerStatus === 'annulled'}>
          <FieldLabel htmlFor={`${fieldPrefix}-answer`}>Gabarito</FieldLabel>
          <Input
            id={`${fieldPrefix}-answer`}
            maxLength={6}
            disabled={question.answerStatus === 'annulled'}
            value={question.answerStatus === 'annulled' ? '' : (question.officialAnswer ?? '')}
            onChange={(event) => {
              const trimmed = event.target.value.trim().toUpperCase();
              if (!trimmed) {
                const { officialAnswer: _omitted, ...rest } = question;
                void _omitted;
                onChange(rest);
              } else {
                onChange({ ...question, officialAnswer: trimmed });
              }
            }}
            placeholder={question.answerStatus === 'annulled' ? 'Anulada' : 'A–E ou C/E'}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor={`${fieldPrefix}-passage`}>Texto-base</FieldLabel>
          <select
            id={`${fieldPrefix}-passage`}
            value={question.sharedPassageTempId ?? ''}
            onChange={(event) => {
              const value = event.target.value;
              if (!value) {
                const { sharedPassageTempId: _omitted, ...rest } = question;
                void _omitted;
                onChange(rest);
              } else {
                onChange({ ...question, sharedPassageTempId: value });
              }
            }}
            className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
          >
            <option value="">Sem texto-base</option>
            {passages.map((passage) => (
              <option key={passage.tempId} value={passage.tempId}>
                {passage.title ?? passage.content.slice(0, 48)}
              </option>
            ))}
          </select>
        </Field>

        <Field>
          <FieldLabel htmlFor={`${fieldPrefix}-board`}>Banca</FieldLabel>
          <Input
            id={`${fieldPrefix}-board`}
            value={question.board}
            onChange={(event) => onChange({ ...question, board: event.target.value })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor={`${fieldPrefix}-year`}>Ano</FieldLabel>
          <Input
            id={`${fieldPrefix}-year`}
            type="number"
            min={1990}
            max={2030}
            value={question.year}
            onChange={(event) =>
              onChange({ ...question, year: Number(event.target.value) || question.year })
            }
          />
        </Field>

        <Field>
          <FieldLabel htmlFor={`${fieldPrefix}-agency`}>Órgão</FieldLabel>
          <Input
            id={`${fieldPrefix}-agency`}
            value={question.agency}
            onChange={(event) => onChange({ ...question, agency: event.target.value })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor={`${fieldPrefix}-role`}>Cargo</FieldLabel>
          <Input
            id={`${fieldPrefix}-role`}
            value={question.role}
            onChange={(event) => onChange({ ...question, role: event.target.value })}
          />
        </Field>

        {subjects.length > 0 ? (
          <Field>
            <FieldLabel htmlFor={`${fieldPrefix}-subject`}>Matéria</FieldLabel>
            <select
              id={`${fieldPrefix}-subject`}
              value={question.subjectId ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                const { subjectId: _s, topicId: _t, ...rest } = question;
                void _s;
                void _t;
                onChange(value ? { ...rest, subjectId: value } : rest);
              }}
              className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
            >
              <option value="">Não vinculada</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {topics.length > 0 && question.subjectId ? (
          <Field>
            <FieldLabel htmlFor={`${fieldPrefix}-topic`}>Tópico</FieldLabel>
            <select
              id={`${fieldPrefix}-topic`}
              value={question.topicId ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                const { topicId: _t, ...rest } = question;
                void _t;
                onChange(value ? { ...rest, topicId: value } : rest);
              }}
              className="min-h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
            >
              <option value="">Não vinculado</option>
              {availableTopics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>

      {attachedAssets.length > 0 ? (
        <div className="flex flex-wrap gap-4 border-t border-border pt-3">
          {attachedAssets.map((asset) => (
            <div key={asset.tempId} className="flex min-w-0 max-w-full flex-col gap-2">
              <div className="flex items-start gap-3">
                <AssetPreviewImage
                  objectStorage={objectStorage}
                  objectKey={asset.objectKey}
                  alt={asset.altText}
                  className="h-20 w-auto max-w-44 rounded-md border border-border object-contain bg-secondary"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Input
                    aria-label={`Texto alternativo da imagem ${asset.objectKey.slice(0, 8)}`}
                    maxLength={IMAGE_ALT_TEXT_MAX_LENGTH}
                    value={asset.altText}
                    onChange={(event) => onUpdateAssetAlt(asset.tempId, event.target.value)}
                  />
                  <span className="font-mono text-xs text-muted-foreground tabular">
                    image/webp · {Math.max(1, Math.round(asset.byteSize / 1024))} KB · {asset.width}×{asset.height}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remover imagem anexada"
                  onClick={() => onRemoveAsset(asset.tempId)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </li>
  );
}

import { Flag } from 'lucide-react';
import type { MockExamAnswer } from '@guara/core';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
} from '@guara/design-system';

export interface QuestionMapDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly questionIds: readonly string[];
  readonly answers: Readonly<Record<string, MockExamAnswer>>;
  readonly currentIndex: number;
  readonly onSelectIndex: (index: number) => void;
}

export function QuestionMapDrawer({
  open,
  onOpenChange,
  questionIds,
  answers,
  currentIndex,
  onSelectIndex,
}: QuestionMapDrawerProps) {
  let answeredCount = 0;
  let blankCount = 0;
  let flaggedCount = 0;

  for (const qid of questionIds) {
    const ans = answers[qid];
    if (ans?.flaggedForReview) {
      flaggedCount += 1;
    }
    if (ans?.isBlank) {
      blankCount += 1;
    } else if (ans?.selectedOption) {
      answeredCount += 1;
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-label="Mapa de questões">
        <SheetHeader>
          <SheetTitle>Mapa de questões</SheetTitle>
          <SheetDescription>
            <span className="tabular">
              Respondidas: {answeredCount} · Em branco: {blankCount} · Dúvidas: {flaggedCount}
            </span>
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-wrap gap-3 border-b border-border pb-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-xs border border-success-border bg-success-soft" aria-hidden="true" />
            Respondida
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-xs border border-border bg-secondary" aria-hidden="true" />
            Em branco
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-xs border border-warning-border bg-warning-soft" aria-hidden="true" />
            Dúvida
          </span>
        </div>

        <nav
          aria-label="Navegação entre questões da prova"
          className="grid grid-cols-5 gap-2"
        >
          {questionIds.map((qid, index) => {
            const ans = answers[qid];
            const isCurrent = index === currentIndex;
            const isFlagged = ans?.flaggedForReview === true;
            const isBlank = ans?.isBlank === true;
            const isAnswered = !isBlank && Boolean(ans?.selectedOption);

            const statusLabels: string[] = [];
            if (isCurrent) statusLabels.push('atual');
            if (isAnswered) statusLabels.push('respondida');
            else if (isBlank) statusLabels.push('em branco');
            else statusLabels.push('sem resposta');
            if (isFlagged) statusLabels.push('marcada como dúvida');

            return (
              <button
                key={qid}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`Questão ${index + 1}, ${statusLabels.join(', ')}`}
                onClick={() => {
                  onSelectIndex(index);
                  onOpenChange(false);
                }}
                className={cn(
                  'guara-pressable relative inline-flex min-h-10 cursor-pointer items-center justify-center rounded-md border font-mono text-xs font-bold tabular',
                  isFlagged
                    ? 'border-warning-border bg-warning-soft text-warning'
                    : isAnswered
                      ? 'border-success-border bg-success-soft text-success'
                      : isBlank
                        ? 'border-border bg-secondary text-muted-foreground'
                        : 'border-border bg-card text-foreground hover:bg-secondary',
                  isCurrent && 'ring-2 ring-ring ring-offset-1 ring-offset-background',
                )}
              >
                {index + 1}
                {isFlagged ? (
                  <Flag
                    className="absolute right-1 top-1 size-2.5"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

import { Link } from '@tanstack/react-router';
import { ExternalLink, Save, X } from 'lucide-react';
import { useState } from 'react';
import type { ExamTopicLink, Subject, Topic } from '@guara/core';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  buttonVariants,
  cn,
} from '@guara/design-system';

export interface MaterialSplitPanelProps {
  readonly open: boolean;
  readonly isDesktop: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly subject: Subject | null;
  readonly topic: Topic | null;
  readonly link: ExamTopicLink | null;
  readonly savingNotes: boolean;
  readonly onSaveNotes: (notes: string) => Promise<void>;
}

function MaterialPanelBody({
  subject,
  topic,
  link,
  savingNotes,
  onSaveNotes,
}: Omit<MaterialSplitPanelProps, 'open' | 'isDesktop' | 'onOpenChange'>) {
  const [notes, setNotes] = useState(link?.notes ?? '');
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);

  async function handleSave() {
    setSavedFeedback(null);
    await onSaveNotes(notes);
    setSavedFeedback('Anotações salvas localmente.');
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <span className="text-xs font-semibold text-muted-foreground">
          {subject?.name ?? 'Matéria não vinculada'}
        </span>
        <p className="font-display text-base font-bold text-foreground">
          {topic?.name ?? 'Tópico ainda não vinculado'}
        </p>
      </div>

      {link && topic ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="material-topic-notes" className="text-sm font-semibold text-foreground">
              Anotações do tópico
            </label>
            <textarea
              id="material-topic-notes"
              rows={8}
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value);
                if (savedFeedback) {
                  setSavedFeedback(null);
                }
              }}
              placeholder="Registre fórmulas, artigos ou pontos de atenção deste tópico."
              className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
            />
          </div>

          {savedFeedback ? (
            <p role="status" aria-live="polite" className="text-xs font-medium text-success">
              {savedFeedback}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={savingNotes}
              onClick={() => void handleSave()}
            >
              <Save className="size-4" aria-hidden="true" />
              Salvar anotações
            </Button>
            <Link
              to="/edital/topico/$id"
              params={{ id: topic.id }}
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              Abrir tópico
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Esta questão ainda não está vinculada a um tópico do edital ativo. Você pode revisar
            os tópicos no seu edital.
          </p>
          <Link
            to="/edital"
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
          >
            Abrir edital
          </Link>
        </div>
      )}
    </div>
  );
}

export function MaterialSplitPanel({
  open,
  isDesktop,
  onOpenChange,
  subject,
  topic,
  link,
  savingNotes,
  onSaveNotes,
}: MaterialSplitPanelProps) {
  if (!open) {
    return null;
  }

  if (isDesktop) {
    return (
      <aside
        data-testid="material-split-panel"
        aria-label="Material do tópico"
        className="flex min-w-0 flex-col gap-4 border-t border-border pt-4 md:border-l md:border-t-0 md:pl-6 md:pt-0"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold tracking-tight text-foreground">
            Material
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Fechar painel de material"
            onClick={() => onOpenChange(false)}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <MaterialPanelBody
          key={link?.id ?? 'none'}
          subject={subject}
          topic={topic}
          link={link}
          savingNotes={savingNotes}
          onSaveNotes={onSaveNotes}
        />
      </aside>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" data-testid="material-sheet-drawer">
        <SheetHeader>
          <SheetTitle>Material</SheetTitle>
          <SheetDescription>Consulte e edite suas anotações sem sair da questão.</SheetDescription>
        </SheetHeader>
        <MaterialPanelBody
          key={link?.id ?? 'none'}
          subject={subject}
          topic={topic}
          link={link}
          savingNotes={savingNotes}
          onSaveNotes={onSaveNotes}
        />
      </SheetContent>
    </Sheet>
  );
}

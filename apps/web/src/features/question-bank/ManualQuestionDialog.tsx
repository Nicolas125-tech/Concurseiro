import { useState, type FormEvent } from 'react';
import {
  commitExamImportUseCase,
  type QuestionAlternative,
  type QuestionAnswerStatus,
  type QuestionFormat,
  type QuestionLevel,
  type Subject,
  type Topic,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort, StoragePort } from '@guara/core/ports';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
} from '@guara/design-system';
import { ManualQuestionFormSchema } from '@guara/shared-schemas';

export interface ManualQuestionDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly storage: StoragePort;
  readonly accountId: string;
  readonly subjects: readonly Subject[];
  readonly topics: readonly Topic[];
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly onSaved: (summary: { readonly added: number; readonly skippedDuplicates: number }) => void;
}

const DEFAULT_MC_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

export function ManualQuestionDialog({
  open,
  onOpenChange,
  storage,
  accountId,
  subjects,
  topics,
  clock,
  idGenerator,
  onSaved,
}: ManualQuestionDialogProps) {
  const [board, setBoard] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [agency, setAgency] = useState('');
  const [role, setRole] = useState('');
  const [level, setLevel] = useState<QuestionLevel>('superior');
  const [format, setFormat] = useState<QuestionFormat>('multiple_choice_4');
  const [statement, setStatement] = useState('');
  const [sharedPassage, setSharedPassage] = useState('');
  const [answerStatus, setAnswerStatus] = useState<QuestionAnswerStatus>('valid');
  const [officialAnswer, setOfficialAnswer] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [altValues, setAltValues] = useState<Record<string, string>>({
    A: '',
    B: '',
    C: '',
    D: '',
    E: '',
  });
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const availableTopics = subjectId
    ? topics.filter((topic) => topic.subjectId === subjectId)
    : topics;

  function resetForm() {
    setBoard('');
    setYear(String(new Date().getFullYear()));
    setAgency('');
    setRole('');
    setLevel('superior');
    setFormat('multiple_choice_4');
    setStatement('');
    setSharedPassage('');
    setAnswerStatus('valid');
    setOfficialAnswer('');
    setSubjectId('');
    setTopicId('');
    setAltValues({ A: '', B: '', C: '', D: '', E: '' });
    setErrorMessage(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const alternatives: QuestionAlternative[] =
      format === 'cebraspe_tf'
        ? [
            { letter: 'C_TF', text: 'Certo' },
            { letter: 'E_TF', text: 'Errado' },
          ]
        : DEFAULT_MC_LETTERS.slice(0, format === 'multiple_choice_5' ? 5 : 4)
            .map((letter) => ({
              letter,
              text: (altValues[letter] ?? '').trim(),
            }))
            .filter((alt) => alt.text.length > 0);

    const parsedYear = Number(year);
    const validation = ManualQuestionFormSchema.safeParse({
      board,
      year: parsedYear,
      agency,
      role,
      level,
      format,
      statement,
      alternatives,
      answerStatus,
      ...(answerStatus !== 'annulled' && officialAnswer.trim()
        ? { officialAnswer: officialAnswer.trim() }
        : {}),
      ...(sharedPassage.trim() ? { sharedPassageContent: sharedPassage.trim() } : {}),
      ...(subjectId ? { subjectId } : {}),
      ...(topicId ? { topicId } : {}),
    });

    if (!validation.success) {
      setErrorMessage(
        validation.error.issues[0]?.message ?? 'Preencha todos os campos obrigatórios da questão.',
      );
      return;
    }

    setBusy(true);
    try {
      const passageTempId = validation.data.sharedPassageContent ? 'manual-passage-1' : undefined;
      const result = await commitExamImportUseCase({
        storage,
        clock,
        idGenerator,
        accountId,
        draft: {
          packageMeta: {
            title: `${validation.data.agency} — ${validation.data.role} (${validation.data.year})`,
            board: validation.data.board,
            year: validation.data.year,
            agency: validation.data.agency,
            role: validation.data.role,
            level: validation.data.level,
            format: validation.data.format,
            source: 'manual',
          },
          passages: passageTempId
            ? [
                {
                  tempId: passageTempId,
                  title: 'Texto de apoio',
                  content: validation.data.sharedPassageContent ?? '',
                  assetTempIds: [],
                },
              ]
            : [],
          assets: [],
          questions: [
            {
              tempId: 'manual-q-1',
              selected: true,
              ...(passageTempId ? { sharedPassageTempId: passageTempId } : {}),
              statement: validation.data.statement,
              alternatives: validation.data.alternatives,
              ...(validation.data.answerStatus !== 'annulled' && validation.data.officialAnswer
                ? { officialAnswer: validation.data.officialAnswer }
                : {}),
              answerStatus: validation.data.answerStatus,
              board: validation.data.board,
              year: validation.data.year,
              agency: validation.data.agency,
              role: validation.data.role,
              ...(validation.data.subjectId ? { subjectId: validation.data.subjectId } : {}),
              ...(validation.data.topicId ? { topicId: validation.data.topicId } : {}),
              assetTempIds: [],
              origin: 'real_exam',
            },
          ],
        },
      });

      resetForm();
      onSaved({ added: result.added, skippedDuplicates: result.skippedDuplicates });
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível salvar a questão manual.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,42rem)]">
        <DialogHeader>
          <DialogTitle>Adicionar questão manual</DialogTitle>
          <DialogDescription>
            Informe os dados oficiais obrigatórios da prova real para manter a deduplicação e a
            rastreabilidade.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void handleSubmit(event)} className="flex min-w-0 flex-col gap-4" noValidate>
          {errorMessage ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {errorMessage}
            </p>
          ) : null}

          <FieldGroup>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="manual-board">Banca</FieldLabel>
                <Input
                  id="manual-board"
                  value={board}
                  onChange={(event) => setBoard(event.target.value)}
                  placeholder="Ex.: FGV, CEBRASPE, FCC"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="manual-year">Ano</FieldLabel>
                <Input
                  id="manual-year"
                  type="number"
                  min={1990}
                  max={2030}
                  value={year}
                  onChange={(event) => setYear(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="manual-agency">Órgão</FieldLabel>
                <Input
                  id="manual-agency"
                  value={agency}
                  onChange={(event) => setAgency(event.target.value)}
                  placeholder="Ex.: TRF-3"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="manual-role">Cargo</FieldLabel>
                <Input
                  id="manual-role"
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                  placeholder="Ex.: Analista Judiciário"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="manual-level">Nível</FieldLabel>
                <select
                  id="manual-level"
                  value={level}
                  onChange={(event) => setLevel(event.target.value as QuestionLevel)}
                  className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                >
                  <option value="superior">Superior</option>
                  <option value="medio">Médio</option>
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor="manual-format">Formato</FieldLabel>
                <select
                  id="manual-format"
                  value={format}
                  onChange={(event) => {
                    const next = event.target.value as QuestionFormat;
                    setFormat(next);
                    setOfficialAnswer('');
                  }}
                  className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                >
                  <option value="multiple_choice_4">Múltipla escolha (A–D)</option>
                  <option value="multiple_choice_5">Múltipla escolha (A–E)</option>
                  <option value="cebraspe_tf">Certo / Errado</option>
                </select>
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="manual-passage">Texto-base compartilhado (opcional)</FieldLabel>
              <textarea
                id="manual-passage"
                rows={2}
                value={sharedPassage}
                onChange={(event) => setSharedPassage(event.target.value)}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
                placeholder="Cole aqui o texto de apoio caso a questão dependa dele."
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="manual-statement">Enunciado</FieldLabel>
              <textarea
                id="manual-statement"
                rows={3}
                value={statement}
                onChange={(event) => setStatement(event.target.value)}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
                placeholder="Digite o enunciado completo da questão real."
              />
            </Field>

            {format !== 'cebraspe_tf' ? (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-semibold text-foreground">Alternativas</span>
                {DEFAULT_MC_LETTERS.slice(0, format === 'multiple_choice_5' ? 5 : 4).map(
                  (letter) => (
                    <Field key={letter} orientation="horizontal">
                      <FieldLabel htmlFor={`manual-alt-${letter}`} className="w-8 shrink-0">
                        {letter})
                      </FieldLabel>
                      <Input
                        id={`manual-alt-${letter}`}
                        value={altValues[letter] ?? ''}
                        onChange={(event) =>
                          setAltValues((prev) => ({ ...prev, [letter]: event.target.value }))
                        }
                        placeholder={`Texto da alternativa ${letter}`}
                      />
                    </Field>
                  ),
                )}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="manual-answer-status">Status do gabarito</FieldLabel>
                <select
                  id="manual-answer-status"
                  value={answerStatus}
                  onChange={(event) => {
                    const next = event.target.value as QuestionAnswerStatus;
                    setAnswerStatus(next);
                    if (next === 'annulled') {
                      setOfficialAnswer('');
                    }
                  }}
                  className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                >
                  <option value="valid">Válida</option>
                  <option value="changed">Alterada</option>
                  <option value="annulled">Anulada</option>
                </select>
              </Field>
              <Field disabled={answerStatus === 'annulled'}>
                <FieldLabel htmlFor="manual-official-answer">Gabarito oficial</FieldLabel>
                <select
                  id="manual-official-answer"
                  value={officialAnswer}
                  disabled={answerStatus === 'annulled'}
                  onChange={(event) => setOfficialAnswer(event.target.value)}
                  className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground disabled:opacity-50"
                >
                  <option value="">Selecione…</option>
                  {format === 'cebraspe_tf' ? (
                    <>
                      <option value="C_TF">Certo</option>
                      <option value="E_TF">Errado</option>
                    </>
                  ) : (
                    DEFAULT_MC_LETTERS.slice(0, format === 'multiple_choice_5' ? 5 : 4).map(
                      (letter) => (
                        <option key={letter} value={letter}>
                          {letter}
                        </option>
                      ),
                    )
                  )}
                </select>
              </Field>
            </div>

            {subjects.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="manual-subject">Matéria (opcional)</FieldLabel>
                  <select
                    id="manual-subject"
                    value={subjectId}
                    onChange={(event) => {
                      setSubjectId(event.target.value);
                      setTopicId('');
                    }}
                    className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                  >
                    <option value="">Não vincular</option>
                    {subjects.map((subj) => (
                      <option key={subj.id} value={subj.id}>
                        {subj.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="manual-topic">Tópico (opcional)</FieldLabel>
                  <select
                    id="manual-topic"
                    value={topicId}
                    onChange={(event) => setTopicId(event.target.value)}
                    className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground"
                  >
                    <option value="">Não vincular</option>
                    {availableTopics.map((topic) => (
                      <option key={topic.id} value={topic.id}>
                        {topic.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            ) : null}
          </FieldGroup>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancelar
            </Button>
            <Button type="submit" variant="default" disabled={busy}>
              {busy ? 'Salvando…' : 'Salvar questão'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

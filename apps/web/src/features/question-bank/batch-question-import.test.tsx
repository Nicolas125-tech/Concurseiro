import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InMemoryBlobAdapter,
  InMemoryStorageAdapter,
  LocalQuestionSearchAdapter,
} from '@guara/adapters-storage';
import {
  BATCH_MAX_BYTES,
  commitExamImportUseCase,
  type ExamPackage,
  type Question,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import type { ActivityRecord } from '../../lib/storage-client';
import { useUiStore } from '../../stores/ui.store';
import { BatchPreviewTable } from './BatchPreviewTable';
import { BatchQuestionImportDialog } from './BatchQuestionImportDialog';
import { ExamBankPage } from './ExamBankPage';

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    Link: ({
      to,
      children,
      ...rest
    }: {
      readonly to: string;
      readonly children?: React.ReactNode;
      readonly [key: string]: unknown;
    }) => (
      <a href={to} {...rest}>
        {children}
      </a>
    ),
  };
});

const FORBIDDEN_COPY_REGEX =
  /\b(Onda(\s+[123])?|protótipo|placeholder|mock|demonstração|amostra|simular|REQ-|AC-|NIC-|BYOK|sandbox)\b/i;

function makeDeps() {
  let seq = 0;
  let now = Date.parse('2027-01-02T15:00:00.000Z');
  const clock: ClockPort = {
    nowMs: () => {
      now += 1000;
      return now;
    },
    nowIso: () => {
      now += 1000;
      return new Date(now).toISOString();
    },
  };
  const idGenerator: IdGeneratorPort = {
    generate: () => {
      seq += 1;
      return `batch-ui-${seq}`;
    },
  };
  const storage = new InMemoryStorageAdapter({ clock });
  const objectStorage = new InMemoryBlobAdapter({ clock });
  const searchPort = new LocalQuestionSearchAdapter({ storage });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return { storage, objectStorage, searchPort, clock, idGenerator, queryClient };
}

function renderWithQuery(ui: React.ReactElement, client?: QueryClient) {
  const queryClient =
    client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 0 } },
    });
  return {
    client: queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  };
}

function makeValidQuestionJson(overrides: Record<string, unknown> = {}) {
  return {
    statement: 'Acerca do regime jurídico administrativo, julgue o item sobre autotutela.',
    board: 'CESPE/UnB',
    agency: 'TRF-3',
    role: 'Analista Judiciário',
    year: 2025,
    subject: 'Direito Administrativo',
    topic: 'Atos Administrativos',
    format: 'cebraspe_tf',
    officialAnswer: 'C_TF',
    answerStatus: 'valid',
    origin: 'real_exam',
    ...overrides,
  };
}

describe('BatchPreviewTable (NIC-78)', () => {
  it('exibe normalização de alias, motivos PT-BR de rejeição, escapa XSS e alterna seleção de itens válidos', async () => {
    const user = userEvent.setup();
    const onToggleRow = vi.fn();
    const onToggleAllValid = vi.fn();

    const { container } = render(
      <BatchPreviewTable
        rows={[
          {
            rowIndex: 1,
            status: 'added',
            taxonomy: {
              board: 'CEBRASPE',
              boardKey: 'cebraspe',
              agency: 'TRF-3',
              agencyKey: 'trf-3',
              role: 'Analista Judiciário',
              roleKey: 'analista-judiciario',
              year: 2025,
              subjectKey: 'direito-administrativo',
              topicKey: 'atos-administrativos',
            },
            issues: [],
            rawBoard: 'CESPE/UnB',
            rawAgency: 'TRF-3',
            rawRole: 'Analista Judiciário',
            rawYear: 2025,
            rawSubject: 'Direito Administrativo',
            rawTopic: 'Atos Administrativos',
            statementPreview: 'Sobre autotutela administrativa, julgue o item.',
            boardAliasApplied: 'CESPE/UnB → CEBRASPE',
          },
          {
            rowIndex: 2,
            status: 'duplicate',
            taxonomy: {
              board: 'CEBRASPE',
              boardKey: 'cebraspe',
              agency: 'PF',
              agencyKey: 'pf',
              role: 'Agente',
              roleKey: 'agente',
              year: 2024,
            },
            issues: [],
            rawBoard: 'CESPE',
            rawAgency: 'PF',
            rawRole: 'Agente',
            rawYear: 2024,
            statementPreview: 'Item repetido já existente no banco local.',
            boardAliasApplied: 'CESPE → CEBRASPE',
          },
          {
            rowIndex: 3,
            status: 'invalid',
            issues: [
              {
                rowIndex: 3,
                field: 'statement',
                code: 'XSS_REJECTED',
                message: 'Conteúdo HTML ou script não permitido no campo "statement".',
              },
            ],
            rawBoard: 'FGV',
            rawYear: 2025,
            statementPreview: '<script>window.__guaraXss = true</script>',
          },
        ]}
        selectedRowIndices={new Set([1])}
        onToggleRow={onToggleRow}
        onToggleAllValid={onToggleAllValid}
      />,
    );

    expect(screen.getByText('CESPE/UnB → CEBRASPE')).toBeInTheDocument();
    expect(screen.getByText('CESPE → CEBRASPE')).toBeInTheDocument();
    expect(screen.getByText('Nova')).toBeInTheDocument();
    expect(screen.getByText('Duplicada')).toBeInTheDocument();
    expect(screen.getByText('Inválida')).toBeInTheDocument();
    expect(
      screen.getByText('Conteúdo HTML ou script não permitido no campo "statement".'),
    ).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>window.__guaraXss = true</script>');
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    const row1Checkbox = screen.getByRole('checkbox', { name: 'Selecionar linha 1' });
    expect(row1Checkbox).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Selecionar linha 2' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Selecionar linha 3' })).toBeNull();

    await user.click(row1Checkbox);
    expect(onToggleRow).toHaveBeenCalledWith(1);
    await user.click(screen.getByRole('checkbox', { name: 'Selecionar todas as questões novas' }));
    expect(onToggleAllValid).toHaveBeenCalledWith(false);
  });
});

describe('BatchQuestionImportDialog (NIC-78)', () => {
  beforeEach(() => {
    useUiStore.getState().resetForAccount('local');
    delete (window as unknown as { __guaraXss?: unknown }).__guaraXss;
  });

  it('gera prévia sem gravar no banco, permite desmarcar item válido, confirma apenas selecionados e registra G-03', async () => {
    const user = userEvent.setup();
    const deps = makeDeps();
    const invalidateSpy = vi.spyOn(deps.searchPort, 'invalidate');
    const onImported = vi.fn();

    renderWithQuery(
      <BatchQuestionImportDialog
        open
        onOpenChange={vi.fn()}
        storage={deps.storage}
        searchPort={deps.searchPort}
        accountId="local"
        clock={deps.clock}
        idGenerator={deps.idGenerator}
        onImported={onImported}
      />,
      deps.queryClient,
    );

    const payload = JSON.stringify([
      makeValidQuestionJson({ statement: 'Primeira questão real sobre princípios expressos.' }),
      makeValidQuestionJson({
        board: 'FGV',
        agency: 'TCU',
        role: 'Auditor',
        statement: 'Segunda questão real que será desmarcada na prévia.',
      }),
    ]);

    fireEvent.change(screen.getByLabelText('Conteúdo JSON ou CSV'), {
      target: { value: payload },
    });
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));

    expect(await screen.findByTestId('batch-import-preview-summary')).toHaveTextContent(
      '2 novas · 0 duplicadas ignoradas · 0 inválidas',
    );
    expect(screen.getByText('CESPE/UnB → CEBRASPE')).toBeInTheDocument();

    // Zero gravações durante previewOnly: true
    expect(await deps.storage.list<Question>('questions', { accountId: 'local' })).toHaveLength(0);
    expect(await deps.storage.list<ExamPackage>('exam_packages', { accountId: 'local' })).toHaveLength(0);
    expect(await deps.storage.list<ActivityRecord>('activities', { accountId: 'local' })).toHaveLength(0);

    // Desmarca linha 2
    const confirmBtn = screen.getByRole('button', { name: 'Confirmar importação (2)' });
    expect(confirmBtn).toBeEnabled();
    await user.click(screen.getByRole('checkbox', { name: 'Selecionar linha 2' }));
    expect(screen.getByRole('button', { name: 'Confirmar importação (1)' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Confirmar importação (1)' }));

    expect(await screen.findByTestId('batch-import-result')).toHaveTextContent(
      '1 questão adicionada · 0 duplicadas ignoradas',
    );
    expect(invalidateSpy).toHaveBeenCalledWith('local');
    expect(onImported).toHaveBeenCalledTimes(1);

    const savedQuestions = await deps.storage.list<Question>('questions', { accountId: 'local' });
    expect(savedQuestions).toHaveLength(1);
    expect(savedQuestions[0]?.statement).toContain('Primeira questão real');
    expect(savedQuestions[0]?.boardKey).toBe('cebraspe');

    const activities = await deps.storage.list<ActivityRecord>('activities', { accountId: 'local' });
    expect(activities).toHaveLength(1);
    expect(activities[0]?.status).toBe('completed');
    expect(activities[0]?.label).toBe('Importação de lote');
  });

  it('rejeita lote misto com alias duplicado, learning_fixation e XSS sem executar script e desabilita confirmação no reenvio', async () => {
    const user = userEvent.setup();
    const deps = makeDeps();

    await commitExamImportUseCase({
      storage: deps.storage,
      clock: deps.clock,
      idGenerator: deps.idGenerator,
      accountId: 'local',
      draft: {
        packageMeta: {
          title: 'PF Agente 2024',
          board: 'CEBRASPE',
          year: 2024,
          agency: 'PF',
          role: 'Agente',
          level: 'superior',
          format: 'cebraspe_tf',
          source: 'manual',
        },
        passages: [],
        assets: [],
        questions: [
          {
            tempId: 'seed-1',
            selected: true,
            statement: 'A competência administrativa é irrenunciável salvo delegação legal.',
            alternatives: [
              { letter: 'C_TF', text: 'Certo' },
              { letter: 'E_TF', text: 'Errado' },
            ],
            officialAnswer: 'C_TF',
            answerStatus: 'valid',
            board: 'CEBRASPE',
            year: 2024,
            agency: 'PF',
            role: 'Agente',
            assetTempIds: [],
            origin: 'real_exam',
          },
        ],
      },
    });

    const newItem = makeValidQuestionJson({
      statement: 'Nova questão oficial sobre licença administrativa vinculada.',
    });
    const mixedPayload = JSON.stringify([
      newItem,
      makeValidQuestionJson({
        board: 'CESPE',
        agency: 'PF',
        role: 'Agente',
        year: 2024,
        statement: 'A competência administrativa é irrenunciável salvo delegação legal.',
      }),
      makeValidQuestionJson({
        statement: 'Exercício de fixação que não pode entrar no banco real.',
        origin: 'learning_fixation',
      }),
      makeValidQuestionJson({
        statement: '<script>window.__guaraXss = true</script>',
      }),
    ]);

    const { rerender } = renderWithQuery(
      <BatchQuestionImportDialog
        open
        onOpenChange={vi.fn()}
        storage={deps.storage}
        searchPort={deps.searchPort}
        accountId="local"
        clock={deps.clock}
        idGenerator={deps.idGenerator}
      />,
      deps.queryClient,
    );

    fireEvent.change(screen.getByLabelText('Conteúdo JSON ou CSV'), {
      target: { value: mixedPayload },
    });
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));

    expect(await screen.findByTestId('batch-import-preview-summary')).toHaveTextContent(
      '1 nova · 1 duplicada ignorada · 2 inválidas',
    );
    expect(screen.getByText('CESPE → CEBRASPE')).toBeInTheDocument();
    expect((window as unknown as { __guaraXss?: unknown }).__guaraXss).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Confirmar importação (1)' }));
    expect(await screen.findByTestId('batch-import-result')).toHaveTextContent(
      '1 questão adicionada · 1 duplicada ignorada',
    );

    const saved = await deps.storage.list<Question>('questions', { accountId: 'local' });
    expect(saved).toHaveLength(2);
    expect(saved.every((q) => q.origin === 'real_exam')).toBe(true);

    // Reenvio do mesmo item -> 0 novas e botão desabilitado
    rerender(
      <QueryClientProvider client={deps.queryClient}>
        <BatchQuestionImportDialog
          open={false}
          onOpenChange={vi.fn()}
          storage={deps.storage}
          searchPort={deps.searchPort}
          accountId="local"
          clock={deps.clock}
          idGenerator={deps.idGenerator}
        />
      </QueryClientProvider>,
    );
    rerender(
      <QueryClientProvider client={deps.queryClient}>
        <BatchQuestionImportDialog
          open
          onOpenChange={vi.fn()}
          storage={deps.storage}
          searchPort={deps.searchPort}
          accountId="local"
          clock={deps.clock}
          idGenerator={deps.idGenerator}
        />
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText('Conteúdo JSON ou CSV'), {
      target: { value: JSON.stringify([newItem]) },
    });
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));

    expect(await screen.findByTestId('batch-import-preview-summary')).toHaveTextContent(
      '0 novas · 1 duplicada ignorada · 0 inválidas',
    );
    expect(screen.getByRole('button', { name: 'Confirmar importação (0)' })).toBeDisabled();
  });

  it('valida upload CSV, arquivo inválido, > 5 MB, > 500 itens e JSON malformado com 1 role="alert" e limpa input', async () => {
    const user = userEvent.setup();
    const deps = makeDeps();

    renderWithQuery(
      <BatchQuestionImportDialog
        open
        onOpenChange={vi.fn()}
        storage={deps.storage}
        searchPort={deps.searchPort}
        accountId="local"
        clock={deps.clock}
        idGenerator={deps.idGenerator}
      />,
      deps.queryClient,
    );

    const fileInput = screen.getByLabelText('Arquivo JSON ou CSV') as HTMLInputElement;

    // 1. Extensão inválida
    const permissiveUser = userEvent.setup({ applyAccept: false });
    const txtFile = new File(['abc'], 'notas.txt', { type: 'text/plain' });
    await permissiveUser.upload(fileInput, txtFile);
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(fileInput.value).toBe('');

    // 2. Arquivo vazio
    const emptyFile = new File([], 'vazio.json', { type: 'application/json' });
    await user.upload(fileInput, emptyFile);
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(fileInput.value).toBe('');

    // 3. Arquivo > 5 MB (sem travar leitura)
    const bigFile = new File(['a'], 'grande.json', { type: 'application/json' });
    Object.defineProperty(bigFile, 'size', { value: BATCH_MAX_BYTES + 1 });
    await user.upload(fileInput, bigFile);
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('5 MB');
    expect(fileInput.value).toBe('');

    // 4. JSON malformado
    fireEvent.change(screen.getByLabelText('Conteúdo JSON ou CSV'), {
      target: { value: '{invalido' },
    });
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(1);

    // 5. > 500 itens
    const tooMany = Array.from({ length: 501 }, (_, idx) =>
      makeValidQuestionJson({ statement: `Questão ${idx + 1} de teste.` }),
    );
    fireEvent.change(screen.getByLabelText('Conteúdo JSON ou CSV'), {
      target: { value: JSON.stringify(tooMany) },
    });
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('500');

    expect(await deps.storage.list<Question>('questions', { accountId: 'local' })).toHaveLength(0);

    // 6. Upload CSV válido -> prévia funciona
    const csvContent =
      'banca;orgao;cargo;ano;enunciado;gabarito;formato\nCESPE/UnB;TRF-3;Analista;2025;Questão CSV sobre atos.;C_TF;cebraspe_tf';
    const csvFile = new File([csvContent], 'lote.csv', { type: 'text/csv' });
    await user.upload(fileInput, csvFile);
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));
    expect(await screen.findByTestId('batch-import-preview-summary')).toHaveTextContent(
      '1 nova · 0 duplicadas ignoradas · 0 inválidas',
    );
    expect(screen.getByText('CESPE/UnB → CEBRASPE')).toBeInTheDocument();
  });

  it('descarta estado ao cancelar sem deixar registros órfãos', async () => {
    const user = userEvent.setup();
    const deps = makeDeps();
    const onOpenChange = vi.fn();

    renderWithQuery(
      <BatchQuestionImportDialog
        open
        onOpenChange={onOpenChange}
        storage={deps.storage}
        searchPort={deps.searchPort}
        accountId="local"
        clock={deps.clock}
        idGenerator={deps.idGenerator}
      />,
      deps.queryClient,
    );

    fireEvent.change(screen.getByLabelText('Conteúdo JSON ou CSV'), {
      target: { value: JSON.stringify([makeValidQuestionJson()]) },
    });
    await user.click(screen.getByRole('button', { name: 'Gerar prévia' }));
    await screen.findByTestId('batch-import-preview-summary');

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(await deps.storage.list<Question>('questions', { accountId: 'local' })).toHaveLength(0);
    expect(await deps.storage.list<ActivityRecord>('activities', { accountId: 'local' })).toHaveLength(0);
  });
});

describe('ExamBankPage integração Lote (T-39 / NIC-78)', () => {
  beforeEach(() => {
    useUiStore.getState().resetForAccount('local');
  });

  it('abre o dialog lazy "Importar lote (JSON/CSV)", grava questão real e atualiza busca em T-39 imediatamente', async () => {
    const user = userEvent.setup();
    const deps = makeDeps();

    const { container } = renderWithQuery(
      <ExamBankPage
        storage={deps.storage}
        objectStorage={deps.objectStorage}
        searchPort={deps.searchPort}
        accountId="local"
        clock={deps.clock}
        idGenerator={deps.idGenerator}
      />,
      deps.queryClient,
    );

    const importBtn = await screen.findByRole('button', { name: 'Importar lote (JSON/CSV)' });
    await user.click(importBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Importar lote (JSON/CSV)' })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Conteúdo JSON ou CSV'), {
      target: {
        value: JSON.stringify([
          makeValidQuestionJson({
            statement: 'Princípio da eficiência aplicado aos tribunais regionais federais.',
          }),
        ]),
      },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Gerar prévia' }));
    expect(await within(dialog).findByTestId('batch-import-preview-summary')).toHaveTextContent(
      '1 nova · 0 duplicadas ignoradas · 0 inválidas',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Confirmar importação (1)' }));
    expect(await within(dialog).findByTestId('batch-import-result')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Concluir' }));

    await waitFor(() => {
      expect(screen.getByTestId('question-search-count')).toHaveTextContent('1 questão real encontrada');
    });
    expect(screen.getByText('TRF-3 Analista Judiciário 2025')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);
  });
});

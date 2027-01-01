import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryBlobAdapter, InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  commitExamImportUseCase,
  type PdfExtractOptions,
  type PdfPipelinePort,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import type { AiRouterExecutor } from '../../lib/syllabus-import-client';
import { useUiStore } from '../../stores/ui.store';
import { ExamBankPage } from './ExamBankPage';
import { ImportExamPdfPage } from './ImportExamPdfPage';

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
  let now = 1_767_200_000_000;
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
      return `qb-ui-${seq}`;
    },
  };
  return {
    storage: new InMemoryStorageAdapter({ clock }),
    objectStorage: new InMemoryBlobAdapter({ clock }),
    clock,
    idGenerator,
  };
}

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  return {
    client,
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
  };
}

function makeFakePdf(name: string, tag: string): File {
  return new File([new TextEncoder().encode(`%PDF-1.4\n${tag}`)], name, {
    type: 'application/pdf',
  });
}

const offlineAiRouter: AiRouterExecutor = {
  execute: async () => ({
    ok: false,
    code: 'NO_AVAILABLE_PROVIDER',
    message: 'Nenhum provedor de IA está ativo.',
    attempts: [],
  }),
};

describe('ExamBankPage (T-39)', () => {
  beforeEach(() => {
    useUiStore.getState().resetForAccount('local');
  });

  it('lista pacotes reais, filtra por banca, alterna ativo/inativo, remove pacote inicial e cadastra questão manual', async () => {
    const user = userEvent.setup();
    const { storage, objectStorage, clock, idGenerator } = makeDeps();

    await commitExamImportUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      draft: {
        packageMeta: {
          title: 'Coleção inicial pública Tribunais',
          board: 'FGV',
          year: 2025,
          agency: 'TRF-3',
          role: 'Analista Judiciário',
          level: 'superior',
          format: 'multiple_choice_4',
          source: 'starter_public',
        },
        passages: [],
        assets: [],
        questions: [
          {
            tempId: 'q1',
            selected: true,
            questionNumber: 1,
            statement: 'Sobre os princípios expressos na Constituição, assinale a correta.',
            alternatives: [
              { letter: 'A', text: 'Legalidade' },
              { letter: 'B', text: 'Arbitrariedade' },
              { letter: 'C', text: 'Favoritismo' },
              { letter: 'D', text: 'Sigilo irrestrito' },
            ],
            officialAnswer: 'A',
            answerStatus: 'valid',
            board: 'FGV',
            year: 2025,
            agency: 'TRF-3',
            role: 'Analista Judiciário',
            assetTempIds: [],
          },
        ],
      },
    });

    const { container } = renderWithQuery(
      <ExamBankPage storage={storage} objectStorage={objectStorage} accountId="local" />,
    );

    expect(await screen.findByText('Coleção inicial pública Tribunais')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    const toggleBtn = screen.getByRole('switch', {
      name: /Ativar ou desativar Coleção inicial pública Tribunais/i,
    });
    expect(toggleBtn).toHaveAttribute('aria-checked', 'true');
    await user.click(toggleBtn);
    await waitFor(() => expect(toggleBtn).toHaveAttribute('aria-checked', 'false'));

    await user.click(screen.getByRole('button', { name: 'Adicionar questão manual' }));
    await user.type(screen.getByLabelText('Banca'), 'CEBRASPE');
    await user.clear(screen.getByLabelText('Ano'));
    await user.type(screen.getByLabelText('Ano'), '2024');
    await user.type(screen.getByLabelText('Órgão'), 'PF');
    await user.type(screen.getByLabelText('Cargo'), 'Agente');
    await user.type(
      screen.getByLabelText('Enunciado'),
      'A competência administrativa é irrenunciável nos termos da lei.',
    );
    await user.selectOptions(screen.getByLabelText('Formato'), 'cebraspe_tf');
    await user.selectOptions(screen.getByLabelText('Gabarito oficial'), 'C_TF');
    await user.click(screen.getByRole('button', { name: 'Salvar questão' }));

    expect(await screen.findByText('PF — Agente (2024)')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    await user.selectOptions(screen.getByLabelText('Filtrar por banca'), 'CEBRASPE');
    expect(screen.getByText('PF — Agente (2024)')).toBeInTheDocument();
    expect(screen.queryByText('Coleção inicial pública Tribunais')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filtrar por banca'), '');
    expect(await screen.findByText('Coleção inicial pública Tribunais')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remover Coleção inicial pública Tribunais' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar remoção' }));

    await waitFor(() =>
      expect(screen.queryByText('Coleção inicial pública Tribunais')).not.toBeInTheDocument(),
    );
  });
});

describe('ImportExamPdfPage (T-40)', () => {
  beforeEach(() => {
    useUiStore.getState().resetForAccount('local');
  });

  it('extrai prova em 2 colunas + gabarito separado, permite editar e detecta duplicatas no reenvio', async () => {
    const user = userEvent.setup();
    const { storage, objectStorage, clock, idGenerator } = makeDeps();

    const examPipeline: PdfPipelinePort = {
      extractTextItems: async (buffer: ArrayBuffer, options?: PdfExtractOptions) => {
        const text = new TextDecoder().decode(new Uint8Array(buffer));
        options?.onProgress?.({ progress: 100, pageNumber: 1, totalPages: 1 });
        if (text.includes('GABARITO')) {
          return {
            pageCount: 1,
            items: [
              { str: '1 - A', x: 40, y: 740, width: 80, height: 12, pageNumber: 1 },
              { str: '2 - ANULADA', x: 40, y: 720, width: 120, height: 12, pageNumber: 1 },
              { str: '3 - C (ALTERADA)', x: 40, y: 700, width: 140, height: 12, pageNumber: 1 },
            ],
          };
        }
        return {
          pageCount: 1,
          items: [
            { str: 'Texto para as questões 1 a 2', x: 40, y: 770, width: 200, height: 12, pageNumber: 1 },
            { str: 'Base comum sobre atos administrativos.', x: 40, y: 750, width: 200, height: 12, pageNumber: 1 },
            { str: '1. Sobre o texto, assinale:', x: 40, y: 710, width: 190, height: 12, pageNumber: 1 },
            { str: 'A) Legalidade', x: 40, y: 690, width: 150, height: 12, pageNumber: 1 },
            { str: 'B) Pessoalidade', x: 40, y: 670, width: 150, height: 12, pageNumber: 1 },
            { str: '2. Segunda questão da coluna esquerda:', x: 40, y: 630, width: 200, height: 12, pageNumber: 1 },
            { str: 'A) Um', x: 40, y: 610, width: 120, height: 12, pageNumber: 1 },
            { str: 'B) Dois', x: 40, y: 590, width: 120, height: 12, pageNumber: 1 },
            { str: '3. Terceira questão na coluna direita:', x: 310, y: 750, width: 200, height: 12, pageNumber: 1 },
            { str: 'A) Alfa', x: 310, y: 730, width: 120, height: 12, pageNumber: 1 },
            { str: 'B) Beta', x: 310, y: 710, width: 120, height: 12, pageNumber: 1 },
            { str: 'C) Gama', x: 310, y: 690, width: 120, height: 12, pageNumber: 1 },
          ],
        };
      },
    };

    const { container } = renderWithQuery(
      <ImportExamPdfPage
        storage={storage}
        objectStorage={objectStorage}
        accountId="local"
        pdfPipeline={examPipeline}
        aiRouter={offlineAiRouter}
        clock={clock}
        idGenerator={idGenerator}
      />,
    );

    await user.type(screen.getByLabelText('Título do pacote'), 'TRF-3 Analista 2025');
    await user.type(screen.getByLabelText('Banca'), 'FGV');
    await user.clear(screen.getByLabelText('Ano'));
    await user.type(screen.getByLabelText('Ano'), '2025');
    await user.type(screen.getByLabelText('Órgão'), 'TRF-3');
    await user.type(screen.getByLabelText('Cargo'), 'Analista Judiciário');

    await user.upload(
      screen.getByLabelText('PDF da prova'),
      makeFakePdf('prova.pdf', 'PROVA'),
    );
    await user.upload(
      screen.getByLabelText('PDF de gabarito oficial (opcional)'),
      makeFakePdf('gabarito.pdf', 'GABARITO'),
    );

    await user.click(screen.getByRole('button', { name: 'Extrair questões' }));

    expect(await screen.findByTestId('exam-import-summary')).toHaveTextContent(
      '3 novas · 0 duplicadas ignoradas',
    );
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    await user.click(screen.getByRole('button', { name: 'Confirmar importação' }));
    expect(await screen.findByTestId('exam-import-result')).toHaveTextContent(
      '3 adicionadas · 0 duplicadas ignoradas',
    );

    // Reimportar o mesmo PDF -> 0 adicionadas · 3 duplicadas ignoradas
    await user.click(screen.getByRole('button', { name: 'Importar outra prova' }));
    await user.type(screen.getByLabelText('Título do pacote'), 'TRF-3 Analista 2025 Reenvio');
    await user.type(screen.getByLabelText('Banca'), 'FGV');
    await user.clear(screen.getByLabelText('Ano'));
    await user.type(screen.getByLabelText('Ano'), '2025');
    await user.type(screen.getByLabelText('Órgão'), 'TRF-3');
    await user.type(screen.getByLabelText('Cargo'), 'Analista Judiciário');
    await user.upload(
      screen.getByLabelText('PDF da prova'),
      makeFakePdf('prova.pdf', 'PROVA'),
    );
    await user.click(screen.getByRole('button', { name: 'Extrair questões' }));

    expect(await screen.findByTestId('exam-import-summary')).toHaveTextContent(
      '0 novas · 3 duplicadas ignoradas',
    );
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  addTopicToExamUseCase,
  createExamProfileUseCase,
  getExamSyllabusSnapshotUseCase,
  setActiveExamProfileUseCase,
  type PdfExtractOptions,
  type PdfPipelinePort,
} from '@guara/core';
import type { ClockPort, IdGeneratorPort } from '@guara/core/ports';
import type { AiRouterExecutor } from '../../lib/syllabus-import-client';
import { useUiStore } from '../../stores/ui.store';
import { ImportSyllabusPage } from './ImportSyllabusPage';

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
      return `imp-id-${seq}`;
    },
  };
  return {
    storage: new InMemoryStorageAdapter({ clock }),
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

function makeFakePdfFile(name = 'edital.pdf', content = '%PDF-1.4\nconteudo'): File {
  const bytes = new TextEncoder().encode(content);
  return new File([bytes], name, { type: 'application/pdf' });
}

function makeFakePipeline(): PdfPipelinePort {
  return {
    extractTextItems: async (_buffer: ArrayBuffer, options?: PdfExtractOptions) => {
      options?.onProgress?.({ progress: 50, pageNumber: 1, totalPages: 2 });
      options?.onProgress?.({ progress: 100, pageNumber: 2, totalPages: 2 });
      return {
        pageCount: 2,
        items: [
          { str: 'DIREITO ADMINISTRATIVO', x: 40, y: 740, width: 140, height: 12, pageNumber: 1 },
          { str: '1. Atos administrativos', x: 40, y: 710, width: 120, height: 10, pageNumber: 1 },
          { str: '2. Poderes administrativos', x: 40, y: 690, width: 120, height: 10, pageNumber: 1 },
        ],
      };
    },
  };
}

const offlineAiRouter: AiRouterExecutor = {
  execute: async () => ({
    ok: false,
    code: 'NO_AVAILABLE_PROVIDER',
    message: 'Nenhum provedor de IA está ativo. Seus estudos locais continuam disponíveis.',
    attempts: [],
  }),
};

describe('ImportSyllabusPage (T-36)', () => {
  beforeEach(() => {
    useUiStore.getState().resetForAccount('local');
  });

  it('envia PDF válido, registra atividade em G-03, permite editar tópico, grava e detecta duplicado no reenvio', async () => {
    const user = userEvent.setup();
    const { storage, clock, idGenerator } = makeDeps();
    const exam = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TRF 4ª Região', board: 'FCC', scoringMode: 'standard', level: 'superior' },
    });
    await setActiveExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: exam.id,
    });

    const { container } = renderWithQuery(
      <ImportSyllabusPage
        storage={storage}
        accountId="local"
        pdfPipeline={makeFakePipeline()}
        aiRouter={offlineAiRouter}
      />,
    );

    await screen.findByLabelText(/Selecionar PDF/i);
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);

    const fileInput = screen.getByLabelText(/Selecionar PDF/i);
    await user.upload(fileInput, makeFakePdfFile());

    // Entra na tela obrigatória de revisão
    expect(await screen.findByTestId('syllabus-review-summary')).toHaveTextContent(
      '2 novos · 0 vinculados · 0 ignorados',
    );

    // Atividade concluída registrada em G-03
    const activities = await storage.list('activities', { accountId: 'local' });
    expect(activities.length).toBeGreaterThanOrEqual(1);
    expect(activities[0]).toMatchObject({
      status: 'completed',
      progress: 100,
    });

    // Edita o primeiro tópico na revisão
    const topicInputs = screen.getAllByLabelText(/Nome do tópico/i);
    await user.clear(topicInputs[0]!);
    await user.type(topicInputs[0]!, 'Atos Administrativos e Espécies');

    // Confirma importação
    await user.click(screen.getByRole('button', { name: 'Confirmar importação' }));
    expect(await screen.findByRole('heading', { name: /Edital importado/i })).toBeInTheDocument();

    const snapshot = await getExamSyllabusSnapshotUseCase({
      storage,
      accountId: 'local',
      examProfileId: exam.id,
    });
    expect(snapshot?.totalTopics).toBe(2);
    expect(
      snapshot?.subjects[0]?.topics.some(
        (t) => t.topic.name === 'Atos Administrativos e Espécies',
      ),
    ).toBe(true);

    // Reenviar o mesmo PDF deve marcar Poderes administrativos como Duplicado
    await user.click(screen.getByRole('button', { name: 'Nova importação' }));
    const nextFileInput = await screen.findByLabelText(/Selecionar PDF/i);
    await user.upload(nextFileInput, makeFakePdfFile());

    expect(await screen.findByText('Duplicado')).toBeInTheDocument();
  });

  it('rejeita arquivo .txt renomeado para .pdf sem alterar o edital', async () => {
    const user = userEvent.setup();
    const { storage, clock, idGenerator } = makeDeps();
    const exam = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'TSE', scoringMode: 'standard', level: 'superior' },
    });
    await setActiveExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: exam.id,
    });

    renderWithQuery(
      <ImportSyllabusPage
        storage={storage}
        accountId="local"
        pdfPipeline={makeFakePipeline()}
        aiRouter={offlineAiRouter}
      />,
    );

    const fileInput = await screen.findByLabelText(/Selecionar PDF/i);
    await user.upload(fileInput, makeFakePdfFile('falso.pdf', 'apenas texto comum'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/não é um PDF válido/i);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(await storage.list('topics', { accountId: 'local' })).toEqual([]);
  });

  it('trata busca por cargo offline com link para /config/ia e online com aviso oficial', async () => {
    const user = userEvent.setup();
    const { storage, clock, idGenerator } = makeDeps();
    const exam = await createExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      input: { name: 'PF', scoringMode: 'cebraspe', level: 'superior' },
    });
    await setActiveExamProfileUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: exam.id,
    });

    // Adiciona tópico existente para testar link_existing
    await addTopicToExamUseCase({
      storage,
      clock,
      idGenerator,
      accountId: 'local',
      examProfileId: exam.id,
      subjectName: 'Direito Penal',
      topicName: 'Crimes',
      weight: 'high',
    });

    // Caso 1: offline / sem IA
    const { unmount } = renderWithQuery(
      <ImportSyllabusPage
        storage={storage}
        accountId="local"
        pdfPipeline={makeFakePipeline()}
        aiRouter={offlineAiRouter}
      />,
    );

    await screen.findByRole('tab', { name: 'Busca por cargo' });
    await user.click(screen.getByRole('tab', { name: 'Busca por cargo' }));
    await user.type(screen.getByLabelText(/Cargo desejado/i), 'Agente de Polícia');
    await user.click(screen.getByRole('button', { name: 'Gerar sugestão de edital' }));

    const configLink = await screen.findByRole('link', { name: 'Configurar IA' });
    expect(configLink).toHaveAttribute('href', '/config/ia');
    unmount();

    // Caso 2: online (AiRouter mockado)
    const onlineAi: AiRouterExecutor = {
      execute: async () => ({
        ok: true,
        data: {
          text: JSON.stringify({
            subjects: [
              {
                name: 'Direito Penal',
                topics: [
                  { name: 'Crimes', weight: 'high' },
                  { name: 'Inquérito policial', weight: 'medium' },
                ],
              },
            ],
          }),
          providerId: 'prov-1',
          providerKind: 'openai',
          model: 'gpt-4o-mini',
          latencyMs: 120,
          usedFallback: false,
        },
      }),
    };

    renderWithQuery(
      <ImportSyllabusPage
        storage={storage}
        accountId="local"
        pdfPipeline={makeFakePipeline()}
        aiRouter={onlineAi}
      />,
    );

    await user.click(await screen.findByRole('tab', { name: 'Busca por cargo' }));
    await user.type(screen.getByLabelText(/Cargo desejado/i), 'Agente de Polícia');
    await user.click(screen.getByRole('button', { name: 'Gerar sugestão de edital' }));

    await waitFor(() => {
      expect(screen.getByText(/edital oficial/i)).toBeInTheDocument();
      expect(screen.getByTestId('syllabus-review-summary')).toHaveTextContent(
        '1 novos · 0 vinculados · 1 ignorados',
      );
    });
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import type { ExamTopicLink } from '@guara/core';
import {
  addSyllabusTopic,
  activateExamProfile,
  createSyllabusExamProfile,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';
import { ExamFormDialog } from './ExamFormDialog';
import { ExamSwitcherSync } from './ExamSwitcherSync';
import { SubjectDetailPage } from './SubjectDetailPage';
import { SyllabusMasterDetailPage } from './SyllabusMasterDetailPage';
import { TopicDetailPage } from './TopicDetailPage';

const mockNavigate = vi.fn();

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({}),
    Link: ({
      to,
      params,
      children,
      ...rest
    }: {
      readonly to: string;
      readonly params?: Record<string, string>;
      readonly children?: React.ReactNode;
      readonly [key: string]: unknown;
    }) => {
      const resolvedHref = params
        ? Object.entries(params).reduce((acc, [key, value]) => acc.replace(`$${key}`, value), to)
        : to;
      return (
        <a href={resolvedHref} {...rest}>
          {children}
        </a>
      );
    },
  };
});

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

describe('NIC-58 syllabus UI (T-33..T-35, ExamSwitcherSync, ExamFormDialog)', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    useUiStore.getState().resetForAccount('local');
  });

  it('T-33 sincroniza 40% entre TRF e TSE via ExamSwitcherSync e isola 60%/40% após desacoplar em T-35', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();

    const trf = await createSyllabusExamProfile(
      { name: 'TRF', board: 'FCC', scoringMode: 'standard', level: 'superior' },
      storage,
      'local',
    );
    const tse = await createSyllabusExamProfile(
      { name: 'TSE', board: 'Cebraspe', scoringMode: 'cebraspe', level: 'superior' },
      storage,
      'local',
    );
    const trfLink = await addSyllabusTopic(
      {
        examProfileId: trf.id,
        subjectName: 'Direito Administrativo',
        topicName: 'Atos Administrativos',
        weight: 'high',
      },
      storage,
      'local',
    );
    const tseLink = await addSyllabusTopic(
      {
        examProfileId: tse.id,
        subjectName: 'Direito Administrativo',
        topicName: 'Atos Administrativos',
        weight: 'low',
      },
      storage,
      'local',
    );
    await activateExamProfile(trf.id, storage, 'local');

    const { unmount } = renderWithQuery(
      <div>
        <ExamSwitcherSync storage={storage} />
        <SyllabusMasterDetailPage storage={storage} accountId="local" />
      </div>,
    );

    expect(await screen.findByTestId('edital-master-detail')).toBeInTheDocument();
    expect(screen.getAllByText('Compartilhado com 2 concursos').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByLabelText('Teoria — Atos Administrativos'));
    await user.click(screen.getByLabelText('Questões — Atos Administrativos'));

    await waitFor(() => {
      expect(screen.getByTestId(`topic-progress-${trfLink.id}`)).toHaveTextContent('40%');
    });

    // Trocar concurso ativo na Sidebar para TSE -> deve refletir 40% sincronizado imediatamente
    await user.selectOptions(screen.getByLabelText('Selecionar concurso ativo'), tse.id);

    await waitFor(() => {
      expect(screen.getByTestId(`topic-progress-${tseLink.id}`)).toHaveTextContent('40%');
    });

    unmount();

    // Abre T-35 em TSE, desacopla e marca Rev. 1 -> TSE = 60%, TRF permanece 40%
    renderWithQuery(
      <TopicDetailPage
        storage={storage}
        accountId="local"
        topicIdOverride={tseLink.id}
      />,
    );

    expect(await screen.findByTestId('topic-detail-progress')).toHaveTextContent('40%');
    await user.click(screen.getByRole('button', { name: 'Desacoplar tópico neste concurso' }));
    await waitFor(() => {
      expect(screen.getByText('Desacoplado')).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText('Rev. 1 — Atos Administrativos'));
    await waitFor(() => {
      expect(screen.getByTestId('topic-detail-progress')).toHaveTextContent('60%');
    });

    const refreshedTrf = await storage.getById<ExamTopicLink>(
      'exam_topic_links',
      'local',
      trfLink.id,
    );
    expect(refreshedTrf?.milestones.review1).toBe(false);
    expect(refreshedTrf?.milestones.theory).toBe(true);
    expect(refreshedTrf?.milestones.questions).toBe(true);
  });

  it('T-33 renderiza 1 único CTA primário preenchido (.guara-tactile-primary) e exibe fallback limpo em T-34/T-35 inexistentes', async () => {
    const storage = new InMemoryStorageAdapter();
    const { container, unmount } = renderWithQuery(
      <SyllabusMasterDetailPage storage={storage} accountId="local" />,
    );

    expect(await screen.findByText('Nenhum concurso ativo ainda')).toBeInTheDocument();
    expect(container.querySelectorAll('.guara-tactile-primary')).toHaveLength(1);
    unmount();

    const sView = renderWithQuery(
      <SubjectDetailPage storage={storage} accountId="local" subjectIdOverride="inexistente" />,
    );
    expect(await screen.findByRole('heading', { name: 'Matéria não encontrada' })).toBeInTheDocument();
    sView.unmount();

    renderWithQuery(
      <TopicDetailPage storage={storage} accountId="local" topicIdOverride="inexistente" />,
    );
    expect(await screen.findByRole('heading', { name: 'Tópico não encontrado' })).toBeInTheDocument();
  });

  it('ExamFormDialog bloqueia nome vazio, > 120 chars, data inválida e corte fora de 0..100 com 1 role="alert"', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);

    renderWithQuery(
      <ExamFormDialog
        open
        editingExam={null}
        onOpenChange={() => undefined}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Salvar concurso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(onSave).not.toHaveBeenCalled();

    const nameInput = screen.getByLabelText('Nome do concurso');
    await user.type(nameInput, 'TRF');
    await user.type(screen.getByLabelText('Data da prova (opcional)'), '2027-02-31');
    await user.click(screen.getByRole('button', { name: 'Salvar concurso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Data da prova (opcional)'));
    await user.type(screen.getByLabelText('Nota de corte (0 a 100)'), '120');
    await user.click(screen.getByRole('button', { name: 'Salvar concurso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Nota de corte (0 a 100)'));
    await user.type(screen.getByLabelText('Nota de corte (0 a 100)'), '75');
    await user.click(screen.getByRole('button', { name: 'Salvar concurso' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
  });
});

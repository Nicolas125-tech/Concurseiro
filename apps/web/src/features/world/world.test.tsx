import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import type { ExamProfileRecord } from '@guara/core';
import type { ClockPort } from '@guara/core/ports';
import { useUiStore } from '../../stores/ui.store';
import { MyExamsPage } from './MyExamsPage';
import { NewsPlaceholderPage } from './NewsPlaceholderPage';
import { RadarPlaceholderPage } from './RadarPlaceholderPage';

const mockNavigate = vi.fn();

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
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

class FixedClockAdapter implements ClockPort {
  private readonly iso: string;

  constructor(iso: string) {
    this.iso = iso;
  }

  nowMs(): number {
    return Date.parse(this.iso);
  }

  nowIso(): string {
    return this.iso;
  }
}

const FORBIDDEN_COPY_REGEX =
  /\b(Onda(\s+[123])?|protótipo|placeholder|mock|demonstração|amostra|REQ-|AC-|NIC-|BYOK|sandbox)\b/i;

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

function makeExam(
  overrides: Partial<ExamProfileRecord> & Pick<ExamProfileRecord, 'id' | 'name'>,
): ExamProfileRecord {
  return {
    accountId: 'local',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    deletedAt: null,
    revision: 1,
    category: 'Tribunais',
    questionFormat: 'auto',
    targetExam: overrides.name,
    level: 'superior',
    aiGuidelines: '',
    radarArea: 'Tribunais',
    radarKeywords: [],
    status: 'active',
    ...overrides,
  };
}

describe('Hub Mundo (T-41, T-43, T-45)', () => {
  const fixedClock = new FixedClockAdapter('2026-12-31T18:00:00.000Z');

  beforeEach(() => {
    mockNavigate.mockReset();
    useUiStore.getState().resetForAccount('local');
  });

  it('renderiza T-41 (Radar de Concursos) com 3 abas, mascote e CTA para Minhas Provas sem copy proibida', () => {
    const { container } = renderWithQuery(<RadarPlaceholderPage />);

    expect(screen.getByRole('tablist', { name: 'Áreas de Mundo' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Radar de Concursos' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Atualidades' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByRole('tab', { name: 'Minhas Provas' })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    const mascot = screen.getByRole('img');
    expect(mascot.getAttribute('alt')?.length ?? 0).toBeGreaterThan(0);
    expect(mascot.getAttribute('alt')?.length ?? 0).toBeLessThanOrEqual(125);

    expect(screen.getByRole('link', { name: 'Ir para Minhas Provas' })).toHaveAttribute(
      'href',
      '/mundo/minhas-provas',
    );
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);
  });

  it('renderiza T-43 (Atualidades) com aba selecionada, mascote e CTA sem copy proibida', () => {
    const { container } = renderWithQuery(<NewsPlaceholderPage />);

    expect(screen.getByRole('tab', { name: 'Atualidades' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Minhas Provas' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    const mascot = screen.getByRole('img');
    expect(mascot.getAttribute('alt')?.length ?? 0).toBeLessThanOrEqual(125);
    expect(screen.getByRole('link', { name: 'Ir para Minhas Provas' })).toHaveAttribute(
      'href',
      '/mundo/minhas-provas',
    );
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);
  });

  it('exibe estado vazio em T-45 quando não há provas cadastradas', async () => {
    const storage = new InMemoryStorageAdapter();
    const { container } = renderWithQuery(
      <MyExamsPage storage={storage} accountId="local" clock={fixedClock} />,
    );

    expect(await screen.findByRole('heading', { name: 'Nenhuma prova cadastrada' })).toBeInTheDocument();
    const mascot = screen.getByRole('img');
    expect(mascot.getAttribute('alt')?.length ?? 0).toBeLessThanOrEqual(125);
    expect(screen.getByRole('link', { name: 'Cadastrar minha prova' })).toHaveAttribute(
      'href',
      '/config/concursos',
    );
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);
  });

  it('lista provas ordenadas com contagem regressiva tabular, seção arquivada recolhível e ações diretas', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();

    await storage.put(
      'exam_profiles',
      makeExam({
        id: 'exam-archived',
        name: 'BB Arquivado',
        board: 'Cesgranrio',
        examDate: '2027-01-10',
        status: 'archived',
      }),
    );
    await storage.put(
      'exam_profiles',
      makeExam({
        id: 'exam-past',
        name: 'PF Anterior',
        board: 'Cebraspe',
        examDate: '2026-12-28',
      }),
    );
    await storage.put(
      'exam_profiles',
      makeExam({
        id: 'exam-invalid',
        name: 'BACEN Inválido',
        board: 'FCC',
        examDate: '2027-02-31',
      }),
    );
    await storage.put(
      'exam_profiles',
      makeExam({
        id: 'exam-42',
        name: 'TSE Unificado',
        board: 'Cebraspe',
        examDate: '2027-02-11',
      }),
    );
    await storage.put(
      'exam_profiles',
      makeExam({
        id: 'exam-1',
        name: 'TRF 1ª Região',
        board: 'FGV',
        examDate: '2027-01-01',
      }),
    );
    await storage.put(
      'exam_profiles',
      makeExam({
        id: 'exam-today',
        name: 'INSS Hoje',
        board: 'Cebraspe',
        examDate: '2026-12-31',
      }),
    );

    const { container } = renderWithQuery(
      <MyExamsPage storage={storage} accountId="local" clock={fixedClock} />,
    );

    const rows = await screen.findAllByTestId(/^my-exam-row-/);
    expect(rows.map((el) => el.getAttribute('data-testid'))).toEqual([
      'my-exam-row-exam-1',
      'my-exam-row-exam-42',
      'my-exam-row-exam-today',
      'my-exam-row-exam-invalid',
      'my-exam-row-exam-past',
    ]);

    expect(screen.getByTestId('exam-countdown-exam-1')).toHaveTextContent('1 dia');
    expect(screen.getByTestId('exam-countdown-exam-1').className).toContain('font-mono');
    expect(screen.getByTestId('exam-countdown-exam-1').className).toContain('tabular-nums');
    expect(screen.getByTestId('my-exam-row-exam-1')).toHaveTextContent('01/01/2027');
    expect(screen.getByTestId('my-exam-row-exam-1')).toHaveTextContent('Reta final');

    expect(screen.getByTestId('exam-countdown-exam-42')).toHaveTextContent('42 dias');
    expect(screen.getByTestId('my-exam-row-exam-42')).toHaveTextContent('Ativa');

    expect(screen.getByTestId('exam-countdown-exam-today')).toHaveTextContent('Hoje');
    expect(screen.getByTestId('my-exam-row-exam-invalid')).toHaveTextContent('Data a definir');
    expect(screen.getByTestId('my-exam-row-exam-invalid')).toHaveTextContent('Sem data');
    expect(screen.getByTestId('my-exam-row-exam-past')).toHaveTextContent('Realizada');
    expect(screen.getByTestId('exam-countdown-exam-past')).toHaveTextContent('Encerrada');

    // Zero caixas aninhadas dentro das linhas
    expect(container.querySelectorAll('li article, li [data-slot="card"]').length).toBe(0);

    // Seção arquivada recolhida por padrão
    const toggleArchived = screen.getByRole('button', { name: /Provas arquivadas \(1\)/i });
    expect(toggleArchived).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('BB Arquivado')).not.toBeInTheDocument();

    await user.click(toggleArchived);
    expect(toggleArchived).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('BB Arquivado')).toBeInTheDocument();
    expect(screen.getByTestId('exam-countdown-exam-archived')).toHaveTextContent('Arquivada');

    // Abrir no Edital ativa o concurso selecionado e navega para /edital
    const openButtons = screen.getAllByRole('button', { name: 'Abrir no Edital' });
    await user.click(openButtons[1]!);

    await waitFor(() => {
      expect(useUiStore.getState().activeExamProfileId).toBe('exam-42');
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/edital' });
    });

    expect(screen.getAllByRole('link', { name: 'Editar em Concursos' })[0]).toHaveAttribute(
      'href',
      '/config/concursos',
    );
    expect(container.textContent).not.toMatch(FORBIDDEN_COPY_REGEX);
  });

  it('suporta navegação por teclado nas abas de Mundo', async () => {
    const user = userEvent.setup();
    renderWithQuery(<RadarPlaceholderPage />);

    const radarTab = screen.getByRole('tab', { name: 'Radar de Concursos' });
    const newsTab = screen.getByRole('tab', { name: 'Atualidades' });
    const examsTab = screen.getByRole('tab', { name: 'Minhas Provas' });

    radarTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(newsTab).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(examsTab).toHaveFocus();

    await user.keyboard('{Home}');
    expect(radarTab).toHaveFocus();

    await user.keyboard('{End}');
    expect(examsTab).toHaveFocus();
  });
});

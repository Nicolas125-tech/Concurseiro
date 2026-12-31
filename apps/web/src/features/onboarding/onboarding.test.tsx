import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  ONBOARDING_STATUS_SETTING_KEY,
  STUDY_ROUTINE_SETTING_KEY,
  type OnboardingStatusSetting,
  type StudyRoutineSetting,
} from '@guara/core';
import type { EntityRecord } from '@guara/core/ports';
import { OnboardingExamStepPage } from './OnboardingExamStepPage';
import { OnboardingRoutineStepPage } from './OnboardingRoutineStepPage';
import { OnboardingModeStepPage } from './OnboardingModeStepPage';
import { useOnboardingDraft } from './useOnboardingDraft';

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

interface SettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

async function readSetting<T>(storage: InMemoryStorageAdapter, key: string): Promise<T | null> {
  const rows = await storage.list<SettingRecord>('app_settings', { accountId: 'local' });
  const row = rows.find((item) => item.key === key);
  return row ? (JSON.parse(row.value) as T) : null;
}

describe('NIC-57 onboarding em 3 passos (T-15..T-17)', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    useOnboardingDraft.getState().resetDraft();
  });

  it('T-15 renderiza em tela cheia sem sidebar/header, com progressbar 1/3 e 5 editais-modelo', () => {
    const storage = new InMemoryStorageAdapter();
    const { container } = render(<OnboardingExamStepPage storage={storage} accountId="local" />);

    expect(container.querySelector('aside')).toBeNull();
    expect(container.querySelector('header')).toBeNull();

    const progress = screen.getByRole('progressbar');
    expect(progress).toHaveAttribute('aria-valuenow', '1');
    expect(progress).toHaveAttribute('aria-valuemax', '3');

    const mascot = screen.getByAltText(/lobo-guará/i);
    expect(mascot.getAttribute('alt')?.length ?? 0).toBeGreaterThan(0);
    expect(mascot.getAttribute('alt')?.length ?? 0).toBeLessThanOrEqual(125);

    for (const label of ['Tribunais', 'Policial', 'Fiscal', 'Administrativo', 'Bancário']) {
      expect(screen.getByRole('button', { name: new RegExp(label, 'i') })).toBeInTheDocument();
    }

    expect(container.querySelectorAll('.guara-tactile-primary')).toHaveLength(1);
  });

  it('T-15 valida nome customizado vazio e > 100 chars com 1 role="alert" único', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    render(<OnboardingExamStepPage storage={storage} accountId="local" />);

    await user.click(screen.getByRole('button', { name: 'Criar concurso próprio' }));
    const nameInput = screen.getByLabelText('Nome do concurso');

    await user.click(screen.getByRole('button', { name: 'Continuar para rotina' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: 'A'.repeat(101) } });
    await user.click(screen.getByRole('button', { name: 'Continuar para rotina' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: 'Concurso Estadual' } });
    await user.click(screen.getByRole('button', { name: 'Continuar para rotina' }));
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/inicio-guiado/rotina' });
  });

  it('T-15 permite Pular por agora gravando skipped: true e indo para /hoje', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    render(<OnboardingExamStepPage storage={storage} accountId="local" />);

    await user.click(screen.getByRole('button', { name: 'Pular por agora' }));
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/hoje', replace: true });
    });

    const status = await readSetting<OnboardingStatusSetting>(storage, ONBOARDING_STATUS_SETTING_KEY);
    expect(status?.skipped).toBe(true);
  });

  it('T-16 aplica presets 1h/2h/4h e bloqueia rotina inválida com 1 role="alert" único', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    render(<OnboardingRoutineStepPage storage={storage} accountId="local" />);

    const progress = screen.getByRole('progressbar');
    expect(progress).toHaveAttribute('aria-valuenow', '2');
    expect(progress).toHaveAttribute('aria-valuemax', '3');

    await user.click(screen.getByRole('button', { name: '4h' }));
    const minutesInput = screen.getByLabelText('Meta diária em minutos');
    expect(minutesInput).toHaveValue(240);

    fireEvent.change(minutesInput, { target: { value: '20' } });
    await user.click(screen.getByRole('button', { name: 'Continuar para modo de uso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.change(minutesInput, { target: { value: '120' } });
    for (const day of ['Seg', 'Ter', 'Qua', 'Qui', 'Sex']) {
      await user.click(screen.getByRole('button', { name: day }));
    }
    await user.click(screen.getByRole('button', { name: 'Continuar para modo de uso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Seg' }));
    const cutoffInput = screen.getByLabelText('Nota de corte opcional (0 a 100)');
    fireEvent.change(cutoffInput, { target: { value: '105' } });
    await user.click(screen.getByRole('button', { name: 'Continuar para modo de uso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.change(cutoffInput, { target: { value: '75' } });
    await user.click(screen.getByRole('button', { name: 'Continuar para modo de uso' }));
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/inicio-guiado/modo' });
  });

  it('T-17 conclui 100% local salvando dados no StoragePort e também permite Configurar IA agora', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    useOnboardingDraft.getState().setTemplate('starter-tribunais');
    useOnboardingDraft.getState().setDailyMinutes(120);
    useOnboardingDraft.getState().setStudyDays([1, 2, 3, 4, 5]);
    useOnboardingDraft.getState().setCutoffScore('75');

    const { unmount, container } = render(
      <OnboardingModeStepPage storage={storage} accountId="local" />,
    );

    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    expect(container.querySelectorAll('.guara-tactile-primary')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Começar 100% local agora' }));
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/hoje', replace: true });
    });

    const exams = await storage.list('exam_profiles', { accountId: 'local' });
    expect(exams).toHaveLength(1);
    const routine = await readSetting<StudyRoutineSetting>(storage, STUDY_ROUTINE_SETTING_KEY);
    expect(routine?.dailyMinutes).toBe(120);
    expect(routine?.cutoffScore).toBe(75);

    unmount();
    mockNavigate.mockReset();
    useOnboardingDraft.getState().setTemplate('starter-policial');
    render(<OnboardingModeStepPage storage={storage} accountId="local" />);
    await user.click(screen.getByRole('button', { name: 'Configurar IA agora' }));
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/config/ia', replace: true });
    });
  });
});

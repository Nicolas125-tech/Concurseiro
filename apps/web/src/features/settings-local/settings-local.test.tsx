import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import {
  APPEARANCE_STORAGE_KEY,
  exportBackupEnvelope,
} from '@guara/core';
import {
  LEGACY_THEME_STORAGE_KEY,
  setAppSetting,
} from '../../lib/storage-client';
import { ProfileSettingsPage } from './ProfileSettingsPage';
import { ExamProfileSettingsPage } from './ExamProfileSettingsPage';
import { DataBackupSettingsPage } from './DataBackupSettingsPage';
import { SystemAboutSettingsPage } from './SystemAboutSettingsPage';
import { DeleteLocalDataPage } from './DeleteLocalDataPage';
import { AccountClosedPage } from './AccountClosedPage';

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

describe('NIC-74 settings-local UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockNavigate.mockReset();
  });

  it('C-01 valida nome obrigatório com role="alert" único e salva perfil local', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    render(<ProfileSettingsPage storage={storage} accountId="local" />);

    const nameInput = await screen.findByLabelText('Nome de exibição');
    await user.clear(nameInput);
    await user.click(screen.getByRole('button', { name: 'Salvar perfil' }));

    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(/nome/i);

    await user.type(nameInput, 'Ana Beatriz');
    await user.selectOptions(screen.getByLabelText('Fuso horário'), 'America/Manaus');
    await user.click(screen.getByRole('button', { name: 'Salvar perfil' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/salvo/i);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('C-03 aponta Refazer configuração inicial para /inicio-guiado/concurso e cria/arquiva concurso', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    render(<ExamProfileSettingsPage storage={storage} accountId="local" />);

    const redoLink = screen.getByRole('link', { name: /refazer configuração inicial/i });
    expect(redoLink).toHaveAttribute('href', '/inicio-guiado/concurso');

    await user.click(screen.getByRole('button', { name: 'Salvar concurso' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    await user.type(screen.getByLabelText('Nome do concurso'), 'Receita Federal');
    await user.type(screen.getByLabelText('Exame ou instituição alvo'), 'Auditor-Fiscal');
    await user.type(screen.getByLabelText('Palavras-chave do radar'), 'auditor, tributos');
    await user.click(screen.getByRole('button', { name: 'Salvar concurso' }));

    await waitFor(() => {
      expect(screen.getByText('Receita Federal')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Arquivar' }));
    await waitFor(() => {
      expect(screen.getByText('Arquivado')).toBeInTheDocument();
    });
  });

  it('C-08 rejeita JSON inválido/segredos/checksum adulterado e exibe prévia antes de importar', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    render(<DataBackupSettingsPage storage={storage} accountId="local" />);

    const fileInput = screen.getByLabelText('Selecionar arquivo de backup JSON');

    const badJsonFile = new File(['{invalido'], 'broken.json', { type: 'application/json' });
    fireEvent.change(fileInput, { target: { files: [badJsonFile] } });
    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });

    const now = '2026-12-31T14:00:00.000Z';
    const validEnvelope = await exportBackupEnvelope({
      exportedAt: now,
      data: {
        profile: { displayName: 'Julia', timezone: 'America/Sao_Paulo', updatedAt: now },
        examProfiles: [],
        sessionLogs: [
          {
            id: 'sess-new',
            accountId: 'local',
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            revision: 1,
            startedAt: now,
            idempotencyKey: 'quick-log:sess-new',
            totalQuestions: 10,
            correctQuestions: 9,
            subjectQuery: 'adm',
          },
        ],
        xpEvents: [],
      },
    });

    const secretFile = new File(
      [JSON.stringify({ ...validEnvelope, data: { ...validEnvelope.data, apiKey: 'sk-1' } })],
      'secret.json',
      { type: 'application/json' },
    );
    fireEvent.change(fileInput, { target: { files: [secretFile] } });
    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(/sensível|segurança/i);
    });

    const tamperedFile = new File(
      [JSON.stringify({ ...validEnvelope, checksumSha256: '0'.repeat(64) })],
      'tampered.json',
      { type: 'application/json' },
    );
    fireEvent.change(fileInput, { target: { files: [tamperedFile] } });
    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(/integridade|checksum/i);
    });

    const validFile = new File([JSON.stringify(validEnvelope)], 'valid.json', {
      type: 'application/json',
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });
    await waitFor(() => {
      expect(screen.getByTestId('backup-import-preview')).toBeInTheDocument();
    });
    expect(screen.getByTestId('preview-sessions-new')).toHaveTextContent('1');

    await user.click(screen.getByRole('button', { name: 'Aplicar importação' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/importação concluída/i);
    });
  });

  it('C-09 exibe versão do aplicativo e abre diálogos locais de Termos e Privacidade', async () => {
    const user = userEvent.setup();
    render(<SystemAboutSettingsPage />);

    expect(screen.getByTestId('app-version')).toHaveTextContent('0.1.0');
    await user.click(screen.getByRole('button', { name: 'Ler Termos de Uso' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/termos de uso/i);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Ler Política de Privacidade' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(/privacidade/i);
  });

  it('T-13 bloqueia exclusão sem EXCLUIR exato com role="alert" único e limpa caches ao confirmar', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    await setAppSetting(storage, 'local', 'local_mode_accepted', 'true');
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, '{"themeMode":"dark"}');
    window.localStorage.setItem(LEGACY_THEME_STORAGE_KEY, 'dark');

    render(<DeleteLocalDataPage storage={storage} accountId="local" />);

    expect(screen.getByRole('button', { name: 'Baixar backup agora' })).toBeInTheDocument();
    const deleteButton = screen.getByRole('button', { name: 'Apagar todos os dados locais' });
    expect(deleteButton).toBeDisabled();

    const confirmInput = screen.getByLabelText('Digite EXCLUIR para confirmar');
    await user.type(confirmInput, 'excluir');
    expect(deleteButton).toBeDisabled();
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    await user.clear(confirmInput);
    await user.type(confirmInput, 'EXCLUIR');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(deleteButton).toBeEnabled();

    await user.click(deleteButton);
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/acesso/encerrado', replace: true });
    });
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY)).toBeNull();
    expect(await storage.list('app_settings', { accountId: 'local' })).toEqual([]);
  });

  it('T-14 exibe confirmação e link para boas-vindas (/acesso)', () => {
    render(<AccountClosedPage />);
    expect(screen.getByRole('heading', { name: 'Dados locais apagados' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar para boas-vindas' })).toHaveAttribute(
      'href',
      '/acesso',
    );
  });
});

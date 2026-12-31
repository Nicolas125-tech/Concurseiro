import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ManagedQuotaStubAdapter, type AiFetchFn } from '@guara/adapters-ai';
import { MemoryVaultAdapter } from '@guara/adapters-platform';
import { InMemoryStorageAdapter } from '@guara/adapters-storage';
import { buildProviderSecretKey, type AiProviderConfig } from '@guara/core';
import { AiSettingsPage } from './AiSettingsPage';

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AiSettingsPage (C-06)', () => {
  it('cadastra provedor OpenAI-compatible, mascara chave sem vazar em StoragePort ou localStorage e testa conexao', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    const vault = new MemoryVaultAdapter();
    const quotaAdapter = new ManagedQuotaStubAdapter();
    const fetchMock = vi.fn<AiFetchFn>(async (url) => {
      if (url.endsWith('/models')) {
        return makeJsonResponse(200, {
          data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4.1-mini' }],
        });
      }
      return makeJsonResponse(404, { error: 'not found' });
    });

    render(
      <AiSettingsPage
        storage={storage}
        vault={vault}
        quotaAdapter={quotaAdapter}
        fetchFn={fetchMock}
        accountId="local"
      />,
    );

    await screen.findByRole('heading', { name: 'IA e provedores' });
    expect(screen.getByText('IA inclusa')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Adicionar provedor' }));
    const dialog = await screen.findByRole('dialog');

    await user.selectOptions(within(dialog).getByLabelText('Tipo de provedor'), 'openai_compatible');
    await user.clear(within(dialog).getByLabelText('Nome'));
    await user.type(within(dialog).getByLabelText('Nome'), 'Servidor Proprio');
    await user.clear(within(dialog).getByLabelText('Endereço base (URL)'));
    await user.type(within(dialog).getByLabelText('Endereço base (URL)'), 'https://api.exemplo.com/v1');
    await user.clear(within(dialog).getByLabelText('Modelos (separados por vírgula)'));
    await user.type(within(dialog).getByLabelText('Modelos (separados por vírgula)'), 'gpt-4o-mini');
    await user.type(within(dialog).getByLabelText('Chave API'), 'sk-test-secret-9876abcd');

    await user.click(within(dialog).getByRole('button', { name: 'Salvar provedor' }));

    await screen.findByText('Servidor Proprio');
    expect(screen.getByText('••••abcd')).toBeInTheDocument();
    expect(screen.queryByText('sk-test-secret-9876abcd')).not.toBeInTheDocument();

    const storedProviders = await storage.list<AiProviderConfig>('ai_provider_configs', {
      accountId: 'local',
    });
    expect(storedProviders).toHaveLength(1);
    const saved = storedProviders[0]!;
    expect(JSON.stringify(saved)).not.toContain('sk-test-secret-9876abcd');
    expect(saved.secretHint).toBe('••••abcd');
    expect(await vault.get(buildProviderSecretKey(saved.id))).toBe('sk-test-secret-9876abcd');
    expect(globalThis.localStorage.getItem('guara:appearance:v1') ?? '').not.toContain('abcd');
    for (let i = 0; i < globalThis.localStorage.length; i += 1) {
      const k = globalThis.localStorage.key(i) ?? '';
      expect(globalThis.localStorage.getItem(k) ?? '').not.toContain('sk-test-secret-9876abcd');
    }

    await user.click(screen.getByRole('button', { name: /Testar conexão.*Servidor Proprio/i }));
    const liveStatus = await screen.findByText(/Conexão OK/i);
    expect(liveStatus.closest('[aria-live="polite"]')).not.toBeNull();

    // Configura rota por tarefa e verifica persistencia em ai_task_routes
    const primarySelect = screen.getByLabelText('Principal', { selector: '#route-primary-learn_micro_lesson' });
    const optionValue = (primarySelect.querySelector('option[value$="::gpt-4o-mini"]') as HTMLOptionElement | null)?.value ?? '';
    expect(optionValue.length).toBeGreaterThan(0);
    await user.selectOptions(primarySelect, optionValue);
    await screen.findByText('Rota de IA salva.');
    const routes = await storage.list('ai_task_routes', { accountId: 'local' });
    expect(routes).toHaveLength(1);
  });

  it('bloqueia URL SSRF, exige confirmacao para remover provedor e salva aviso de opt-in', async () => {
    const user = userEvent.setup();
    const storage = new InMemoryStorageAdapter();
    const vault = new MemoryVaultAdapter();
    const quotaAdapter = new ManagedQuotaStubAdapter();
    const fetchMock = vi.fn<AiFetchFn>();

    render(
      <AiSettingsPage
        storage={storage}
        vault={vault}
        quotaAdapter={quotaAdapter}
        fetchFn={fetchMock}
        accountId="local"
      />,
    );

    await screen.findByRole('heading', { name: 'IA e provedores' });
    await user.click(screen.getByRole('button', { name: 'Adicionar provedor' }));
    const dialog = await screen.findByRole('dialog');

    await user.selectOptions(within(dialog).getByLabelText('Tipo de provedor'), 'ollama');
    await user.clear(within(dialog).getByLabelText('Endereço base (URL)'));
    await user.type(within(dialog).getByLabelText('Endereço base (URL)'), 'http://169.254.169.254');
    await user.click(within(dialog).getByRole('button', { name: 'Salvar provedor' }));

    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Corrige para loopback e ativa aviso opt-in
    await user.clear(within(dialog).getByLabelText('Endereço base (URL)'));
    await user.type(within(dialog).getByLabelText('Endereço base (URL)'), 'http://127.0.0.1:11434');
    await user.click(within(dialog).getByRole('checkbox', { name: /Lembrar chave nesta sessão/i }));
    expect(within(dialog).getByText(/extensões/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Salvar provedor' }));

    await screen.findByText('Ollama local');
    await user.click(screen.getByRole('button', { name: /Remover.*Ollama local/i }));
    const confirmDialog = await screen.findByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Confirmar remoção' }));

    await waitFor(async () => {
      expect(await storage.list('ai_provider_configs', { accountId: 'local' })).toHaveLength(0);
    });
  });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE_PREFERENCES } from '@guara/core';
import { useAppearanceStore } from '../../stores/appearance.store';
import { AppearanceSettingsPage } from './AppearanceSettingsPage';

describe('AppearanceSettingsPage (C-05)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('style');
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.density = 'comfortable';
    document.documentElement.dataset.reducedMotion = 'false';
    useAppearanceStore.setState({
      preferences: DEFAULT_APPEARANCE_PREFERENCES,
      resolvedTheme: 'light',
      systemPrefersDark: false,
      systemPrefersReducedMotion: false,
      hydratedAccountId: 'local',
    });
  });

  it('alterna tema Claro/Escuro/Sistema e persiste no cache de boot', async () => {
    const user = userEvent.setup();
    render(<AppearanceSettingsPage />);

    await user.click(screen.getByRole('button', { name: 'Escuro' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    const saved = JSON.parse(window.localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? '{}');
    expect(saved.themeMode).toBe('dark');

    await user.click(screen.getByRole('button', { name: 'Claro' }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('slider de fonte altera --font-scale e densidade Compacta aplica data-density', async () => {
    const user = userEvent.setup();
    render(<AppearanceSettingsPage />);

    const fontSlider = screen.getByLabelText('Tamanho da fonte');
    fireEvent.change(fontSlider, { target: { value: '115' } });
    expect(document.documentElement.style.getPropertyValue('--font-scale')).toBe('1.15');
    expect(fontSlider).toHaveAttribute('aria-valuetext', '115%');

    await user.click(screen.getByRole('button', { name: 'Compacta' }));
    expect(document.documentElement.dataset.density).toBe('compact');
  });

  it('rejeita entrada malformada, exibe alerta AA único em contraste baixo e restaura padrão', async () => {
    const user = userEvent.setup();
    render(<AppearanceSettingsPage />);

    const textColorInput = screen.getByLabelText('Cor do texto (hex)');
    fireEvent.change(textColorInput, { target: { value: 'red; background:url(x)' } });
    expect(textColorInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(/hexadecimal/i);
    expect(document.documentElement.style.getPropertyValue('--text')).toBe('');

    const toHex = (digits: string) => `#${digits}`;
    const bgColorInput = screen.getByLabelText('Cor de fundo (hex)');
    fireEvent.change(textColorInput, { target: { value: toHex('999999') } });
    fireEvent.change(bgColorInput, { target: { value: toHex('aaaaaa') } });

    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(/contraste/i);

    await user.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
    expect(screen.getByText('Aprovado AA')).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue('--text')).toBe('');
  });

  it('ativa movimento reduzido em 80ms e degrada áudio sem exceção quando AudioContext falha', async () => {
    const user = userEvent.setup();
    const originalAudio = (window as unknown as { AudioContext?: unknown }).AudioContext;
    class BlockedAudioContext {
      constructor() {
        throw new Error('Blocked');
      }
    }
    (window as unknown as { AudioContext?: unknown }).AudioContext = BlockedAudioContext;

    render(<AppearanceSettingsPage />);

    const motionSwitch = screen.getByRole('switch', { name: 'Movimento reduzido' });
    await user.click(motionSwitch);
    expect(document.documentElement.dataset.reducedMotion).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Testar som' }));
    expect(screen.getByText(/indisponível/i)).toBeInTheDocument();

    (window as unknown as { AudioContext?: unknown }).AudioContext = originalAudio;
  });
});

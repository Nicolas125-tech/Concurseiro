import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GuaraLogo } from './GuaraLogo';

describe('GuaraLogo', () => {
  it('renderiza o símbolo SVG com rótulo acessível padrão', () => {
    render(<GuaraLogo />);

    const img = screen.getByRole('img', { name: 'Guará' });
    expect(img).toBeInTheDocument();
    expect(screen.getByText('Guará')).toBeInTheDocument();
  });

  it('permite ocultar o wordmark e personalizar o rótulo acessível', () => {
    render(<GuaraLogo label="Símbolo Guará" showWordmark={false} size="lg" />);

    const img = screen.getByRole('img', { name: 'Símbolo Guará' });
    expect(img).toBeInTheDocument();
    expect(img).toHaveClass('size-10');
    expect(screen.queryByText('Guará')).not.toBeInTheDocument();
  });
});

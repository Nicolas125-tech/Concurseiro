import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GuaraMascot, type GuaraMascotState } from './GuaraMascot';

const STATES: readonly GuaraMascotState[] = ['welcome', 'focus', 'celebration', 'empty'];

describe('GuaraMascot', () => {
  it.each(STATES)('renderiza o estado "%s" com alt acessível', (state) => {
    const altText = `Ilustração do estado ${state}`;
    render(<GuaraMascot state={state} alt={altText} />);

    const img = screen.getByRole('img', { name: altText });
    expect(img).toBeInTheDocument();
    expect(img).not.toHaveAttribute('aria-hidden', 'true');
  });

  it('marca como decorativo com aria-hidden="true" quando decorative é true', () => {
    const { container } = render(
      <GuaraMascot state="welcome" alt="Ilustração decorativa" decorative />,
    );

    const img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('aria-hidden', 'true');
    expect(img).toHaveAttribute('alt', '');
  });

  it('aplica classes de tamanho sm, md e lg', () => {
    const { rerender, container } = render(
      <GuaraMascot state="focus" alt="Foco" size="sm" />,
    );
    expect(container.querySelector('img')).toHaveClass('size-16');

    rerender(<GuaraMascot state="focus" alt="Foco" size="md" />);
    expect(container.querySelector('img')).toHaveClass('size-28');

    rerender(<GuaraMascot state="focus" alt="Foco" size="lg" />);
    expect(container.querySelector('img')).toHaveClass('size-40');
  });
});

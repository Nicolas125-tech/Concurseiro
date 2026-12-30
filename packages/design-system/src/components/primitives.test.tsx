import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { ToggleGroup, ToggleGroupItem } from './ToggleGroup';
import { Field, FieldDescription, FieldGroup, FieldLabel } from './Field';
import { Input } from './Input';
import { Badge } from './Badge';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './Card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from './Dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from './Sheet';

describe('Button', () => {
  it('usa type="button" por padrão e dispara clique quando habilitado', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    render(<Button onClick={onClick}>Continuar</Button>);

    const button = screen.getByRole('button', { name: 'Continuar' });
    expect(button).toHaveAttribute('type', 'button');

    await user.tab();
    expect(button).toHaveFocus();

    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('bloqueia clique e aplica atributo disabled quando desabilitado', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    render(
      <Button disabled onClick={onClick}>
        Confirmar
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Confirmar' });
    expect(button).toBeDisabled();

    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('ToggleGroup', () => {
  it('permite alternar seleção única por clique e teclado', async () => {
    const user = userEvent.setup();

    function ControlledToggle() {
      const [value, setValue] = useState('light');
      return (
        <ToggleGroup
          aria-label="Tema"
          value={[value]}
          onValueChange={(next) => {
            const first = next[0];
            if (typeof first === 'string') {
              setValue(first);
            }
          }}
        >
          <ToggleGroupItem value="light">Claro</ToggleGroupItem>
          <ToggleGroupItem value="dark">Escuro</ToggleGroupItem>
        </ToggleGroup>
      );
    }

    render(<ControlledToggle />);

    const light = screen.getByRole('button', { name: 'Claro' });
    const dark = screen.getByRole('button', { name: 'Escuro' });

    expect(light).toHaveAttribute('aria-pressed', 'true');
    expect(dark).toHaveAttribute('aria-pressed', 'false');

    await user.click(dark);
    expect(light).toHaveAttribute('aria-pressed', 'false');
    expect(dark).toHaveAttribute('aria-pressed', 'true');

    dark.focus();
    await user.keyboard('{ArrowLeft}');
    expect(light).toHaveFocus();
  });
});

describe('Primitivos compostos de formulário, cartão, selo e overlays', () => {
  it('renderiza FieldGroup, Field, Input, Badge e Card com semântica acessível', () => {
    render(
      <Card>
        <CardHeader>
          <CardTitle>Meta diária</CardTitle>
          <CardDescription>Ajuste sua carga de estudo</CardDescription>
        </CardHeader>
        <CardContent>
          <Badge variant="success">Aprovado AA</Badge>
          <FieldGroup>
            <Field invalid>
              <FieldLabel htmlFor="goal">Questões por dia</FieldLabel>
              <Input id="goal" aria-invalid="true" defaultValue="30" />
              <FieldDescription>Informe um valor positivo.</FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>,
    );

    expect(screen.getByText('Meta diária')).toBeInTheDocument();
    expect(screen.getByText('Aprovado AA')).toBeInTheDocument();
    expect(screen.getByLabelText('Questões por dia')).toHaveAttribute('aria-invalid', 'true');
  });

  it('abre Dialog e Sheet com títulos acessíveis via Base UI render prop', async () => {
    const user = userEvent.setup();

    render(
      <div>
        <Dialog>
          <DialogTrigger render={<Button variant="outline" />}>Abrir diálogo</DialogTrigger>
          <DialogContent>
            <DialogTitle>Resumo da sessão</DialogTitle>
            <DialogDescription>Revise seus indicadores.</DialogDescription>
          </DialogContent>
        </Dialog>

        <Sheet>
          <SheetTrigger render={<Button variant="outline" />}>Abrir painel</SheetTrigger>
          <SheetContent>
            <SheetTitle>Material complementar</SheetTitle>
            <SheetDescription>Anotações de estudo.</SheetDescription>
          </SheetContent>
        </Sheet>
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Abrir diálogo' }));
    expect(await screen.findByRole('dialog', { name: 'Resumo da sessão' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Abrir painel' }));
    expect(await screen.findByRole('dialog', { name: 'Material complementar' })).toBeInTheDocument();
  });
});

describe('CardFooter', () => {
  it('habilita flex-wrap para conter botões em viewports estreitos como 320px', () => {
    render(
      <CardFooter data-testid="card-footer">
        <Button variant="ghost">Restaurar meta</Button>
        <Button variant="outline">Salvar preferência</Button>
      </CardFooter>,
    );

    expect(screen.getByTestId('card-footer')).toHaveClass('flex', 'flex-wrap');
  });
});

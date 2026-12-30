import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export function FieldGroup({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-4', className)} {...props} />;
}

export interface FieldProps extends ComponentProps<'div'> {
  readonly orientation?: 'vertical' | 'horizontal';
  readonly invalid?: boolean;
  readonly disabled?: boolean;
}

export function Field({
  className,
  orientation = 'vertical',
  invalid = false,
  disabled = false,
  ...props
}: FieldProps) {
  return (
    <div
      data-slot="field"
      data-orientation={orientation}
      data-invalid={invalid ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={cn(
        'group flex gap-1.5',
        orientation === 'horizontal'
          ? 'flex-row items-center justify-between gap-4'
          : 'flex-col',
        className,
      )}
      {...props}
    />
  );
}

export function FieldLabel({ className, ...props }: ComponentProps<'label'>) {
  return (
    <label
      className={cn(
        'text-sm font-semibold text-foreground group-data-[disabled=true]:text-muted-foreground group-data-[invalid=true]:text-destructive',
        className,
      )}
      {...props}
    />
  );
}

export function FieldTitle({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'text-sm font-semibold text-foreground group-data-[disabled=true]:text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function FieldDescription({ className, ...props }: ComponentProps<'p'>) {
  return (
    <p
      className={cn(
        'text-xs text-muted-foreground group-data-[invalid=true]:text-destructive',
        className,
      )}
      {...props}
    />
  );
}

export function FieldSet({ className, ...props }: ComponentProps<'fieldset'>) {
  return (
    <fieldset
      className={cn('flex flex-col gap-3 border-0 p-0', className)}
      {...props}
    />
  );
}

export function FieldLegend({ className, ...props }: ComponentProps<'legend'>) {
  return (
    <legend
      className={cn('text-sm font-semibold text-foreground', className)}
      {...props}
    />
  );
}

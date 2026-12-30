import { Input as BaseInput } from '@base-ui/react/input';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export type InputProps = ComponentProps<typeof BaseInput>;

export function Input({ className, type = 'text', ...props }: InputProps) {
  return (
    <BaseInput
      type={type}
      className={cn(
        'min-h-11 w-full rounded-md border border-input bg-card px-3.5 py-2 text-base text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground aria-invalid:border-destructive sm:text-sm',
        className,
      )}
      {...props}
    />
  );
}

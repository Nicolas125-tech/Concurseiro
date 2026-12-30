import { Toggle as BaseToggle } from '@base-ui/react/toggle';
import { ToggleGroup as BaseToggleGroup } from '@base-ui/react/toggle-group';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export type ToggleGroupProps = ComponentProps<typeof BaseToggleGroup>;

export function ToggleGroup({ className, ...props }: ToggleGroupProps) {
  return (
    <BaseToggleGroup
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-md border border-border bg-secondary p-1',
        className,
      )}
      {...props}
    />
  );
}

export type ToggleGroupItemProps = ComponentProps<typeof BaseToggle>;

export function ToggleGroupItem({ className, ...props }: ToggleGroupItemProps) {
  return (
    <BaseToggle
      className={cn(
        'guara-pressable inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium text-muted-foreground cursor-pointer hover:text-foreground data-[pressed]:bg-card data-[pressed]:text-foreground data-[pressed]:border data-[pressed]:border-border disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

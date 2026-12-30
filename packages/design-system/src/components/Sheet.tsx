import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export const Sheet = BaseDialog.Root;
export const SheetTrigger = BaseDialog.Trigger;
export const SheetClose = BaseDialog.Close;

export interface SheetContentProps extends ComponentProps<typeof BaseDialog.Popup> {
  readonly side?: 'left' | 'right';
}

export function SheetContent({
  className,
  children,
  side = 'right',
  ...props
}: SheetContentProps) {
  return (
    <BaseDialog.Portal>
      <BaseDialog.Backdrop className="fixed inset-0 bg-foreground/40 backdrop-blur-xs" />
      <BaseDialog.Popup
        className={cn(
          'guara-overlay-scroll fixed inset-y-0 flex w-[min(92vw,24rem)] flex-col gap-4 overflow-y-auto border-border bg-card p-6 text-card-foreground',
          side === 'right' ? 'right-0 border-l' : 'left-0 border-r',
          className,
        )}
        {...props}
      >
        {children}
        <BaseDialog.Close
          aria-label="Fechar painel"
          className="guara-pressable absolute right-4 top-4 inline-flex size-8 items-center justify-center rounded-sm text-muted-foreground cursor-pointer hover:bg-secondary hover:text-foreground"
        >
          <X />
        </BaseDialog.Close>
      </BaseDialog.Popup>
    </BaseDialog.Portal>
  );
}

export function SheetHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1.5 pr-8', className)} {...props} />;
}

export function SheetTitle({
  className,
  ...props
}: ComponentProps<typeof BaseDialog.Title>) {
  return (
    <BaseDialog.Title
      className={cn('font-display text-lg font-bold tracking-tight text-foreground', className)}
      {...props}
    />
  );
}

export function SheetDescription({
  className,
  ...props
}: ComponentProps<typeof BaseDialog.Description>) {
  return (
    <BaseDialog.Description
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

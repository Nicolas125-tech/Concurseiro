import guaraMarkUrl from '../assets/guara-mark.svg';
import { cn } from '../lib/cn';

export type GuaraLogoSize = 'sm' | 'md' | 'lg';

export interface GuaraLogoProps {
  readonly size?: GuaraLogoSize;
  readonly showWordmark?: boolean;
  readonly label?: string;
  readonly className?: string;
}

const SIZE_CLASSES: Record<GuaraLogoSize, string> = {
  sm: 'size-6',
  md: 'size-8',
  lg: 'size-10',
};

const WORDMARK_CLASSES: Record<GuaraLogoSize, string> = {
  sm: 'text-base',
  md: 'text-xl',
  lg: 'text-2xl',
};

export function GuaraLogo({
  size = 'md',
  showWordmark = true,
  label = 'Guará',
  className,
}: GuaraLogoProps) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <img
        src={guaraMarkUrl}
        alt={label}
        className={cn('block shrink-0', SIZE_CLASSES[size])}
      />
      {showWordmark ? (
        <span
          className={cn(
            'font-display font-bold leading-none tracking-tight text-foreground',
            WORDMARK_CLASSES[size],
          )}
        >
          Guará
        </span>
      ) : null}
    </span>
  );
}

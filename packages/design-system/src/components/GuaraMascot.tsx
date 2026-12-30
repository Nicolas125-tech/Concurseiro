import guaraWelcomeUrl from '../assets/guara-welcome.svg';
import guaraFocusUrl from '../assets/guara-focus.svg';
import guaraCelebrationUrl from '../assets/guara-celebration.svg';
import guaraEmptyUrl from '../assets/guara-empty.svg';
import { cn } from '../lib/cn';

export type GuaraMascotState = 'welcome' | 'focus' | 'celebration' | 'empty';
export type GuaraMascotSize = 'sm' | 'md' | 'lg';

export interface GuaraMascotProps {
  readonly state: GuaraMascotState;
  readonly alt: string;
  readonly decorative?: boolean;
  readonly size?: GuaraMascotSize;
  readonly className?: string;
}

const MASCOT_SRC: Record<GuaraMascotState, string> = {
  welcome: guaraWelcomeUrl,
  focus: guaraFocusUrl,
  celebration: guaraCelebrationUrl,
  empty: guaraEmptyUrl,
};

const SIZE_CLASSES: Record<GuaraMascotSize, string> = {
  sm: 'size-16',
  md: 'size-28',
  lg: 'size-40',
};

export function GuaraMascot({
  state,
  alt,
  decorative = false,
  size = 'md',
  className,
}: GuaraMascotProps) {
  return (
    <img
      src={MASCOT_SRC[state]}
      alt={decorative ? '' : alt}
      aria-hidden={decorative ? 'true' : undefined}
      className={cn('block shrink-0 select-none', SIZE_CLASSES[size], className)}
    />
  );
}

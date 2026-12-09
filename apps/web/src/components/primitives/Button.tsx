import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'signal' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'driver';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-primary text-accent-primary-fg hover:bg-accent-primary-hover shadow-control border border-transparent',
  signal:
    'bg-accent-signal text-accent-signal-fg hover:bg-accent-signal-hover shadow-control border border-transparent',
  secondary:
    'bg-raised text-primary hover:bg-card border border-hairline shadow-control',
  outline:
    'bg-card text-primary hover:bg-raised border border-hairline shadow-control',
  ghost:
    'bg-transparent text-secondary hover:bg-raised hover:text-primary border border-transparent',
  danger:
    'bg-status-danger text-accent-primary-fg hover:opacity-90 shadow-control border border-transparent',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[44px] px-3 text-sm gap-1.5',
  md: 'min-h-[44px] px-4 text-[15px] gap-2',
  lg: 'min-h-[48px] px-5 text-base gap-2',
  driver: 'min-h-[56px] px-6 text-base font-semibold gap-2.5',
};

/**
 * Accessible touch-safe button aligned to Daylight Transit & Driver Cabin tokens.
 */
export function Button({
  ref,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  type = 'button',
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center rounded-control font-medium transition-colors duration-fast ease-standard',
        'disabled:pointer-events-none disabled:opacity-50',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth && 'w-full',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

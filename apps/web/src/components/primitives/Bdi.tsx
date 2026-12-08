import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface BdiProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  ltr?: boolean;
  mono?: boolean;
}

/**
 * Isolates mixed Latin strings, plates, phones, and signed telemetry values inside RTL prose.
 */
export function Bdi({ children, ltr = false, mono = false, className, ...props }: BdiProps) {
  return (
    <bdi
      dir={ltr ? 'ltr' : undefined}
      className={cn(mono && 'font-mono tabular-nums', className)}
      {...props}
    >
      {children}
    </bdi>
  );
}

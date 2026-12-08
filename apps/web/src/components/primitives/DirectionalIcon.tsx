import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface DirectionalIconProps {
  icon: LucideIcon;
  directional?: boolean;
  size?: number;
  strokeWidth?: number;
  className?: string;
  label?: string;
}

/**
 * Uniform 1.5px stroke Lucide icon wrapper enforcing single-mirror RTL policy.
 */
export function DirectionalIcon({
  icon: Icon,
  directional = false,
  size = 18,
  strokeWidth = 1.5,
  className,
  label,
}: DirectionalIconProps) {
  return (
    <Icon
      size={size}
      strokeWidth={strokeWidth}
      className={cn('shrink-0', directional && 'icon-directional', className)}
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    />
  );
}

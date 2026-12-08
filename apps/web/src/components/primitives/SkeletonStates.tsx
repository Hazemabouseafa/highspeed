import { AlertTriangle, CheckCircle2, SearchX, type LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { cn } from '@/lib/cn';
import { Button, type ButtonVariant } from './Button';
import { DirectionalIcon } from './DirectionalIcon';

export interface SkeletonBlockProps {
  variant?: 'text' | 'card' | 'row' | 'circle';
  lines?: number;
  label?: string;
  className?: string;
}

/**
 * CLS-preventing loading placeholder opting into shimmer only when reduced motion is not preferred.
 */
export function SkeletonBlock({
  variant = 'card',
  lines = 3,
  label = 'جارٍ التحميل',
  className,
}: SkeletonBlockProps) {
  if (variant === 'text') {
    return (
      <div aria-busy="true" aria-label={label} className={cn('flex flex-col gap-2.5', className)}>
        {Array.from({ length: lines }, (_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={cn(
              'skeleton-shimmer h-4 rounded-tag',
              index === lines - 1 ? 'w-3/4' : 'w-full',
            )}
          />
        ))}
      </div>
    );
  }

  if (variant === 'circle') {
    return (
      <div
        aria-busy="true"
        aria-label={label}
        className={cn('skeleton-shimmer h-11 w-11 rounded-full', className)}
      />
    );
  }

  if (variant === 'row') {
    return (
      <div
        aria-busy="true"
        aria-label={label}
        className={cn('skeleton-shimmer h-12 w-full rounded-control', className)}
      />
    );
  }

  return (
    <div
      aria-busy="true"
      aria-label={label}
      className={cn(
        'skeleton-shimmer min-h-[120px] w-full rounded-card border border-hairline',
        className,
      )}
    />
  );
}

export interface StateCardProps {
  title: string;
  description: string;
  icon?: LucideIcon;
  className?: string;
}

interface SharedStateCardProps {
  title: string;
  description: string;
  icon: LucideIcon;
  iconStyle?: CSSProperties;
  iconClassName?: string;
  actionLabel?: string;
  actionVariant: ButtonVariant;
  onAction?: () => void;
  role?: 'alert' | 'status';
  className?: string;
}

function StateCard({
  title,
  description,
  icon,
  iconStyle,
  iconClassName,
  actionLabel,
  actionVariant,
  onAction,
  role,
  className,
}: SharedStateCardProps) {
  return (
    <div
      role={role}
      className={cn(
        'flex flex-col items-start gap-3 rounded-card border border-hairline bg-card p-5 shadow-card',
        className,
      )}
    >
      <div
        className={cn(
          'inline-flex h-10 w-10 items-center justify-center rounded-control',
          iconClassName,
        )}
        style={iconStyle}
      >
        <DirectionalIcon icon={icon} size={20} />
      </div>
      <div>
        <h3 className="text-base font-semibold text-primary">{title}</h3>
        <p className="mt-1 text-sm text-secondary">{description}</p>
      </div>
      {actionLabel && onAction ? (
        <Button variant={actionVariant} size="md" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}

export interface EmptyStateProps extends StateCardProps {
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Calm Arabic empty state explaining absence of results with a single recovery action.
 */
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon = SearchX,
  className,
}: EmptyStateProps) {
  return (
    <StateCard
      title={title}
      description={description}
      icon={icon}
      iconClassName="bg-raised text-secondary"
      actionLabel={actionLabel}
      actionVariant="secondary"
      onAction={onAction}
      className={className}
    />
  );
}

export interface ErrorStateProps extends StateCardProps {
  retryLabel?: string;
  onRetry?: () => void;
}

/**
 * Plain-Arabic operational error banner with direct recovery action (no raw error codes).
 */
export function ErrorState({
  title,
  description,
  retryLabel = 'تحديث النتائج',
  onRetry,
  icon = AlertTriangle,
  className,
}: ErrorStateProps) {
  return (
    <StateCard
      role="alert"
      title={title}
      description={description}
      icon={icon}
      iconStyle={{
        backgroundColor: 'var(--status-danger-bg)',
        color: 'var(--status-danger)',
      }}
      actionLabel={onRetry ? retryLabel : undefined}
      actionVariant="outline"
      onAction={onRetry}
      className={className}
    />
  );
}

export interface SuccessStateProps extends StateCardProps {
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Positive confirmation state card for completed booking and operational transitions.
 */
export function SuccessState({
  title,
  description,
  actionLabel,
  onAction,
  icon = CheckCircle2,
  className,
}: SuccessStateProps) {
  return (
    <StateCard
      role="status"
      title={title}
      description={description}
      icon={icon}
      iconStyle={{
        backgroundColor: 'var(--status-positive-bg)',
        color: 'var(--status-positive)',
      }}
      actionLabel={actionLabel}
      actionVariant="primary"
      onAction={onAction}
      className={className}
    />
  );
}

import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { DirectionalIcon } from './DirectionalIcon';

export type ConnectionBannerState = 'online' | 'reconnecting' | 'offline';

export interface ConnectionBannerProps {
  state: ConnectionBannerState;
  message?: string;
  onRetry?: () => void;
  showWhenOnline?: boolean;
  className?: string;
}

const DEFAULT_MESSAGES: Record<ConnectionBannerState, string> = {
  online: 'الاتصال اللحظي نشط',
  reconnecting: 'انقطع الاتصال اللحظي — جارٍ إعادة المزامنة',
  offline: 'تعذر الاتصال بالخادم — يتم حفظ مسودتك محلياً',
};

/**
 * Real-time Socket.IO & network resilience banner using polite status or assertive alert urgency.
 */
export function ConnectionBanner({
  state,
  message,
  onRetry,
  showWhenOnline = false,
  className,
}: ConnectionBannerProps) {
  if (state === 'online' && !showWhenOnline) {
    return null;
  }

  const isOffline = state === 'offline';
  const role = isOffline ? 'alert' : 'status';
  const ariaLive = isOffline ? 'assertive' : 'polite';
  const resolvedMessage = message ?? DEFAULT_MESSAGES[state];

  const toneStyles =
    state === 'online'
      ? { backgroundColor: 'var(--status-live-bg)', color: 'var(--status-live)' }
      : state === 'reconnecting'
        ? { backgroundColor: 'var(--status-warning-bg)', color: 'var(--status-warning)' }
        : { backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger)' };

  const Icon = state === 'online' ? Wifi : state === 'reconnecting' ? RefreshCw : WifiOff;

  return (
    <div
      role={role}
      aria-live={ariaLive}
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-control border border-hairline px-4 py-2.5 text-sm font-medium',
        className,
      )}
      style={toneStyles}
    >
      <div className="flex items-center gap-2.5">
        <DirectionalIcon icon={Icon} size={18} />
        <span>{resolvedMessage}</span>
      </div>
      {onRetry && state !== 'online' ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          إعادة المحاولة
        </Button>
      ) : null}
    </div>
  );
}

import { formatEgpCurrency } from '@smart-fleet/shared';
import { cn } from '@/lib/cn';
import { Bdi } from './Bdi';
import { Button } from './Button';

export interface BookingStickyCtaProps {
  amount: string | number;
  ctaLabel: string;
  onConfirm: () => void;
  summaryLabel?: string;
  hintText?: string;
  disabled?: boolean;
  loading?: boolean;
  tone?: 'primary' | 'signal';
  position?: 'sticky' | 'fixed' | 'static';
  safeArea?: boolean;
  className?: string;
}

/**
 * Safe-area padded bottom action bar displaying Western-digit EGP fare and primary booking action.
 */
export function BookingStickyCta({
  amount,
  ctaLabel,
  onConfirm,
  summaryLabel = 'الإجمالي',
  hintText,
  disabled = false,
  loading = false,
  tone = 'primary',
  position = 'sticky',
  safeArea = position !== 'static',
  className,
}: BookingStickyCtaProps) {
  const formattedFare = formatEgpCurrency(amount, 'ar-EG');

  const positionClass =
    position === 'fixed'
      ? 'fixed inset-x-0 bottom-0 z-30'
      : position === 'sticky'
        ? 'sticky bottom-0 z-20'
        : 'relative';

  return (
    <div
      data-testid="booking-sticky-cta"
      className={cn(
        positionClass,
        'border-t border-hairline bg-card px-4 pt-3 shadow-floating',
        !safeArea && 'pb-3',
        className,
      )}
      style={
        safeArea
          ? { paddingBlockEnd: 'max(12px, env(safe-area-inset-bottom, 0px))' }
          : undefined
      }
    >
      <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-muted">{summaryLabel}</div>
          <div className="text-xl font-semibold leading-[1.2] text-primary tabular-nums">
            <Bdi mono>{formattedFare}</Bdi>
          </div>
          {hintText ? <div className="mt-0.5 text-[13px] text-secondary">{hintText}</div> : null}
        </div>

        <Button
          variant={tone}
          size="lg"
          disabled={disabled || loading}
          onClick={onConfirm}
          className="min-h-[48px] min-w-[160px] flex-1 sm:flex-none"
        >
          {loading ? 'جارٍ التنفيذ...' : ctaLabel}
        </Button>
      </div>
    </div>
  );
}

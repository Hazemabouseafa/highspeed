import {
  formatArabicRelativeAge,
  formatCairoDateTime,
  LOCATION_FRESHNESS_META,
  LocationFreshness,
} from '@smart-fleet/shared';
import { cn } from '@/lib/cn';
import { Bdi } from './Bdi';

export interface FreshnessBadgeProps {
  freshness: LocationFreshness;
  recordedAt?: Date | string | number | null;
  now?: Date | string | number;
  showCairoTime?: boolean;
  className?: string;
}

function tryFormatCairoTime(recordedAt: Date | string | number | null | undefined): string | null {
  if (recordedAt === null || recordedAt === undefined) return null;
  try {
    return formatCairoDateTime(recordedAt, 'ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
}

/**
 * GPS telemetry honesty badge pairing semantic freshness state with explicit relative and Cairo timestamps.
 */
export function FreshnessBadge({
  freshness,
  recordedAt,
  now,
  showCairoTime = true,
  className,
}: FreshnessBadgeProps) {
  const meta = LOCATION_FRESHNESS_META[freshness];
  const hasTimestamp = recordedAt !== undefined && recordedAt !== null;
  const relativeAge = hasTimestamp ? formatArabicRelativeAge(recordedAt, now) : null;
  const cairoTime = hasTimestamp && showCairoTime ? tryFormatCairoTime(recordedAt) : null;

  return (
    <span
      data-freshness={freshness}
      className={cn(
        'inline-flex flex-wrap items-center gap-2 rounded-tag px-2.5 py-1 text-[13px] font-medium leading-[1.5]',
        className,
      )}
      style={{
        backgroundColor: `var(${meta.bgToken})`,
        color: `var(${meta.fgToken})`,
      }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: `var(${meta.fgToken})` }}
      />
      <span>{meta.labelAr}</span>
      {relativeAge ? (
        <span className="text-[13px] opacity-90">
          <Bdi>{relativeAge}</Bdi>
        </span>
      ) : freshness !== LocationFreshness.UNKNOWN ? (
        <span className="text-[13px] opacity-90">لم تُسجَّل قراءة</span>
      ) : null}
      {cairoTime ? (
        <Bdi mono ltr className="text-[12px] opacity-90">
          {cairoTime}
        </Bdi>
      ) : null}
    </span>
  );
}

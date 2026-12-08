import {
  formatArabicRelativeAge,
  formatCairoDateTime,
  LOCATION_FRESHNESS_META,
  type LocationFreshness,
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
  const relativeAge = formatArabicRelativeAge(recordedAt, now);
  const cairoTime = showCairoTime ? tryFormatCairoTime(recordedAt) : null;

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
      {recordedAt !== undefined && recordedAt !== null ? (
        <Bdi mono className="text-[12px] opacity-90">
          {relativeAge}
          {cairoTime ? ` · ${cairoTime}` : ''}
        </Bdi>
      ) : (
        <Bdi mono className="text-[12px] opacity-90">
          {relativeAge}
        </Bdi>
      )}
    </span>
  );
}

import {
  formatArabicRelativeAge,
  formatCairoDateTime,
  GpsSource,
  isManualGpsSource,
  LOCATION_FRESHNESS_META,
  LocationFreshness,
  TelemetryMode,
} from '@smart-fleet/shared';
import { cn } from '@/lib/cn';
import { Bdi } from './Bdi';

export interface FreshnessBadgeProps {
  freshness: LocationFreshness;
  recordedAt?: Date | string | number | null;
  lastUpdatedAt?: Date | string | number | null;
  now?: Date | string | number;
  showCairoTime?: boolean;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode?: TelemetryMode | null;
  className?: string;
}

interface TelemetryBadgePresentation {
  label: string;
  bgToken: string;
  fgToken: string;
  resolvedMode: TelemetryMode;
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

function resolveTelemetryPresentation(
  freshness: LocationFreshness,
  positionSource: GpsSource | null | undefined,
  telemetryMode: TelemetryMode | null | undefined,
): TelemetryBadgePresentation {
  const hasExplicitTelemetry = positionSource !== undefined || telemetryMode !== undefined;

  if (!hasExplicitTelemetry) {
    const meta = LOCATION_FRESHNESS_META[freshness];
    return {
      label: meta.labelAr,
      bgToken: meta.bgToken,
      fgToken: meta.fgToken,
      resolvedMode:
        freshness === LocationFreshness.UNKNOWN ? TelemetryMode.UNPINNED : TelemetryMode.GPS,
    };
  }

  if (telemetryMode === TelemetryMode.UNPINNED || freshness === LocationFreshness.UNKNOWN) {
    return {
      label: 'غير محدد الموقع',
      bgToken: '--status-unknown-bg',
      fgToken: '--status-unknown',
      resolvedMode: TelemetryMode.UNPINNED,
    };
  }

  if (positionSource === GpsSource.MANUAL_ADMIN) {
    return {
      label: 'تحديث يدوي - الإدارة',
      bgToken: '--status-info-bg',
      fgToken: '--status-info',
      resolvedMode: TelemetryMode.MANUAL,
    };
  }

  if (positionSource === GpsSource.MANUAL_DRIVER) {
    return {
      label: 'تحديث يدوي - السائق',
      bgToken: '--status-info-bg',
      fgToken: '--status-info',
      resolvedMode: TelemetryMode.MANUAL,
    };
  }

  if (telemetryMode === TelemetryMode.MANUAL) {
    return {
      label: 'تحديث يدوي',
      bgToken: '--status-info-bg',
      fgToken: '--status-info',
      resolvedMode: TelemetryMode.MANUAL,
    };
  }

  if (freshness === LocationFreshness.LIVE) {
    return {
      label: 'تتبع GPS مباشر',
      bgToken: '--status-live-bg',
      fgToken: '--status-live',
      resolvedMode: TelemetryMode.GPS,
    };
  }

  const meta = LOCATION_FRESHNESS_META[freshness];
  return {
    label: meta.labelAr,
    bgToken: meta.bgToken,
    fgToken: meta.fgToken,
    resolvedMode: TelemetryMode.GPS,
  };
}

/**
 * Telemetry honesty badge displaying explicit Manual Admin/Driver pins, live GPS status,
 * or unpinned state alongside optional Cairo hub zone and relative/Cairo timestamps.
 */
export function FreshnessBadge({
  freshness,
  recordedAt,
  lastUpdatedAt,
  now,
  showCairoTime = true,
  positionSource,
  manualZoneNameAr,
  telemetryMode,
  className,
}: FreshnessBadgeProps) {
  const presentation = resolveTelemetryPresentation(freshness, positionSource, telemetryMode);
  const timestamp = recordedAt ?? lastUpdatedAt;
  const hasTimestamp = timestamp !== undefined && timestamp !== null;
  const relativeAge = hasTimestamp ? formatArabicRelativeAge(timestamp, now) : null;
  const cairoTime = hasTimestamp && showCairoTime ? tryFormatCairoTime(timestamp) : null;
  const zoneLabel =
    presentation.resolvedMode !== TelemetryMode.UNPINNED && manualZoneNameAr?.trim()
      ? manualZoneNameAr.trim()
      : null;
  const showMissingReadingHint =
    !relativeAge &&
    freshness !== LocationFreshness.UNKNOWN &&
    presentation.resolvedMode === TelemetryMode.GPS &&
    !isManualGpsSource(positionSource);

  return (
    <span
      data-freshness={freshness}
      data-telemetry-mode={presentation.resolvedMode}
      data-position-source={positionSource ?? undefined}
      className={cn(
        'inline-flex flex-wrap items-center gap-2 rounded-tag px-2.5 py-1 text-[13px] font-medium leading-[1.5]',
        className,
      )}
      style={{
        backgroundColor: `var(${presentation.bgToken})`,
        color: `var(${presentation.fgToken})`,
      }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: `var(${presentation.fgToken})` }}
      />
      <span>{presentation.label}</span>
      {zoneLabel ? (
        <>
          <span aria-hidden="true" className="opacity-70">
            ·
          </span>
          <span className="text-[13px] font-normal opacity-95">
            <Bdi>{zoneLabel}</Bdi>
          </span>
        </>
      ) : null}
      {relativeAge ? (
        <span className="text-[13px] opacity-90">
          <Bdi>{relativeAge}</Bdi>
        </span>
      ) : showMissingReadingHint ? (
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

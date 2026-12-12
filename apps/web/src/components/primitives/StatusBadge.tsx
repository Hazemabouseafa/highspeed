import {
  BOOKING_STATUS_META,
  PAYMENT_STATUS_META,
  TRIP_REQUEST_STATUS_META,
  TRIP_STATUS_META,
  type BookingStatus,
  type PaymentStatus,
  type StatusMetadata,
  type TripRequestStatus,
  type TripStatus,
} from '@smart-fleet/shared';
import { cn } from '@/lib/cn';

export type TelemetryStatusValue =
  | 'MANUAL_ADMIN'
  | 'MANUAL_DRIVER'
  | 'MANUAL'
  | 'GPS'
  | 'UNPINNED';

const TELEMETRY_STATUS_META: Record<TelemetryStatusValue, StatusMetadata> = {
  MANUAL_ADMIN: {
    labelAr: 'تحديث يدوي - الإدارة',
    labelEn: 'Manual admin update',
    tone: 'primary',
    bgToken: '--status-info-bg',
    fgToken: '--status-info',
  },
  MANUAL_DRIVER: {
    labelAr: 'تحديث يدوي - السائق',
    labelEn: 'Manual driver update',
    tone: 'primary',
    bgToken: '--status-info-bg',
    fgToken: '--status-info',
  },
  MANUAL: {
    labelAr: 'تشغيل يدوي',
    labelEn: 'Manual operations',
    tone: 'primary',
    bgToken: '--status-info-bg',
    fgToken: '--status-info',
  },
  GPS: {
    labelAr: 'تتبع GPS مباشر',
    labelEn: 'Live GPS',
    tone: 'live',
    bgToken: '--status-live-bg',
    fgToken: '--status-live',
  },
  UNPINNED: {
    labelAr: 'غير محدد الموقع',
    labelEn: 'Unpinned',
    tone: 'unknown',
    bgToken: '--status-unknown-bg',
    fgToken: '--status-unknown',
  },
};

export type StatusBadgeProps = (
  | { domain: 'booking'; status: BookingStatus }
  | { domain: 'payment'; status: PaymentStatus }
  | { domain: 'trip'; status: TripStatus }
  | { domain: 'tripRequest'; status: TripRequestStatus }
  | { domain: 'telemetry'; status: TelemetryStatusValue }
) & {
  className?: string;
};

function resolveStatusMetadata(props: StatusBadgeProps): StatusMetadata {
  switch (props.domain) {
    case 'booking':
      return BOOKING_STATUS_META[props.status];
    case 'payment':
      return PAYMENT_STATUS_META[props.status];
    case 'trip':
      return TRIP_STATUS_META[props.status];
    case 'tripRequest':
      return TRIP_REQUEST_STATUS_META[props.status];
    case 'telemetry':
      return TELEMETRY_STATUS_META[props.status];
  }
}

/**
 * Decoupled status pill consuming canonical Arabic labels and CSS variable tokens from @smart-fleet/shared.
 */
export function StatusBadge(props: StatusBadgeProps) {
  const meta = resolveStatusMetadata(props);

  return (
    <span
      data-status-domain={props.domain}
      data-status-value={props.status}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-tag px-2.5 py-1 text-[13px] font-medium leading-[1.5]',
        props.className,
      )}
      style={{
        backgroundColor: `var(${meta.bgToken})`,
        color: `var(${meta.fgToken})`,
      }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: `var(${meta.fgToken})` }}
      />
      <span>{meta.labelAr}</span>
    </span>
  );
}

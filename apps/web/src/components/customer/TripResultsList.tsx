'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TripKind,
} from '@smart-fleet/shared';
import { Clock, MapPin, Users } from 'lucide-react';
import {
  Bdi,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  FreshnessBadge,
  SkeletonBlock,
} from '@/components/primitives';
import {
  formatEtaSourceLabel,
  isBookableFixedTrip,
  isBookableMatchingCandidate,
  isManualOrUnpinnedCandidate,
  type MatchingPublicCandidateDto,
  type PublicTripDto,
} from '@/lib/customer-api';
import { cn } from '@/lib/cn';

export interface TripResultsListProps {
  tripKind: TripKind;
  bookingType: BookingType;
  seatCount: number;
  loading: boolean;
  error: string | null;
  trips: readonly PublicTripDto[];
  matchingCandidates: readonly MatchingPublicCandidateDto[];
  selectedTripId: string | null;
  onSelectTrip: (trip: PublicTripDto) => void;
  onRetry: () => void;
  onSwitchToFlexible: () => void;
}

export function TripResultsList({
  tripKind,
  bookingType,
  seatCount,
  loading,
  error,
  trips,
  matchingCandidates,
  selectedTripId,
  onSelectTrip,
  onRetry,
  onSwitchToFlexible,
}: TripResultsListProps) {
  if (loading) {
    return (
      <div className="flex flex-col gap-3">
        <SkeletonBlock variant="card" label="جارٍ تحميل الرحلات المتاحة" />
        <SkeletonBlock variant="card" label="جارٍ تحميل خيارات المطابقة" />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="تعذر تحديث قائمة الرحلات"
        description={error}
        retryLabel="تحديث المركبات المتاحة"
        onRetry={onRetry}
      />
    );
  }

  const bookableFixedTrips = trips.filter((trip) =>
    isBookableFixedTrip(trip, bookingType, seatCount),
  );
  const eligibleMatches = matchingCandidates.filter(isBookableMatchingCandidate);

  if (tripKind === TripKind.FIXED_ROUTE) {
    if (bookableFixedTrips.length === 0) {
      return (
        <EmptyState
          title="لا توجد رحلات ثابتة متاحة بهذه المعايير"
          description="يمكنك تغيير التاريخ أو المسار أو إرسال طلب رحلة مرنة للسائقين القريبين."
          actionLabel="الانتقال إلى الرحلة المرنة"
          onAction={onSwitchToFlexible}
        />
      );
    }

    return (
      <div className="flex flex-col gap-3" role="list" aria-label="الرحلات الثابتة المتاحة">
        {bookableFixedTrips.map((trip) => {
          const isSelected = trip.id === selectedTripId;
          const matchedCandidate = eligibleMatches.find((m) => m.tripId === trip.id) ?? null;
          const displayPrice =
            bookingType === BookingType.FULL_VEHICLE
              ? trip.fullVehiclePrice
              : trip.seatPrice;

          return (
            <article
              key={trip.id}
              role="listitem"
              className={cn(
                'flex flex-col gap-3 rounded-card border bg-card p-4 shadow-control transition-colors duration-fast ease-standard',
                isSelected ? 'border-accent-primary bg-accent-primary-subtle/20' : 'border-hairline',
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-tag bg-accent-primary-subtle px-2 py-0.5 text-[13px] font-medium text-accent-primary">
                      خط ثابت
                    </span>
                    {trip.route?.code ? (
                      <Bdi mono ltr className="text-[13px] text-muted">
                        {trip.route.code}
                      </Bdi>
                    ) : null}
                  </div>
                  <h3 className="mt-1.5 text-base font-semibold text-primary">
                    {trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`}
                  </h3>
                </div>

                <div className="text-end">
                  <div className="text-base font-semibold text-primary tabular-nums">
                    <Bdi mono>{formatEgpCurrency(displayPrice, 'ar-EG')}</Bdi>
                  </div>
                  <div className="text-[13px] text-muted">
                    {bookingType === BookingType.FULL_VEHICLE ? 'للمركبة بالكامل' : 'للمقعد الواحد'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[13px] text-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <DirectionalIcon icon={Clock} size={16} />
                  <Bdi mono ltr>
                    {formatCairoDateTime(trip.scheduledDepartureAt, 'ar-EG', {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Bdi>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <DirectionalIcon icon={Users} size={16} />
                  <span>
                    {bookingType === BookingType.FULL_VEHICLE
                      ? `مركبة كاملة متاحة (${trip.totalSeatCapacity} مقاعد)`
                      : `متاح ${trip.availableSeats} من ${trip.totalSeatCapacity} مقاعد`}
                  </span>
                </span>
              </div>

              {matchedCandidate ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FreshnessBadge
                      freshness={matchedCandidate.locationFreshness}
                      recordedAt={matchedCandidate.lastGpsRecordedAt}
                      positionSource={matchedCandidate.positionSource}
                      manualZoneNameAr={matchedCandidate.manualZoneNameAr}
                      telemetryMode={matchedCandidate.telemetryMode}
                      showCairoTime
                    />
                    {isManualOrUnpinnedCandidate(matchedCandidate) ||
                    matchedCandidate.vehicleId === null ? (
                      <span className="rounded-tag border border-hairline bg-raised px-2 py-0.5 text-[13px] font-medium text-primary">
                        جاهز للإسناد اليدوي
                      </span>
                    ) : null}
                  </div>
                  {matchedCandidate.etaMinutes !== null ? (
                    <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] font-medium text-secondary tabular-nums">
                      الوصول خلال {matchedCandidate.etaMinutes} دقيقة (
                      {formatEtaSourceLabel(matchedCandidate.etaSource)})
                    </span>
                  ) : isManualOrUnpinnedCandidate(matchedCandidate) ||
                    matchedCandidate.vehicleId === null ? (
                    <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] font-medium text-secondary">
                      يحدد وقت الوصول بعد تأكيد السائق
                    </span>
                  ) : null}
                </div>
              ) : null}

              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectTrip(trip)}
                className={cn(
                  'inline-flex min-h-[44px] w-full items-center justify-center rounded-control px-4 text-sm font-medium transition-colors duration-fast ease-standard',
                  isSelected
                    ? 'bg-accent-primary text-accent-primary-fg'
                    : 'border border-hairline bg-raised text-primary hover:bg-card',
                )}
              >
                {isSelected ? 'الرحلة محددة للحجز' : 'اختيار هذه الرحلة'}
              </button>
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {eligibleMatches.length === 0 ? (
        <EmptyState
          title="لا توجد مركبات مرنة محددة حالياً"
          description="يمكنك إرسال طلب رحلة مرنة الآن وسيصل فوراً إلى فريق التشغيل والسائقين المؤهلين."
        />
      ) : (
        <div className="flex flex-col gap-3" role="list" aria-label="المركبات المرنة القريبة">
          {eligibleMatches.map((candidate, index) => {
            const isManualCandidate = isManualOrUnpinnedCandidate(candidate);

            return (
              <article
                key={candidate.vehicleId ?? `match-${index}`}
                role="listitem"
                className="flex flex-col gap-2.5 rounded-card border border-hairline bg-card p-4 shadow-control"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-tag bg-accent-signal-subtle px-2 py-0.5 text-[13px] font-medium text-accent-signal">
                        رحلة مرنة
                      </span>
                      {isManualCandidate ? (
                        <span className="rounded-tag border border-hairline bg-raised px-2 py-0.5 text-[13px] font-medium text-primary">
                          جاهز للإسناد اليدوي
                        </span>
                      ) : null}
                    </div>
                    <h3 className="mt-1.5 text-base font-semibold text-primary">
                      {candidate.vehicle ? (
                        <Bdi>
                          {candidate.vehicle.make} {candidate.vehicle.model}
                        </Bdi>
                      ) : isManualCandidate ? (
                        'مركبة متاحة للإسناد اليدوي'
                      ) : (
                        'مركبة مؤهلة قريبة'
                      )}
                    </h3>
                  </div>
                  <div className="text-end">
                    <div className="text-base font-semibold text-primary tabular-nums">
                      <Bdi mono>{formatEgpCurrency(candidate.quotedPriceEgp, 'ar-EG')}</Bdi>
                    </div>
                    <div className="text-[13px] text-muted">
                      {candidate.etaMinutes === null && isManualCandidate
                        ? 'تقدير تشغيلي مبدئي'
                        : 'تقدير أولي'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FreshnessBadge
                    freshness={candidate.locationFreshness}
                    recordedAt={candidate.lastGpsRecordedAt}
                    positionSource={candidate.positionSource}
                    manualZoneNameAr={candidate.manualZoneNameAr}
                    telemetryMode={candidate.telemetryMode}
                    showCairoTime
                  />
                  {candidate.etaMinutes !== null ? (
                    <span className="inline-flex items-center gap-1 rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary tabular-nums">
                      <DirectionalIcon icon={MapPin} size={14} />
                      <span>
                        خلال {candidate.etaMinutes} دقيقة ({formatEtaSourceLabel(candidate.etaSource)})
                      </span>
                    </span>
                  ) : isManualCandidate || candidate.etaSource === 'ESTIMATED_FALLBACK' ? (
                    <span className="inline-flex items-center gap-1 rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary">
                      <DirectionalIcon icon={MapPin} size={14} />
                      <span>يحدد وقت الوصول بعد تأكيد السائق</span>
                    </span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  PaymentMethod,
  TripStatus,
} from '@smart-fleet/shared';
import { Banknote, CheckCircle2, Phone, Receipt } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import { ConfirmDialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  collectDriverCashPayment,
  formatArabicSeatCount,
  isAbortError,
  isCashCollectableBooking,
  listActiveAndRecentDriverTrips,
  listDriverTripBookings,
  resolveDriverErrorMessage,
  type DriverManifestBookingDto,
  type DriverTripDto,
} from '@/lib/driver-api';
import { DriverShellBoundary, useDriverPortal } from './DriverShell';

interface CashBookingEntry {
  trip: DriverTripDto;
  booking: DriverManifestBookingDto;
}

type PaymentFilterTab = 'ALL' | 'UNPAID';

const MANIFEST_FETCH_CHUNK_SIZE = 10;

function sortCashEntries(entries: readonly CashBookingEntry[]): CashBookingEntry[] {
  return [...entries].sort((a, b) => {
    const aCollectable = isCashCollectableBooking(a.booking) ? 0 : 1;
    const bCollectable = isCashCollectableBooking(b.booking) ? 0 : 1;
    if (aCollectable !== bCollectable) return aCollectable - bCollectable;
    return new Date(b.booking.createdAt).getTime() - new Date(a.booking.createdAt).getTime();
  });
}

function DriverPaymentsContent() {
  const { subscribeRealtime, reportDriverApiError, accountSuspendedMessage } = useDriverPortal();

  const [entries, setEntries] = useState<CashBookingEntry[]>([]);
  const [filterTab, setFilterTab] = useState<PaymentFilterTab>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] = useState<CashBookingEntry | null>(null);
  const [receiptReference, setReceiptReference] = useState('');
  const [collecting, setCollecting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const knownTripsRef = useRef<Map<string, DriverTripDto>>(new Map());
  const realtimeRefreshControllersRef = useRef<Map<string, AbortController>>(new Map());

  const fetchAllCashBookings = useCallback(
    async (signal: AbortSignal) => {
      const trips = await listActiveAndRecentDriverTrips(signal);
      if (signal.aborted) return;

      const eligibleTrips = trips.filter((trip) => trip.status !== TripStatus.CANCELLED);
      knownTripsRef.current = new Map(eligibleTrips.map((trip) => [trip.id, trip]));

      const collected: CashBookingEntry[] = [];
      let suspended = false;
      let failedCount = 0;
      let firstFailureMessage: string | null = null;

      for (let i = 0; i < eligibleTrips.length; i += MANIFEST_FETCH_CHUNK_SIZE) {
        if (signal.aborted || suspended) break;
        const batch = eligibleTrips.slice(i, i + MANIFEST_FETCH_CHUNK_SIZE);
        const manifests = await Promise.allSettled(
          batch.map((trip) =>
            listDriverTripBookings(trip.id, { limit: 100 }, signal).then((res) => ({
              trip,
              items: res.items,
            })),
          ),
        );

        if (signal.aborted) return;

        for (const result of manifests) {
          if (result.status === 'fulfilled') {
            for (const booking of result.value.items) {
              if (booking.paymentMethod === PaymentMethod.CASH) {
                collected.push({ trip: result.value.trip, booking });
              }
            }
          } else if (!isAbortError(result.reason)) {
            if (reportDriverApiError(result.reason)) {
              suspended = true;
            } else {
              failedCount += 1;
              firstFailureMessage ??= resolveDriverErrorMessage(
                result.reason,
                'تعذر تحميل قائمة التحصيل النقدي',
              );
            }
          }
        }

        if (suspended) break;
      }

      if (signal.aborted) return;

      setEntries(sortCashEntries(collected));
      if (!suspended && failedCount > 0) {
        setError(firstFailureMessage ?? 'تعذر تحميل قائمة التحصيل النقدي');
      } else {
        setError(null);
      }
    },
    [reportDriverApiError],
  );

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadCashBookings() {
      setLoading(true);
      setError(null);
      try {
        await fetchAllCashBookings(controller.signal);
      } catch (err) {
        if (!active || isAbortError(err)) return;
        if (!reportDriverApiError(err)) {
          setError(resolveDriverErrorMessage(err, 'تعذر تحميل قائمة التحصيل النقدي'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadCashBookings();
    return () => {
      active = false;
      controller.abort();
    };
  }, [fetchAllCashBookings, reloadNonce, reportDriverApiError]);

  useEffect(() => {
    const controllers = realtimeRefreshControllersRef.current;
    const unsubscribe = subscribeRealtime({
      onBookingUpdated: (payload) => {
        setEntries((prev) =>
          prev.some((entry) => entry.booking.bookingId === payload.bookingId)
            ? sortCashEntries(
                prev.map((entry) =>
                  entry.booking.bookingId === payload.bookingId
                    ? {
                        ...entry,
                        booking: {
                          ...entry.booking,
                          status: payload.status,
                          paymentStatus: payload.paymentStatus ?? entry.booking.paymentStatus,
                        },
                      }
                    : entry,
                ),
              )
            : prev,
        );

        const knownTrip = knownTripsRef.current.get(payload.tripId);
        const key = knownTrip ? knownTrip.id : '__all__';
        controllers.get(key)?.abort();
        const controller = new AbortController();
        controllers.set(key, controller);

        if (knownTrip) {
          void listDriverTripBookings(knownTrip.id, { limit: 100 }, controller.signal)
            .then((res) => {
              if (controller.signal.aborted) return;
              const freshTripEntries: CashBookingEntry[] = res.items
                .filter((booking) => booking.paymentMethod === PaymentMethod.CASH)
                .map((booking) => ({ trip: knownTrip, booking }));
              setEntries((prev) =>
                sortCashEntries([
                  ...prev.filter((entry) => entry.trip.id !== knownTrip.id),
                  ...freshTripEntries,
                ]),
              );
            })
            .catch((err) => {
              if (controller.signal.aborted || isAbortError(err)) return;
              if (!reportDriverApiError(err)) {
                setError(resolveDriverErrorMessage(err, 'تعذر تحديث قائمة التحصيل النقدي'));
              }
            })
            .finally(() => {
              if (controllers.get(key) === controller) {
                controllers.delete(key);
              }
            });
        } else {
          void fetchAllCashBookings(controller.signal)
            .catch((err) => {
              if (controller.signal.aborted || isAbortError(err)) return;
              if (!reportDriverApiError(err)) {
                setError(resolveDriverErrorMessage(err, 'تعذر تحديث قائمة التحصيل النقدي'));
              }
            })
            .finally(() => {
              if (controllers.get(key) === controller) {
                controllers.delete(key);
              }
            });
        }
      },
    });

    return () => {
      unsubscribe();
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, [fetchAllCashBookings, reportDriverApiError, subscribeRealtime]);

  const filteredEntries = useMemo(() => {
    if (filterTab === 'UNPAID') {
      return entries.filter((item) => isCashCollectableBooking(item.booking));
    }
    return entries;
  }, [entries, filterTab]);

  const unpaidCount = useMemo(
    () => entries.filter((item) => isCashCollectableBooking(item.booking)).length,
    [entries],
  );

  const handleConfirmCollection = useCallback(async () => {
    if (!activeTarget) return;
    setCollecting(true);
    setError(null);
    setToastMessage(null);

    try {
      const outcome = await collectDriverCashPayment(activeTarget.booking.bookingId, {
        collectedAmount: activeTarget.booking.totalAmount,
        receiptReference: receiptReference.trim() || undefined,
      });

      setEntries((prev) =>
        prev.map((entry) =>
          entry.booking.bookingId === outcome.bookingId
            ? {
                ...entry,
                booking: {
                  ...entry.booking,
                  status: outcome.bookingStatus,
                  paymentStatus: outcome.bookingPaymentStatus,
                },
              }
            : entry,
        ),
      );

      setToastMessage(
        `تم تحصيل المبلغ النقدي (${formatEgpCurrency(outcome.payment.amount, 'ar-EG')}) للحجز ${outcome.bookingCode}`,
      );
      setActiveTarget(null);
      setReceiptReference('');
    } catch (err) {
      if (!reportDriverApiError(err)) {
        setError(resolveDriverErrorMessage(err, 'تعذر تسجيل التحصيل النقدي'));
      }
      setActiveTarget(null);
    } finally {
      setCollecting(false);
    }
  }, [activeTarget, receiptReference, reportDriverApiError]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold leading-[1.3] text-primary">التحصيل النقدي</h1>
        <span className="inline-flex items-center gap-1.5 rounded-tag bg-card px-3 py-1.5 text-sm font-medium text-secondary border border-hairline">
          <DirectionalIcon icon={Banknote} size={16} />
          <span>بانتظار التحصيل:</span>
          <Bdi mono className="font-semibold text-primary">
            {unpaidCount}
          </Bdi>
        </span>
      </div>

      <div role="tablist" aria-label="تصفية المدفوعات النقدية" className="flex flex-wrap gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={filterTab === 'ALL'}
          onClick={() => setFilterTab('ALL')}
          className={cn(
            'inline-flex min-h-[44px] items-center rounded-control border px-4 text-sm font-medium transition-colors duration-fast ease-standard',
            filterTab === 'ALL'
              ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
              : 'border-hairline bg-card text-secondary hover:bg-raised hover:text-primary',
          )}
        >
          جميع الحجوزات النقدية ({entries.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filterTab === 'UNPAID'}
          onClick={() => setFilterTab('UNPAID')}
          className={cn(
            'inline-flex min-h-[44px] items-center rounded-control border px-4 text-sm font-medium transition-colors duration-fast ease-standard',
            filterTab === 'UNPAID'
              ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
              : 'border-hairline bg-card text-secondary hover:bg-raised hover:text-primary',
          )}
        >
          بانتظار التحصيل ({unpaidCount})
        </button>
      </div>

      {toastMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-card border border-hairline px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-positive-bg)',
            color: 'var(--status-positive)',
          }}
        >
          <DirectionalIcon icon={CheckCircle2} size={18} />
          <span>{toastMessage}</span>
        </div>
      ) : null}

      {error && !accountSuspendedMessage ? (
        <ErrorState
          title="تعذر إتمام عملية التحصيل"
          description={error}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-3">
          <SkeletonBlock variant="card" label="جارٍ تحميل حجوزات الدفع النقدي" />
          <SkeletonBlock variant="card" label="جارٍ التحميل" />
        </div>
      ) : filteredEntries.length === 0 ? (
        error || accountSuspendedMessage ? null : (
          <EmptyState
            title="لا توجد حجوزات نقدية في هذا التصنيف"
            description="تظهر هنا جميع الحجوزات المحددة بالدفع النقدي على رحلاتك النشطة والسابقة."
          />
        )
      ) : (
        <div className="flex flex-col gap-3">
          {filteredEntries.map((entry) => {
            const { trip, booking } = entry;
            const collectable = isCashCollectableBooking(booking);

            return (
              <article
                key={booking.bookingId}
                className="flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-4 shadow-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Bdi mono ltr className="text-sm font-semibold text-primary">
                        {booking.bookingCode}
                      </Bdi>
                      <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary">
                        {booking.bookingType === BookingType.FULL_VEHICLE
                          ? 'مركبة كاملة'
                          : formatArabicSeatCount(booking.seatCount)}
                      </span>
                    </div>

                    <h2 className="mt-1.5 text-base font-semibold text-primary">
                      <Bdi>{booking.passenger.fullName || 'راكب'}</Bdi>
                    </h2>

                    <p className="mt-0.5 text-sm text-secondary">
                      <Bdi>{trip.originNameAr}</Bdi> ← <Bdi>{trip.destinationNameAr}</Bdi>
                    </p>
                  </div>

                  <div className="text-end">
                    <div className="text-lg font-semibold text-primary tabular-nums">
                      <Bdi mono>{formatEgpCurrency(booking.totalAmount, 'ar-EG')}</Bdi>
                    </div>
                    <Bdi mono ltr className="text-[12px] text-muted">
                      {formatCairoDateTime(trip.scheduledDepartureAt, 'ar-EG')}
                    </Bdi>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge domain="booking" status={booking.status} />
                    <StatusBadge domain="payment" status={booking.paymentStatus} />
                  </div>

                  {booking.passenger.phone ? (
                    <a
                      href={`tel:${booking.passenger.phone}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary hover:bg-card"
                    >
                      <DirectionalIcon icon={Phone} size={16} />
                      <Bdi ltr mono>
                        {booking.passenger.phone}
                      </Bdi>
                    </a>
                  ) : null}
                </div>

                {collectable ? (
                  <Button
                    variant="signal"
                    size="lg"
                    fullWidth
                    onClick={() => {
                      setReceiptReference('');
                      setActiveTarget(entry);
                    }}
                  >
                    تحصيل نقدي مؤكد
                  </Button>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(activeTarget)}
        title="تأكيد التحصيل النقدي"
        description={
          activeTarget
            ? `سيتم تأكيد استلام المبلغ النقدي الدقيق للحجز ${activeTarget.booking.bookingCode} من الراكب ${activeTarget.booking.passenger.fullName || ''}.`
            : undefined
        }
        confirmLabel="تأكيد التحصيل النقدي"
        cancelLabel="تراجع"
        variant="signal"
        loading={collecting}
        onConfirm={handleConfirmCollection}
        onCancel={() => setActiveTarget(null)}
      >
        {activeTarget ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between rounded-control border border-hairline bg-raised px-3.5 py-2.5">
              <span className="text-sm font-medium text-secondary">المبلغ المطلوب تحصيله</span>
              <Bdi mono className="text-base font-semibold text-primary tabular-nums">
                {formatEgpCurrency(activeTarget.booking.totalAmount, 'ar-EG')}
              </Bdi>
            </div>

            <div className="sf-field flex flex-col gap-1.5">
              <label htmlFor="cash-receipt-ref" className="text-sm font-medium text-primary">
                مرجع الإيصال (اختياري)
              </label>
              <div className="sf-input-shell flex items-center gap-2 px-3">
                <span aria-hidden="true" className="shrink-0 text-muted">
                  <DirectionalIcon icon={Receipt} size={18} />
                </span>
                <input
                  id="cash-receipt-ref"
                  name="receiptReference"
                  type="text"
                  dir="ltr"
                  maxLength={120}
                  value={receiptReference}
                  onChange={(e) => setReceiptReference(e.target.value)}
                  placeholder="REC-2026-001"
                  className="sf-input-control font-mono text-base tabular-nums"
                />
              </div>
            </div>
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

export function DriverPaymentsClient() {
  return (
    <DriverShellBoundary>
      <DriverPaymentsContent />
    </DriverShellBoundary>
  );
}

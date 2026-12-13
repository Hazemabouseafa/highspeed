'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TripStatus,
} from '@smart-fleet/shared';
import { ArrowRight, Bus, CalendarClock, Clock, Ticket, Users } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Bdi,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  SkeletonBlock,
} from '@/components/primitives';
import { PortalHeader } from '@/components/ui';
import {
  fetchPublicRoutes,
  fetchPublicTrips,
  resolveCustomerErrorMessage,
  type PublicRouteDto,
  type PublicTripDto,
} from '@/lib/customer-api';

/**
 * Simplified, map-free Fixed Routes & Departures directory aligned with High Speed branding.
 * Selecting any trip jumps straight to the 1-click inline checkout on `/`.
 */
export function TripsCatalogClient() {
  const [routes, setRoutes] = useState<PublicRouteDto[]>([]);
  const [trips, setTrips] = useState<PublicTripDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      try {
        const [routesRes, tripsRes] = await Promise.all([
          fetchPublicRoutes({ limit: 20 }, controller.signal),
          fetchPublicTrips({ limit: 20 }, controller.signal),
        ]);
        if (!active) return;
        setRoutes(routesRes.items);
        setTrips(tripsRes.items);
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        setError(resolveCustomerErrorMessage(err, 'تعذر تحميل الخطوط والمواعيد المتاحة'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  const handleRetry = () => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
    toast.info('جارٍ إعادة تحميل جدول الخطوط والمواعيد');
  };

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle="الخطوط والمواعيد"
        rightSlot={
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              حجوزاتي
            </Link>
            <Link
              href="/#quick-book"
              className="inline-flex min-h-[44px] items-center rounded-control bg-[#EA580C] px-3.5 text-sm font-bold text-white hover:bg-[#C2410C]"
            >
              احجز الآن
            </Link>
          </div>
        }
      />

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold leading-[1.3] text-primary sm:text-3xl">
              الخطوط والمواعيد المتاحة
            </h1>
            <p className="mt-1.5 text-sm font-medium text-secondary">
              اختر الموعد المناسب وأكمل الحجز مباشرة من الصفحة الرئيسية دون أي خطوات معقدة.
            </p>
          </div>
          <Link
            href="/#quick-book"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-control bg-[#1653A8] px-4 text-sm font-bold text-white hover:bg-[#0B1F3A]"
          >
            <span>الحجز المباشر</span>
            <DirectionalIcon icon={ArrowRight} directional size={16} />
          </Link>
        </div>

        {loading ? (
          <div className="mt-6 flex flex-col gap-3">
            <SkeletonBlock variant="card" />
            <SkeletonBlock variant="card" />
            <SkeletonBlock variant="card" />
          </div>
        ) : error ? (
          <div className="mt-6">
            <ErrorState
              title="تعذر تحميل الجدول"
              description={error}
              onRetry={handleRetry}
            />
          </div>
        ) : (
          <div className="mt-8 flex flex-col gap-8">
            {/* Scheduled Open Trips */}
            <section aria-labelledby="catalog-trips-heading" className="space-y-4">
              <h2
                id="catalog-trips-heading"
                className="font-display text-xl font-extrabold text-primary"
              >
                المواعيد المتاحة للحجز
              </h2>

              {trips.length === 0 ? (
                <EmptyState
                  title="لا توجد مواعيد مجدولة حاليًا"
                  description="سيتم إتاحة المواعيد الجديدة فور جدولتها من الإدارة."
                  actionLabel="العودة للرئيسية"
                  onAction={() => {
                    window.location.assign('/');
                  }}
                />
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {trips.map((trip, index) => {
                    const isOpenForBooking =
                      trip.availableSeats > 0 &&
                      (trip.status === TripStatus.SCHEDULED ||
                        trip.status === TripStatus.ACCEPTING_REQUESTS ||
                        trip.status === TripStatus.DRIVER_ASSIGNED ||
                        trip.status === TripStatus.READY);

                    return (
                      <motion.article
                        key={trip.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, delay: Math.min(index * 0.04, 0.2) }}
                        className="flex flex-col justify-between gap-4 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
                      >
                        <div>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <h3 className="font-display text-lg font-extrabold text-primary">
                              <Bdi>{trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`}</Bdi>
                            </h3>
                            <span className="rounded-tag bg-[#E8F0FC] px-2.5 py-1 text-xs font-bold text-[#1653A8]">
                              {trip.availableSeats > 0
                                ? `متبقي ${trip.availableSeats} مقاعد`
                                : 'مكتملة المقاعد'}
                            </span>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm font-medium text-secondary">
                            <span className="inline-flex items-center gap-1.5">
                              <CalendarClock size={16} strokeWidth={1.75} aria-hidden="true" />
                              <Bdi ltr mono className="tabular-nums font-semibold">
                                {formatCairoDateTime(trip.scheduledDepartureAt)}
                              </Bdi>
                            </span>
                            <span className="inline-flex items-center gap-1 text-primary">
                              <Ticket size={15} strokeWidth={1.75} className="text-[#1653A8]" aria-hidden="true" />
                              <Bdi mono ltr className="font-bold text-[#1653A8] tabular-nums">
                                {formatEgpCurrency(trip.seatPrice)}
                              </Bdi>
                            </span>
                            <span className="inline-flex items-center gap-1 text-secondary">
                              <Users size={15} strokeWidth={1.75} aria-hidden="true" />
                              <Bdi mono ltr className="font-semibold tabular-nums">
                                كامل: {formatEgpCurrency(trip.fullVehiclePrice)}
                              </Bdi>
                            </span>
                          </div>
                        </div>

                        <div className="flex justify-end border-t border-hairline pt-3">
                          {isOpenForBooking ? (
                            <Link
                              href={`/?tripId=${trip.id}&bookingType=${BookingType.SEAT}#fixed-routes-runway`}
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control bg-[#EA580C] px-5 text-sm font-bold text-white hover:bg-[#C2410C] sm:w-auto"
                            >
                              <span>احجز الآن</span>
                              <DirectionalIcon icon={ArrowRight} directional size={16} />
                            </Link>
                          ) : (
                            <span className="inline-flex min-h-[44px] items-center rounded-control border border-hairline px-4 text-xs font-semibold text-muted">
                              مكتملة المقاعد
                            </span>
                          )}
                        </div>
                      </motion.article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Fixed Routes Overview */}
            {routes.length > 0 ? (
              <section aria-labelledby="catalog-routes-heading" className="space-y-4">
                <h2
                  id="catalog-routes-heading"
                  className="font-display text-xl font-extrabold text-primary"
                >
                  الخطوط العاملة
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {routes.map((route, index) => (
                    <motion.article
                      key={route.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.24, delay: Math.min(index * 0.04, 0.2) }}
                      className="flex flex-col justify-between gap-3 rounded-card border border-hairline bg-card p-4 shadow-control"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-[#1653A8]">
                          <Bus size={17} strokeWidth={2} aria-hidden="true" />
                          <span className="text-xs font-bold">{route.code}</span>
                        </div>
                        <h3 className="font-display text-base font-extrabold text-primary">
                          {route.nameAr}
                        </h3>
                        <p className="text-xs font-medium text-secondary">
                          {route.originNameAr} ← {route.destinationNameAr}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-xs">
                        <span className="inline-flex items-center gap-1 font-semibold text-secondary">
                          <Clock size={14} aria-hidden="true" />
                          <span>{route.departureTimes.length} مواعيد</span>
                        </span>
                        <Bdi mono ltr className="font-bold text-[#1653A8] tabular-nums">
                          {formatEgpCurrency(route.seatPrice)}
                        </Bdi>
                      </div>
                    </motion.article>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </main>
    </div>
  );
}

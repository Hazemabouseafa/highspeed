'use client';

import {
  formatCairoDateTime,
  TripKind,
} from '@smart-fleet/shared';
import { Bell, Calendar, History, LogOut, ShieldCheck, Truck, User } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  EmptyState,
  ErrorState,
  FreshnessBadge,
  SkeletonBlock,
  StatusBadge,
} from '@/components/primitives';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import {
  DRIVER_STATUS_META,
  fetchDriverAssignedVehicle,
  fetchDriverProfile,
  isAbortError,
  listDriverTripHistory,
  listMyNotifications,
  markAllMyNotificationsRead,
  markMyNotificationRead,
  resolveDriverErrorMessage,
  VEHICLE_STATUS_META,
  type DriverDto,
  type DriverSelfVehicleDto,
  type DriverTripDto,
  type NotificationDto,
} from '@/lib/driver-api';
import {
  applyRealtimeFreshnessToVehicle,
  applyRealtimePositionToVehicle,
} from '@/lib/realtime-client';
import { DriverShellBoundary, useDriverPortal } from './DriverShell';

type ProfileTab = 'ALL' | 'PROFILE' | 'HISTORY' | 'NOTIFICATIONS';

function DriverProfileContent() {
  const router = useRouter();
  const { logout } = useAuth();
  const {
    setUnreadNotificationsCount,
    registerKnownNotificationIds,
    subscribeRealtime,
    reportDriverApiError,
    accountSuspendedMessage,
  } = useDriverPortal();

  const [activeTab, setActiveTab] = useState<ProfileTab>('ALL');
  const [profile, setProfile] = useState<DriverDto | null>(null);
  const [vehicleData, setVehicleData] = useState<DriverSelfVehicleDto | null>(null);
  const [tripHistory, setTripHistory] = useState<DriverTripDto[]>([]);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tripsFailed, setTripsFailed] = useState(false);
  const [notificationsFailed, setNotificationsFailed] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const hasSyncedNotificationsRef = useRef(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadProfileWorkspace() {
      setLoading(true);
      setError(null);
      setTripsFailed(false);
      setNotificationsFailed(false);
      hasSyncedNotificationsRef.current = false;

      const [profileRes, vehicleRes, tripsRes, notifsRes] = await Promise.allSettled([
        fetchDriverProfile(controller.signal),
        fetchDriverAssignedVehicle(controller.signal),
        listDriverTripHistory(controller.signal),
        listMyNotifications({ limit: 50 }, controller.signal),
      ]);

      if (!active) return;

      let firstError: string | null = null;

      if (profileRes.status === 'fulfilled') {
        setProfile(profileRes.value);
      } else if (!isAbortError(profileRes.reason)) {
        if (!reportDriverApiError(profileRes.reason)) {
          firstError ??= resolveDriverErrorMessage(profileRes.reason, 'تعذر تحميل ملف السائق');
        }
      }

      if (vehicleRes.status === 'fulfilled') {
        setVehicleData(vehicleRes.value);
      } else if (!isAbortError(vehicleRes.reason)) {
        if (!reportDriverApiError(vehicleRes.reason)) {
          firstError ??= resolveDriverErrorMessage(vehicleRes.reason, 'تعذر تحميل بيانات المركبة');
        }
      }

      if (tripsRes.status === 'fulfilled') {
        setTripHistory(tripsRes.value);
      } else if (!isAbortError(tripsRes.reason)) {
        setTripsFailed(true);
        if (!reportDriverApiError(tripsRes.reason)) {
          firstError ??= resolveDriverErrorMessage(tripsRes.reason, 'تعذر تحميل سجل الرحلات');
        }
      }

      if (notifsRes.status === 'fulfilled') {
        const ids = notifsRes.value.items.map((item) => item.id);
        seenNotificationIdsRef.current = new Set(ids);
        registerKnownNotificationIds(ids);
        hasSyncedNotificationsRef.current = true;
        setNotifications(notifsRes.value.items);
        setUnreadCount(notifsRes.value.unreadCount);
        setUnreadNotificationsCount(notifsRes.value.unreadCount);
      } else if (!isAbortError(notifsRes.reason)) {
        setNotificationsFailed(true);
        if (!reportDriverApiError(notifsRes.reason)) {
          firstError ??= resolveDriverErrorMessage(notifsRes.reason, 'تعذر تحميل الإشعارات');
        }
      }

      if (firstError) {
        setError(firstError);
      }

      setLoading(false);
    }

    void loadProfileWorkspace();
    return () => {
      active = false;
      controller.abort();
    };
  }, [registerKnownNotificationIds, reloadNonce, reportDriverApiError, setUnreadNotificationsCount]);

  useEffect(() => {
    if (hasSyncedNotificationsRef.current) {
      setUnreadNotificationsCount(unreadCount);
    }
  }, [setUnreadNotificationsCount, unreadCount]);

  useEffect(() => {
    return subscribeRealtime({
      onNotificationCreated: (payload) => {
        if (!payload.notificationId || seenNotificationIdsRef.current.has(payload.notificationId)) {
          return;
        }
        seenNotificationIdsRef.current.add(payload.notificationId);
        setNotifications((prev) => {
          if (prev.some((n) => n.id === payload.notificationId)) {
            return prev;
          }
          const created: NotificationDto = {
            id: payload.notificationId,
            userId: payload.userId,
            type: payload.type as NotificationDto['type'],
            channel: 'IN_APP',
            deliveryStatus: 'SENT',
            titleAr: payload.titleAr,
            bodyAr: payload.bodyAr,
            entityType: payload.entityType ?? null,
            entityId: payload.entityId ?? null,
            payload: payload.payload ?? null,
            readAt: null,
            sentAt: payload.createdAt,
            failureReason: null,
            retryCount: 0,
            createdAt: payload.createdAt,
            updatedAt: payload.createdAt,
          };
          return [created, ...prev];
        });
        setUnreadCount((c) => c + 1);
      },
      onGpsPositionUpdated: (payload) => {
        setVehicleData((prev) =>
          prev?.vehicle && prev.vehicle.id === payload.vehicleId
            ? { ...prev, vehicle: applyRealtimePositionToVehicle(prev.vehicle, payload) }
            : prev,
        );
        setProfile((prev) =>
          prev?.currentAssignment?.vehicle && prev.currentAssignment.vehicle.id === payload.vehicleId
            ? {
                ...prev,
                currentAssignment: {
                  ...prev.currentAssignment,
                  vehicle: applyRealtimePositionToVehicle(prev.currentAssignment.vehicle, payload),
                },
              }
            : prev,
        );
      },
      onGpsFreshnessChanged: (payload) => {
        setVehicleData((prev) =>
          prev?.vehicle && prev.vehicle.id === payload.vehicleId
            ? { ...prev, vehicle: applyRealtimeFreshnessToVehicle(prev.vehicle, payload) }
            : prev,
        );
        setProfile((prev) =>
          prev?.currentAssignment?.vehicle && prev.currentAssignment.vehicle.id === payload.vehicleId
            ? {
                ...prev,
                currentAssignment: {
                  ...prev.currentAssignment,
                  vehicle: applyRealtimeFreshnessToVehicle(prev.currentAssignment.vehicle, payload),
                },
              }
            : prev,
        );
      },
    });
  }, [subscribeRealtime]);

  const handleMarkOneRead = useCallback(
    async (notificationId: string) => {
      setActionBusy(true);
      try {
        const updated = await markMyNotificationRead(notificationId);
        setNotifications((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        setUnreadCount((prev) => Math.max(0, prev - 1));
      } catch (err) {
        if (!reportDriverApiError(err)) {
          setError(resolveDriverErrorMessage(err, 'تعذر تحديث حالة الإشعار'));
        }
      } finally {
        setActionBusy(false);
      }
    },
    [reportDriverApiError],
  );

  const handleMarkAllRead = useCallback(async () => {
    setActionBusy(true);
    try {
      const res = await markAllMyNotificationsRead();
      const nowIso = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((n) => (n.readAt ? n : { ...n, readAt: nowIso })),
      );
      setUnreadCount(res.unreadCount);
      setUnreadNotificationsCount(res.unreadCount);
    } catch (err) {
      if (!reportDriverApiError(err)) {
        setError(resolveDriverErrorMessage(err, 'تعذر تحديد جميع الإشعارات كمقروءة'));
      }
    } finally {
      setActionBusy(false);
    }
  }, [reportDriverApiError, setUnreadNotificationsCount]);

  const handleLogout = useCallback(async () => {
    await logout();
    router.replace('/login');
  }, [logout, router]);

  const assignedVehicle = vehicleData?.vehicle ?? profile?.currentAssignment?.vehicle ?? null;
  const driverStatusMeta = profile ? DRIVER_STATUS_META[profile.status] : null;
  const vehicleStatusMeta = assignedVehicle
    ? VEHICLE_STATUS_META[assignedVehicle.status]
    : null;

  const tabs: ReadonlyArray<{ id: ProfileTab; label: string }> = useMemo(
    () => [
      { id: 'ALL', label: 'الكل' },
      { id: 'PROFILE', label: 'الملف والمركبة' },
      { id: 'NOTIFICATIONS', label: `الإشعارات (${unreadCount})` },
      { id: 'HISTORY', label: `سجل الرحلات (${tripHistory.length})` },
    ],
    [tripHistory.length, unreadCount],
  );

  return (
    <>
      <h1 className="text-xl font-semibold leading-[1.3] text-primary">حسابي والمركبة</h1>

      <div role="tablist" aria-label="أقسام ملف السائق" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'inline-flex min-h-[44px] items-center rounded-control border px-3.5 text-sm font-medium transition-colors duration-fast ease-standard',
              activeTab === tab.id
                ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                : 'border-hairline bg-card text-secondary hover:bg-raised hover:text-primary',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && !accountSuspendedMessage ? (
        <ErrorState
          title="تعذر تحميل بعض البيانات"
          description={error}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-3">
          <SkeletonBlock variant="card" label="جارٍ تحميل ملف السائق" />
          <SkeletonBlock variant="card" label="جارٍ تحميل المركبة" />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {activeTab === 'ALL' || activeTab === 'PROFILE' ? (
            <>
              {/* Driver Self Profile Card */}
              {profile ? (
                <section
                  aria-labelledby="driver-info-heading"
                  className="flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-raised text-accent-primary">
                        <DirectionalIcon icon={User} size={20} />
                      </span>
                      <div>
                        <h2 id="driver-info-heading" className="text-lg font-semibold text-primary">
                          <Bdi>{profile.user.fullName}</Bdi>
                        </h2>
                        <div className="flex flex-wrap items-center gap-2 text-sm text-secondary">
                          <Bdi ltr mono>
                            {profile.user.phone}
                          </Bdi>
                          {profile.user.email ? (
                            <>
                              <span aria-hidden="true">•</span>
                              <Bdi ltr>{profile.user.email}</Bdi>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {driverStatusMeta ? (
                      <span
                        className="inline-flex items-center rounded-tag px-2.5 py-1 text-[13px] font-medium"
                        style={{
                          backgroundColor: `var(${driverStatusMeta.bgToken})`,
                          color: `var(${driverStatusMeta.fgToken})`,
                        }}
                      >
                        {driverStatusMeta.labelAr}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-3 border-t border-hairline pt-3 text-sm sm:grid-cols-2">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[13px] text-muted">رقم رخصة القيادة</span>
                      <Bdi ltr mono className="font-semibold text-primary">
                        {profile.licenseNumber}
                      </Bdi>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[13px] text-muted">انتهاء الرخصة</span>
                      <Bdi ltr mono className="font-medium text-primary">
                        {formatCairoDateTime(profile.licenseExpiryAt, 'ar-EG', {
                          hour: undefined,
                          minute: undefined,
                        })}
                      </Bdi>
                    </div>
                    <div className="flex items-center gap-2 sm:col-span-2">
                      <DirectionalIcon icon={ShieldCheck} size={16} className="text-accent-primary" />
                      <span className="text-secondary">
                        الرحلات المرنة:{' '}
                        <strong className="text-primary">
                          {profile.isAvailableForFlexible ? 'مفعّلة' : 'متوقفة'}
                        </strong>
                      </span>
                    </div>
                  </div>
                </section>
              ) : null}

              {/* Assigned Vehicle Card */}
              <section
                aria-labelledby="assigned-vehicle-heading"
                className="flex flex-col gap-3 rounded-card-lg border border-hairline bg-card p-5 shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <DirectionalIcon icon={Truck} size={20} className="text-accent-primary" />
                    <h2 id="assigned-vehicle-heading" className="text-lg font-semibold text-primary">
                      المركبة المعينة
                    </h2>
                  </div>

                  {assignedVehicle && vehicleStatusMeta ? (
                    <span
                      className="inline-flex items-center rounded-tag px-2.5 py-1 text-[13px] font-medium"
                      style={{
                        backgroundColor: `var(${vehicleStatusMeta.bgToken})`,
                        color: `var(${vehicleStatusMeta.fgToken})`,
                      }}
                    >
                      {vehicleStatusMeta.labelAr}
                    </span>
                  ) : null}
                </div>

                {assignedVehicle ? (
                  <>
                    <div className="grid gap-3 text-sm sm:grid-cols-2">
                      <div>
                        <span className="text-[13px] text-muted">الطراز</span>
                        <div className="font-semibold text-primary">
                          <Bdi>
                            {assignedVehicle.make} {assignedVehicle.model}
                            {assignedVehicle.modelYear ? ` (${assignedVehicle.modelYear})` : ''}
                          </Bdi>
                        </div>
                      </div>
                      <div>
                        <span className="text-[13px] text-muted">رقم اللوحة</span>
                        <div>
                          <Bdi ltr mono className="text-base font-semibold text-primary">
                            {assignedVehicle.plateNumber}
                          </Bdi>
                        </div>
                      </div>
                      <div>
                        <span className="text-[13px] text-muted">كود الأسطول</span>
                        <div>
                          <Bdi ltr mono className="font-medium text-primary">
                            {assignedVehicle.fleetCode}
                          </Bdi>
                        </div>
                      </div>
                      <div>
                        <span className="text-[13px] text-muted">سعة المقاعد</span>
                        <div className="font-medium text-primary tabular-nums">
                          <Bdi mono>{assignedVehicle.seatCapacity}</Bdi> مقعداً
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-hairline pt-3">
                      <FreshnessBadge
                        freshness={assignedVehicle.locationFreshness}
                        recordedAt={assignedVehicle.lastGpsRecordedAt}
                        positionSource={assignedVehicle.positionSource}
                        manualZoneNameAr={assignedVehicle.manualZoneNameAr}
                        telemetryMode={assignedVehicle.telemetryMode}
                      />
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-secondary">
                    لا توجد مركبة معينة لك حالياً — تواصل مع إدارة التشغيل لتعيين مركبة.
                  </p>
                )}
              </section>
            </>
          ) : null}

          {/* Driver Notifications */}
          {activeTab === 'ALL' || activeTab === 'NOTIFICATIONS' ? (
            <section aria-labelledby="driver-notifications-heading" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <DirectionalIcon icon={Bell} size={18} className="text-accent-primary" />
                  <h2
                    id="driver-notifications-heading"
                    className="text-lg font-semibold text-primary"
                  >
                    الإشعارات ({unreadCount} غير مقروءة)
                  </h2>
                </div>

                {unreadCount > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={actionBusy}
                    onClick={() => {
                      void handleMarkAllRead();
                    }}
                  >
                    تحديد الكل كمقروء
                  </Button>
                ) : null}
              </div>

              {notifications.length === 0 ? (
                notificationsFailed || accountSuspendedMessage ? null : (
                  <EmptyState
                    title="لا توجد إشعارات حالياً"
                    description="ستظهر هنا تنبيهات إسناد الرحلات وطلبات الركاب الجديدة."
                  />
                )
              ) : (
                <div className="flex flex-col gap-2.5">
                  {notifications.map((notif) => {
                    const isUnread = notif.readAt === null;
                    return (
                      <article
                        key={notif.id}
                        className={cn(
                          'flex flex-col gap-2 rounded-card border p-4 shadow-control',
                          isUnread
                            ? 'border-accent-primary bg-card'
                            : 'border-hairline bg-card/90',
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-primary">
                            {isUnread ? (
                              <span
                                aria-label="غير مقروء"
                                className="me-2 inline-block h-2 w-2 rounded-full bg-accent-signal"
                              />
                            ) : null}
                            {notif.titleAr}
                          </h3>
                          <Bdi mono ltr className="text-[12px] text-muted">
                            {formatCairoDateTime(notif.createdAt, 'ar-EG')}
                          </Bdi>
                        </div>

                        <p className="text-sm text-secondary">{notif.bodyAr}</p>

                        {isUnread ? (
                          <div className="flex justify-end pt-1">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={actionBusy}
                              onClick={() => {
                                void handleMarkOneRead(notif.id);
                              }}
                            >
                              تحديد كمقروء
                            </Button>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : null}

          {/* Completed / Cancelled Trip History */}
          {activeTab === 'ALL' || activeTab === 'HISTORY' ? (
            <section aria-labelledby="driver-history-heading" className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <DirectionalIcon icon={History} size={18} className="text-accent-primary" />
                <h2 id="driver-history-heading" className="text-lg font-semibold text-primary">
                  سجل الرحلات المكتملة والملغاة
                </h2>
              </div>

              {tripHistory.length === 0 ? (
                tripsFailed || accountSuspendedMessage ? null : (
                  <EmptyState
                    title="لا توجد رحلات مكتملة أو ملغاة بعد"
                    description="بمجرد إتمام أول رحلة لك سيظهر سجلها هنا للمراجعة."
                  />
                )
              ) : (
                <div className="flex flex-col gap-2.5">
                  {tripHistory.map((trip) => (
                    <article
                      key={trip.id}
                      className="flex flex-col gap-2 rounded-card border border-hairline bg-card p-4 shadow-control"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge domain="trip" status={trip.status} />
                            <span className="rounded-tag bg-raised px-2 py-0.5 text-[13px] text-secondary">
                              {trip.tripKind === TripKind.FIXED_ROUTE ? 'خط ثابت' : 'رحلة مرنة'}
                            </span>
                          </div>
                          <h3 className="mt-1.5 text-base font-semibold text-primary">
                            <Bdi>{trip.originNameAr}</Bdi> ← <Bdi>{trip.destinationNameAr}</Bdi>
                          </h3>
                        </div>

                        <div className="text-end text-[13px] text-secondary">
                          <div className="inline-flex items-center gap-1">
                            <DirectionalIcon icon={Calendar} size={14} />
                            <Bdi mono ltr>
                              {formatCairoDateTime(trip.scheduledDepartureAt, 'ar-EG')}
                            </Bdi>
                          </div>
                          <div className="mt-0.5 tabular-nums">
                            المقاعد:{' '}
                            <Bdi mono ltr>
                              {trip.bookedSeatsCount} / {trip.totalSeatCapacity}
                            </Bdi>
                          </div>
                        </div>
                      </div>

                      {trip.cancellationReason ? (
                        <p className="rounded-control bg-raised px-3 py-1.5 text-[13px] text-secondary">
                          سبب الإلغاء: <Bdi>{trip.cancellationReason}</Bdi>
                        </p>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          <div className="border-t border-hairline pt-4">
            <Button
              variant="danger"
              size="lg"
              fullWidth
              onClick={() => {
                void handleLogout();
              }}
            >
              <DirectionalIcon icon={LogOut} directional size={18} />
              <span>تسجيل الخروج</span>
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

export function DriverProfileClient() {
  return (
    <DriverShellBoundary>
      <DriverProfileContent />
    </DriverShellBoundary>
  );
}

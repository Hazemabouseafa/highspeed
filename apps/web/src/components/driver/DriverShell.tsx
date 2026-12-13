'use client';

import { UserRole } from '@smart-fleet/shared';
import { Bell, ShieldAlert } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Bdi,
  Button,
  ConnectionBanner,
  DirectionalIcon,
  DriverBottomNav,
  SkeletonBlock,
} from '@/components/primitives';
import { BrandMark } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';
import type {
  BookingUpdatedRealtimePayload,
  TripRequestUpdatedRealtimePayload,
  TripStatusUpdatedRealtimePayload,
} from '@/lib/customer-api';
import {
  isAbortError,
  isDriverAccountNotActiveError,
  listDriverOpenTripRequests,
  listMyNotifications,
  type DriverGpsFreshnessPayload,
  type DriverGpsPositionPayload,
  type DriverRealtimeSnapshotDto,
  type NotificationCreatedRealtimePayload,
} from '@/lib/driver-api';
import { useRealtimeConnection, type UseRealtimeConnectionResult } from '@/lib/realtime-client';

export interface DriverRealtimeListeners {
  onSnapshot?: (snapshot: DriverRealtimeSnapshotDto) => void;
  onGpsPositionUpdated?: (payload: DriverGpsPositionPayload) => void;
  onGpsFreshnessChanged?: (payload: DriverGpsFreshnessPayload) => void;
  onTripStatusUpdated?: (payload: TripStatusUpdatedRealtimePayload) => void;
  onTripRequestUpdated?: (payload: TripRequestUpdatedRealtimePayload) => void;
  onBookingUpdated?: (payload: BookingUpdatedRealtimePayload) => void;
  onNotificationCreated?: (payload: NotificationCreatedRealtimePayload) => void;
}

export interface DriverPortalContextValue {
  openRequestsCount: number;
  setOpenRequestsCount: (count: number) => void;
  unreadNotificationsCount: number;
  setUnreadNotificationsCount: (count: number) => void;
  registerKnownNotificationIds: (ids: readonly string[]) => void;
  refreshOpenRequestsCount: () => Promise<void>;
  setTrackedTripIds: (tripIds: readonly string[]) => void;
  accountSuspendedMessage: string | null;
  reportDriverApiError: (err: unknown) => boolean;
  realtime: UseRealtimeConnectionResult;
  subscribeRealtime: (listener: DriverRealtimeListeners) => () => void;
}

const DriverPortalContext = createContext<DriverPortalContextValue | null>(null);

export function useDriverPortal(): DriverPortalContextValue {
  const ctx = useContext(DriverPortalContext);
  if (!ctx) {
    throw new Error('useDriverPortal must be used inside DriverShell');
  }
  return ctx;
}

function resolveRoleFallbackLabel(role: UserRole): string {
  switch (role) {
    case UserRole.ADMIN:
      return 'العودة للوحة الإدارة';
    case UserRole.CUSTOMER:
    default:
      return 'العودة لبوابة العميل';
  }
}

/**
 * Shared mobile-first Driver cabin shell enforcing:
 * - `[data-surface="driver"]` high-contrast daylight wrapper
 * - Strict `DRIVER` role gate (login redirect or crisp Arabic access-denied view)
 * - Persistent `ConnectionBanner` & 4-tab `DriverBottomNav` with live `requestsCount`
 */
export function DriverShell({ children }: Readonly<{ children: ReactNode }>) {
  const pathname = usePathname() || '/driver';
  const router = useRouter();
  const {
    user,
    accessToken,
    branding,
    isAuthenticated,
    isLoading: authLoading,
    isDriver,
    logout,
    getDefaultRedirectPath,
  } = useAuth();

  const [openRequestsCount, setOpenRequestsCount] = useState(0);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [trackedTripIds, setTrackedTripIdsState] = useState<string[]>([]);
  const [accountSuspendedMessage, setAccountSuspendedMessage] = useState<string | null>(null);
  const listenersRef = useRef<Set<DriverRealtimeListeners>>(new Set());
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());

  const registerKnownNotificationIds = useCallback((ids: readonly string[]) => {
    for (const id of ids) {
      if (id) {
        seenNotificationIdsRef.current.add(id);
      }
    }
  }, []);

  const setTrackedTripIds = useCallback((tripIds: readonly string[]) => {
    const unique = Array.from(new Set(tripIds.filter(Boolean)));
    setTrackedTripIdsState((prev) => {
      if (prev.length === unique.length && prev.every((id, idx) => id === unique[idx])) {
        return prev;
      }
      return unique;
    });
  }, []);

  const subscribeRealtime = useCallback((listener: DriverRealtimeListeners) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const reportDriverApiError = useCallback((err: unknown): boolean => {
    if (isDriverAccountNotActiveError(err)) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'حساب السائق موقوف أو مؤرشف ولا يمكنه تنفيذ العمليات';
      setAccountSuspendedMessage(msg);
      return true;
    }
    return false;
  }, []);

  const refreshOpenRequestsCount = useCallback(async () => {
    if (!isAuthenticated || !isDriver) return;
    try {
      const res = await listDriverOpenTripRequests({ page: 1, limit: 1 });
      setOpenRequestsCount(res.eligible ? res.total : 0);
    } catch (err) {
      reportDriverApiError(err);
    }
  }, [isAuthenticated, isDriver, reportDriverApiError]);

  // Redirect unauthenticated users to login cleanly
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      const target = `/login?redirect=${encodeURIComponent(pathname)}`;
      router.replace(target);
    }
  }, [authLoading, isAuthenticated, pathname, router]);

  // Load initial badge counts ONLY when verified DRIVER
  useEffect(() => {
    if (authLoading || !isAuthenticated || !isDriver) {
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function hydrateShellBadges() {
      const [requestsOutcome, notificationsOutcome] = await Promise.allSettled([
        listDriverOpenTripRequests({ page: 1, limit: 1 }, controller.signal),
        listMyNotifications({ page: 1, limit: 1 }, controller.signal),
      ]);

      if (!active) return;

      if (requestsOutcome.status === 'fulfilled') {
        setOpenRequestsCount(
          requestsOutcome.value.eligible ? requestsOutcome.value.total : 0,
        );
      } else if (!isAbortError(requestsOutcome.reason)) {
        reportDriverApiError(requestsOutcome.reason);
      }

      if (notificationsOutcome.status === 'fulfilled') {
        for (const notif of notificationsOutcome.value.items) {
          if (notif.id) {
            seenNotificationIdsRef.current.add(notif.id);
          }
        }
        setUnreadNotificationsCount(notificationsOutcome.value.unreadCount);
      } else if (!isAbortError(notificationsOutcome.reason)) {
        reportDriverApiError(notificationsOutcome.reason);
      }
    }

    void hydrateShellBadges();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authLoading, isAuthenticated, isDriver, reportDriverApiError]);

  const realtime = useRealtimeConnection({
    enabled: Boolean(!authLoading && isAuthenticated && isDriver && accessToken),
    token: accessToken,
    tripIds: trackedTripIds,
    handlers: {
      onSnapshot: (raw) => {
        const snapshot = raw as DriverRealtimeSnapshotDto | null;
        if (!snapshot || snapshot.role !== UserRole.DRIVER) return;
        for (const listener of listenersRef.current) {
          listener.onSnapshot?.(snapshot);
        }
      },
      onGpsPositionUpdated: (raw) => {
        const payload = raw as DriverGpsPositionPayload | null;
        if (!payload) return;
        for (const listener of listenersRef.current) {
          listener.onGpsPositionUpdated?.(payload);
        }
      },
      onGpsFreshnessChanged: (raw) => {
        const payload = raw as DriverGpsFreshnessPayload | null;
        if (!payload) return;
        for (const listener of listenersRef.current) {
          listener.onGpsFreshnessChanged?.(payload);
        }
      },
      onTripStatusUpdated: (raw) => {
        const payload = raw as TripStatusUpdatedRealtimePayload | null;
        if (!payload) return;
        for (const listener of listenersRef.current) {
          listener.onTripStatusUpdated?.(payload);
        }
      },
      onTripRequestUpdated: (raw) => {
        const payload = raw as TripRequestUpdatedRealtimePayload | null;
        if (!payload) return;
        if (payload.status === 'OPEN') {
          setOpenRequestsCount((c) => c + 1);
        } else {
          void refreshOpenRequestsCount();
        }
        for (const listener of listenersRef.current) {
          listener.onTripRequestUpdated?.(payload);
        }
      },
      onBookingUpdated: (raw) => {
        const payload = raw as BookingUpdatedRealtimePayload | null;
        if (!payload) return;
        for (const listener of listenersRef.current) {
          listener.onBookingUpdated?.(payload);
        }
      },
      onNotificationCreated: (raw) => {
        const payload = raw as NotificationCreatedRealtimePayload | null;
        if (!payload?.notificationId) return;
        if (seenNotificationIdsRef.current.has(payload.notificationId)) {
          return;
        }
        seenNotificationIdsRef.current.add(payload.notificationId);
        setUnreadNotificationsCount((c) => c + 1);
        for (const listener of listenersRef.current) {
          listener.onNotificationCreated?.(payload);
        }
      },
    },
  });

  const contextValue = useMemo<DriverPortalContextValue>(
    () => ({
      openRequestsCount,
      setOpenRequestsCount,
      unreadNotificationsCount,
      setUnreadNotificationsCount,
      registerKnownNotificationIds,
      refreshOpenRequestsCount,
      setTrackedTripIds,
      accountSuspendedMessage,
      reportDriverApiError,
      realtime,
      subscribeRealtime,
    }),
    [
      accountSuspendedMessage,
      openRequestsCount,
      realtime,
      refreshOpenRequestsCount,
      registerKnownNotificationIds,
      reportDriverApiError,
      setTrackedTripIds,
      subscribeRealtime,
      unreadNotificationsCount,
    ],
  );

  // Loading auth state
  if (authLoading) {
    return (
      <div data-surface="driver" className="min-h-screen bg-canvas text-primary">
        <header className="border-b border-white/10 bg-[#0B1F3A] text-white">
          <div className="mx-auto flex min-h-[56px] max-w-3xl items-center justify-between px-4 sm:px-6">
            <span className="inline-flex items-center gap-2 font-display text-base font-extrabold text-white">
              <BrandMark size="sm" surface="graphite" />
              <span>{branding.companyName}</span>
            </span>
            <span className="rounded-tag border border-white/15 bg-white/10 px-2.5 py-1 text-[13px] font-semibold text-[#38BDF8]">
              بوابة السائق
            </span>
          </div>
        </header>
        <main id="main-content" className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6 sm:px-6">
          <SkeletonBlock variant="card" label="جارٍ التحقق من الجلسة" />
          <SkeletonBlock variant="card" label="جارٍ تحميل لوحة السائق" />
        </main>
      </div>
    );
  }

  // Unauthenticated redirect view (renders zero driver routes/forms)
  if (!isAuthenticated || !user) {
    const loginHref = `/login?redirect=${encodeURIComponent(pathname)}`;
    return (
      <div data-surface="driver" className="min-h-screen bg-canvas text-primary">
        <header className="border-b border-white/10 bg-[#0B1F3A] text-white">
          <div className="mx-auto flex min-h-[56px] max-w-3xl items-center justify-between px-4 sm:px-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 font-display text-base font-extrabold text-white"
            >
              <BrandMark size="sm" surface="graphite" />
              <span>{branding.companyName}</span>
            </Link>
            <span className="rounded-tag border border-white/15 bg-white/10 px-2.5 py-1 text-[13px] font-semibold text-[#38BDF8]">
              بوابة السائق
            </span>
          </div>
        </header>
        <main id="main-content" className="mx-auto max-w-lg px-4 py-10 sm:px-6">
          <section className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-6 shadow-card">
            <h1 className="text-xl font-semibold text-primary">تسجيل الدخول لبوابة السائق</h1>
            <p className="text-sm leading-[1.65] text-secondary">
              يلزم تسجيل الدخول بحساب سائق معتمد لعرض الرحلة الحالية، استقبال الطلبات المرنة،
              وتسجيل التحصيل النقدي.
            </p>
            <Link
              href={loginHref}
              className="inline-flex min-h-[48px] items-center justify-center rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
            >
              تسجيل الدخول
            </Link>
          </section>
        </main>
      </div>
    );
  }

  // Non-DRIVER role gate (crisp Arabic access-denied screen without mounting admin/customer forms)
  if (!isDriver) {
    const safeRoleHref = getDefaultRedirectPath(user.primaryRole);
    return (
      <div data-surface="driver" className="min-h-screen bg-canvas text-primary">
        <header className="border-b border-white/10 bg-[#0B1F3A] text-white">
          <div className="mx-auto flex min-h-[56px] max-w-3xl items-center justify-between px-4 sm:px-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 font-display text-base font-extrabold text-white"
            >
              <BrandMark size="sm" surface="graphite" />
              <span>{branding.companyName}</span>
            </Link>
            <span className="rounded-tag border border-white/15 bg-white/10 px-2.5 py-1 text-[13px] font-semibold text-[#38BDF8]">
              بوابة السائق
            </span>
          </div>
        </header>
        <main id="main-content" className="mx-auto max-w-lg px-4 py-10 sm:px-6">
          <section
            role="alert"
            className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-6 shadow-card"
          >
            <div
              className="inline-flex h-11 w-11 items-center justify-center rounded-control"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger)',
              }}
            >
              <DirectionalIcon icon={ShieldAlert} size={22} />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-primary">
                غير مصرح بالوصول إلى بوابة السائق
              </h1>
              <p className="mt-1.5 text-sm leading-[1.65] text-secondary">
                هذا القسم مخصص لحسابات السائقين المعتمدين فقط. حسابك الحالي مسجل بصلاحية مختلفة.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href={safeRoleHref}
                className="inline-flex min-h-[48px] items-center justify-center rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
              >
                {resolveRoleFallbackLabel(user.primaryRole)}
              </Link>
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  void logout().then(() => {
                    router.replace('/login');
                  });
                }}
              >
                تسجيل الخروج
              </Button>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <DriverPortalContext.Provider value={contextValue}>
      <div data-surface="driver" className="min-h-screen bg-canvas text-primary">
        <header className="sticky top-0 z-20 border-b border-white/10 bg-[#0B1F3A] text-white shadow-control">
          <div className="mx-auto flex min-h-[60px] max-w-3xl items-center justify-between gap-3 px-4 py-1.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              {branding.logoUrl ? (
                <Image
                  src={branding.logoUrl}
                  alt={branding.companyName}
                  width={36}
                  height={36}
                  className="h-9 w-9 shrink-0 rounded-full border border-white/20 bg-white p-0.5 object-contain"
                />
              ) : (
                <BrandMark size="sm" surface="graphite" />
              )}
              <div className="min-w-0">
                <div className="truncate font-display text-sm font-extrabold text-white">
                  {branding.companyName}
                </div>
                <div className="truncate text-[13px] font-medium text-[#38BDF8]">
                  مقصورة السائق — <Bdi>{user.fullName}</Bdi>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Link
                href="/driver/profile"
                aria-label={
                  unreadNotificationsCount > 0
                    ? `الإشعارات (${unreadNotificationsCount} غير مقروءة)`
                    : 'الإشعارات والملف الشخصي'
                }
                className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control border border-white/20 bg-white/10 px-2.5 text-white hover:bg-white/20"
              >
                <DirectionalIcon icon={Bell} size={18} />
                {unreadNotificationsCount > 0 ? (
                  <span className="ms-1.5 inline-flex min-w-[20px] items-center justify-center rounded-tag bg-[#EA580C] px-1.5 py-0.5 text-[12px] font-bold leading-none text-white">
                    <Bdi mono>{unreadNotificationsCount}</Bdi>
                  </span>
                ) : null}
              </Link>
            </div>
          </div>
        </header>

        {realtime.connectionState !== 'online' ? (
          <div className="mx-auto max-w-3xl px-4 pt-3 sm:px-6">
            <ConnectionBanner state={realtime.connectionState} onRetry={realtime.reconnect} />
          </div>
        ) : null}

        <main
          id="main-content"
          className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-28 pt-4 sm:px-6"
        >
          {accountSuspendedMessage ? (
            <div
              role="alert"
              className="rounded-card border border-hairline px-4 py-3 text-sm font-medium"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger)',
              }}
            >
              {accountSuspendedMessage}
            </div>
          ) : null}

          {children}
        </main>

        <DriverBottomNav activeHref={pathname} requestsCount={openRequestsCount} />
      </div>
    </DriverPortalContext.Provider>
  );
}

/**
 * Ensures pages work both inside Next.js `app/driver/layout.tsx` (single persistent shell)
 * and when rendered directly in isolation inside unit tests.
 */
export function DriverShellBoundary({ children }: Readonly<{ children: ReactNode }>) {
  const existing = useContext(DriverPortalContext);
  if (existing) {
    return <>{children}</>;
  }
  return <DriverShell>{children}</DriverShell>;
}

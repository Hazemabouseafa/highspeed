'use client';

import { TripRequestStatus, UserRole } from '@smart-fleet/shared';
import { Compass, LogOut, Moon, Radio, ShieldAlert, Sun } from 'lucide-react';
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
  ADMIN_NAV_GROUPS,
  AdminDrawerShell,
  Bdi,
  Button,
  ConnectionBanner,
  DirectionalIcon,
  SkeletonBlock,
} from '@/components/primitives';
import { BrandMark } from '@/components/ui';
import {
  getAdminGpsHealth,
  isAdminAbortError,
  listAdminTripRequests,
  type AdminGpsFreshnessPayload,
  type AdminGpsHealthResponse,
  type AdminGpsPositionPayload,
  type AdminRealtimeSnapshotDto,
  type GpsOutageRealtimePayload,
} from '@/lib/admin-api';
import { useAuth } from '@/lib/auth-context';
import type {
  BookingUpdatedRealtimePayload,
  TripRequestUpdatedRealtimePayload,
  TripStatusUpdatedRealtimePayload,
} from '@/lib/customer-api';
import { useRealtimeConnection, type UseRealtimeConnectionResult } from '@/lib/realtime-client';

export interface AdminRealtimeListeners {
  onSnapshot?: (snapshot: AdminRealtimeSnapshotDto) => void;
  onGpsPositionUpdated?: (payload: AdminGpsPositionPayload) => void;
  onGpsFreshnessChanged?: (payload: AdminGpsFreshnessPayload) => void;
  onGpsOutageEvent?: (eventName: string, payload: GpsOutageRealtimePayload) => void;
  onTripStatusUpdated?: (payload: TripStatusUpdatedRealtimePayload) => void;
  onTripRequestUpdated?: (payload: TripRequestUpdatedRealtimePayload) => void;
  onBookingUpdated?: (payload: BookingUpdatedRealtimePayload) => void;
}

export interface AdminPortalContextValue {
  realtime: UseRealtimeConnectionResult;
  subscribeRealtime: (listener: AdminRealtimeListeners) => () => void;
  gpsHealth: AdminGpsHealthResponse | null;
  gpsHealthLoading: boolean;
  gpsHealthError: unknown;
  openRequestsCount: number | null;
  refreshShellPulse: () => Promise<AdminGpsHealthResponse | null>;
}

const AdminPortalContext = createContext<AdminPortalContextValue | null>(null);

export function useAdminPortal(): AdminPortalContextValue {
  const ctx = useContext(AdminPortalContext);
  if (!ctx) {
    throw new Error('useAdminPortal must be used inside AdminShell');
  }
  return ctx;
}

function resolveAdminPageTitle(pathname: string): string {
  const allItems = ADMIN_NAV_GROUPS.flatMap((group) => group.items);
  const exact = allItems.find((item) => item.href === pathname);
  if (exact) return exact.label;
  const matched = allItems.find(
    (item) => item.href !== '/admin' && pathname.startsWith(`${item.href}/`),
  );
  return matched?.label ?? 'لوحة العمليات الإدارية';
}

function resolveNonAdminFallbackLabel(role: UserRole): string {
  switch (role) {
    case UserRole.DRIVER:
      return 'العودة لبوابة السائق';
    case UserRole.CUSTOMER:
    default:
      return 'العودة لبوابة العميل';
  }
}

/**
 * Shared Admin operations shell enforcing:
 * - `[data-surface="admin"]` + `AdminDrawerShell` (all 19 routes)
 * - Strict `UserRole.ADMIN` gate (zero `/admin/*` API requests for unauthenticated, CUSTOMER, or DRIVER users)
 * - Authenticated Socket.IO `admin:fleet` live stream + `sync:snapshot` bridge
 */
export function AdminShell({ children }: Readonly<{ children: ReactNode }>) {
  const pathname = usePathname() || '/admin';
  const router = useRouter();
  const {
    user,
    accessToken,
    branding,
    isAuthenticated,
    isLoading: authLoading,
    isAdmin,
    logout,
    getDefaultRedirectPath,
  } = useAuth();

  const [darkMode, setDarkMode] = useState(false);
  const [gpsHealth, setGpsHealth] = useState<AdminGpsHealthResponse | null>(null);
  const [gpsHealthLoading, setGpsHealthLoading] = useState(true);
  const [gpsHealthError, setGpsHealthError] = useState<unknown>(null);
  const [openRequestsCount, setOpenRequestsCount] = useState<number | null>(null);
  const listenersRef = useRef<Set<AdminRealtimeListeners>>(new Set());

  const subscribeRealtime = useCallback((listener: AdminRealtimeListeners) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const queryShellPulseData = useCallback(
    async (signal?: AbortSignal) => {
      if (authLoading || !isAuthenticated || !isAdmin) {
        return null;
      }
      const [healthRes, reqRes] = await Promise.allSettled([
        getAdminGpsHealth(signal),
        listAdminTripRequests({ status: TripRequestStatus.OPEN, limit: 1 }, signal),
      ]);
      return { healthRes, reqRes };
    },
    [authLoading, isAdmin, isAuthenticated],
  );

  const fetchShellPulse = useCallback(
    async (signal?: AbortSignal): Promise<AdminGpsHealthResponse | null> => {
      const settled = await queryShellPulseData(signal);
      if (!settled || signal?.aborted) {
        return null;
      }

      let resolvedHealth: AdminGpsHealthResponse | null = null;
      if (settled.healthRes.status === 'fulfilled') {
        resolvedHealth = settled.healthRes.value;
        setGpsHealth(settled.healthRes.value);
        setGpsHealthError(null);
      } else if (!isAdminAbortError(settled.healthRes.reason)) {
        setGpsHealthError(settled.healthRes.reason);
      }

      if (settled.reqRes.status === 'fulfilled') {
        setOpenRequestsCount(settled.reqRes.value.total);
      }

      setGpsHealthLoading(false);
      return resolvedHealth;
    },
    [queryShellPulseData],
  );

  const refreshShellPulse = useCallback(() => {
    setGpsHealthLoading(true);
    setGpsHealthError(null);
    return fetchShellPulse();
  }, [fetchShellPulse]);

  useEffect(() => {
    if (authLoading || !isAuthenticated || !isAdmin) {
      return;
    }
    let active = true;
    const controller = new AbortController();

    async function initPulse() {
      const [healthRes, reqRes] = await Promise.allSettled([
        getAdminGpsHealth(controller.signal),
        listAdminTripRequests({ status: TripRequestStatus.OPEN, limit: 1 }, controller.signal),
      ]);
      if (!active || controller.signal.aborted) {
        return;
      }

      if (healthRes.status === 'fulfilled') {
        setGpsHealth(healthRes.value);
        setGpsHealthError(null);
      } else if (!isAdminAbortError(healthRes.reason)) {
        setGpsHealthError(healthRes.reason);
      }

      if (reqRes.status === 'fulfilled') {
        setOpenRequestsCount(reqRes.value.total);
      }

      setGpsHealthLoading(false);
    }

    void initPulse();
    return () => {
      active = false;
      controller.abort();
    };
  }, [authLoading, isAdmin, isAuthenticated]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.setAttribute('data-theme', 'dark');
    } else {
      root.removeAttribute('data-theme');
    }
    return () => {
      root.removeAttribute('data-theme');
    };
  }, [darkMode]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
    }
  }, [authLoading, isAuthenticated, pathname, router]);

  const realtime = useRealtimeConnection({
    enabled: Boolean(!authLoading && isAuthenticated && isAdmin && accessToken),
    token: accessToken,
    handlers: {
      onSnapshot: (raw) => {
        const snapshot = raw as AdminRealtimeSnapshotDto | null;
        if (!snapshot || snapshot.role !== UserRole.ADMIN) return;
        for (const listener of listenersRef.current) {
          listener.onSnapshot?.(snapshot);
        }
      },
      onGpsPositionUpdated: (raw) => {
        const payload = raw as AdminGpsPositionPayload | null;
        if (!payload) return;
        for (const listener of listenersRef.current) {
          listener.onGpsPositionUpdated?.(payload);
        }
      },
      onGpsFreshnessChanged: (raw) => {
        const payload = raw as AdminGpsFreshnessPayload | null;
        if (!payload) return;
        for (const listener of listenersRef.current) {
          listener.onGpsFreshnessChanged?.(payload);
        }
      },
      onGpsOutageEvent: (eventName, raw) => {
        const payload = raw as GpsOutageRealtimePayload | null;
        if (!payload) return;
        void fetchShellPulse();
        for (const listener of listenersRef.current) {
          listener.onGpsOutageEvent?.(eventName, payload);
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
        void listAdminTripRequests({ status: TripRequestStatus.OPEN, limit: 1 })
          .then((res) => setOpenRequestsCount(res.total))
          .catch(() => {});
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
    },
  });

  const contextValue = useMemo<AdminPortalContextValue>(
    () => ({
      realtime,
      subscribeRealtime,
      gpsHealth,
      gpsHealthLoading,
      gpsHealthError,
      openRequestsCount,
      refreshShellPulse,
    }),
    [
      gpsHealth,
      gpsHealthError,
      gpsHealthLoading,
      openRequestsCount,
      realtime,
      refreshShellPulse,
      subscribeRealtime,
    ],
  );

  if (authLoading) {
    return (
      <div data-surface="admin" className="min-h-screen bg-canvas text-primary">
        <header className="border-b border-white/10 bg-[#0B1F3A] text-white">
          <div className="mx-auto flex min-h-[60px] max-w-6xl items-center justify-between px-4 sm:px-6">
            <span className="inline-flex items-center gap-2 font-display text-base font-extrabold text-white">
              <BrandMark size="sm" surface="graphite" />
              <span>{branding.companyName}</span>
            </span>
            <span className="rounded-tag border border-white/15 bg-white/10 px-2.5 py-1 text-[13px] font-semibold text-[#38BDF8]">
              لوحة الإدارة
            </span>
          </div>
        </header>
        <main id="main-content" className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-8 sm:px-6">
          <SkeletonBlock variant="card" label="جارٍ التحقق من صلاحية الإدارة" />
          <SkeletonBlock variant="row" label="جارٍ تهيئة بيئة التشغيل" />
        </main>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    const loginHref = `/login?redirect=${encodeURIComponent(pathname)}`;
    return (
      <div data-surface="admin" className="min-h-screen bg-canvas text-primary">
        <header className="border-b border-white/10 bg-[#0B1F3A] text-white">
          <div className="mx-auto flex min-h-[60px] max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 font-display text-base font-extrabold text-white"
            >
              <BrandMark size="sm" surface="graphite" />
              <span>{branding.companyName}</span>
            </Link>
            <span className="rounded-tag border border-white/15 bg-white/10 px-2.5 py-1 text-[13px] font-semibold text-[#38BDF8]">
              لوحة الإدارة
            </span>
          </div>
        </header>
        <main id="main-content" className="mx-auto max-w-lg px-4 py-10 sm:px-6">
          <section className="flex flex-col gap-4 rounded-card-lg border border-hairline bg-card p-6 shadow-card">
            <h1 className="text-xl font-semibold leading-[1.35] text-primary">
              تسجيل الدخول للوحة الإدارة
            </h1>
            <p className="text-sm leading-[1.65] text-secondary">
              يتطلب الوصول إلى مركز عمليات الأسطول تسجيل الدخول بحساب مدير نظام معتمد.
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

  if (!isAdmin) {
    const safeHref = getDefaultRedirectPath(user.primaryRole);
    return (
      <div data-surface="admin" className="min-h-screen bg-canvas text-primary">
        <header className="border-b border-white/10 bg-[#0B1F3A] text-white">
          <div className="mx-auto flex min-h-[60px] max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 font-display text-base font-extrabold text-white"
            >
              <BrandMark size="sm" surface="graphite" />
              <span>{branding.companyName}</span>
            </Link>
            <span className="rounded-tag border border-white/15 bg-white/10 px-2.5 py-1 text-[13px] font-semibold text-[#38BDF8]">
              لوحة الإدارة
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
              <h1 className="text-xl font-semibold leading-[1.35] text-primary">
                غير مصرح بالوصول إلى لوحة الإدارة
              </h1>
              <p className="mt-1.5 text-sm leading-[1.65] text-secondary">
                هذا القسم مخصص لحسابات إدارة المنصة فقط، وحسابك الحالي مسجل بصلاحية مختلفة.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href={safeHref}
                className="inline-flex min-h-[48px] items-center justify-center rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
              >
                {resolveNonAdminFallbackLabel(user.primaryRole)}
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

  const pageTitle = resolveAdminPageTitle(pathname);
  const isManualMode = gpsHealth?.provider === 'manual';
  const modeStatusLabel = !gpsHealth
    ? 'وضع التشغيل: جارٍ الفحص'
    : isManualMode
      ? 'وضع التشغيل: يدوي (بدون GPS خارجي)'
      : gpsHealth.provider === 'itrack' && gpsHealth.healthy
        ? 'وضع التشغيل: تتبع iTrack مباشر'
        : gpsHealth.provider === 'mock'
          ? 'وضع التشغيل: محاكاة التتبع'
          : 'وضع التشغيل: تتبع GPS خارجي (معلق)';

  return (
    <AdminPortalContext.Provider value={contextValue}>
      <div data-surface="admin" className="min-h-screen bg-canvas text-primary">
        <AdminDrawerShell
          activeHref={pathname}
          pageTitle={pageTitle}
          headerActions={
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-hairline px-3 text-[13px] font-medium"
                style={{
                  backgroundColor: isManualMode ? 'var(--status-info-bg)' : 'var(--surface-raised)',
                  color: isManualMode ? 'var(--status-info)' : 'var(--text-secondary)',
                }}
              >
                <DirectionalIcon icon={isManualMode ? Compass : Radio} size={16} />
                <span>{modeStatusLabel}</span>
              </span>
              <Link
                href="/admin/trip-requests"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-hairline px-3 text-[13px] font-medium transition-colors duration-fast ease-standard hover:bg-raised"
                style={
                  openRequestsCount && openRequestsCount > 0
                    ? {
                        backgroundColor: 'var(--accent-signal-subtle)',
                        color: 'var(--accent-signal)',
                      }
                    : {
                        backgroundColor: 'var(--surface-card)',
                        color: 'var(--text-primary)',
                      }
                }
              >
                <span>طلبات معلقة</span>
                <Bdi mono className="font-semibold tabular-nums">
                  {openRequestsCount ?? 0}
                </Bdi>
              </Link>
              <Link
                href="/admin/vehicles"
                className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-3 text-[13px] font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
              >
                + مركبة
              </Link>
              <Link
                href="/admin/trips"
                className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-3 text-[13px] font-medium text-accent-primary-fg transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
              >
                + رحلة
              </Link>
              <span className="hidden min-h-[44px] items-center gap-2 rounded-control border border-hairline bg-raised px-2.5 text-[13px] font-medium text-secondary xl:inline-flex">
                <BrandMark size="sm" />
                <Bdi>{user.fullName}</Bdi>
              </span>
              <Button
                variant="outline"
                size="sm"
                aria-pressed={darkMode}
                aria-label={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
                onClick={() => setDarkMode((prev) => !prev)}
              >
                <DirectionalIcon icon={darkMode ? Sun : Moon} size={16} />
                <span className="hidden sm:inline">{darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void logout().then(() => {
                    router.replace('/login');
                  });
                }}
              >
                <DirectionalIcon icon={LogOut} directional size={16} />
                <span>تسجيل الخروج</span>
              </Button>
            </div>
          }
        >
          <main id="main-content" className="mx-auto flex w-full max-w-[1600px] min-w-0 flex-col gap-6">
            {realtime.connectionState !== 'online' ? (
              <ConnectionBanner state={realtime.connectionState} onRetry={realtime.reconnect} />
            ) : null}
            {children}
          </main>
        </AdminDrawerShell>
      </div>
    </AdminPortalContext.Provider>
  );
}

/**
 * Ensures every Admin page works both under Next.js `app/admin/layout.tsx`
 * and when mounted directly in isolation in unit tests.
 */
export function AdminShellBoundary({ children }: Readonly<{ children: ReactNode }>) {
  const existing = useContext(AdminPortalContext);
  if (existing) {
    return <>{children}</>;
  }
  return <AdminShell>{children}</AdminShell>;
}

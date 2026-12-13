'use client';

import {
  BadgePercent,
  BarChart3,
  Bell,
  Bus,
  Clock,
  CreditCard,
  FileText,
  LayoutDashboard,
  Map,
  MapPin,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Route,
  Settings,
  ShieldCheck,
  Ticket,
  UserCheck,
  Users,
  Wallet,
  Waypoints,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/cn';
import { DirectionalIcon } from './DirectionalIcon';

export interface AdminNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export interface AdminNavGroup {
  label: string;
  items: readonly AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    label: 'مركز القيادة',
    items: [
      { label: 'النظرة العامة', href: '/admin', icon: LayoutDashboard },
      { label: 'خريطة التشغيل والتمركز', href: '/admin/map', icon: Map },
      { label: 'طلبات الرحلات المرنة', href: '/admin/trip-requests', icon: Clock },
    ],
  },
  {
    label: 'الأسطول والخطوط',
    items: [
      { label: 'المركبات', href: '/admin/vehicles', icon: Bus },
      { label: 'السائقون', href: '/admin/drivers', icon: UserCheck },
      { label: 'الخطوط الثابتة', href: '/admin/routes', icon: Waypoints },
      { label: 'محطات التوقف', href: '/admin/route-stops', icon: MapPin },
      { label: 'الرحلات', href: '/admin/trips', icon: Route },
    ],
  },
  {
    label: 'الحجوزات والمالية',
    items: [
      { label: 'الحجوزات', href: '/admin/bookings', icon: Ticket },
      { label: 'المدفوعات', href: '/admin/payments', icon: CreditCard },
      { label: 'قواعد التسعير', href: '/admin/pricing', icon: BadgePercent },
      { label: 'التقارير', href: '/admin/reports', icon: BarChart3 },
    ],
  },
  {
    label: 'النظام والإعدادات',
    items: [
      { label: 'العملاء', href: '/admin/customers', icon: Users },
      { label: 'التنبيهات', href: '/admin/notifications', icon: Bell },
      { label: 'وضع التتبع والتشغيل', href: '/admin/gps-integration', icon: Radio },
      { label: 'بوابات الدفع', href: '/admin/payment-settings', icon: Wallet },
      { label: 'الصلاحيات', href: '/admin/roles', icon: ShieldCheck },
      { label: 'إعدادات النظام', href: '/admin/settings', icon: Settings },
      { label: 'سجل المراجعة', href: '/admin/audit-logs', icon: FileText },
    ],
  },
] as const;

interface AdminNavListProps {
  activeHref: string;
  collapsed?: boolean;
  mobileTouch?: boolean;
  onNavigate?: (href: string) => void;
  onItemSelected?: () => void;
}

function AdminNavList({
  activeHref,
  collapsed = false,
  mobileTouch = false,
  onNavigate,
  onItemSelected,
}: AdminNavListProps) {
  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (onNavigate) {
      e.preventDefault();
      onNavigate(href);
    }
    onItemSelected?.();
  };

  return (
    <div className="px-3 pb-6">
      {ADMIN_NAV_GROUPS.map((group, groupIndex) => (
        <div key={group.label} className={cn(groupIndex === 0 ? 'mt-2' : 'mt-6')}>
          {!collapsed ? (
            <div className="mb-2 px-2 text-[13px] font-medium text-sidebar-muted">
              {group.label}
            </div>
          ) : null}
          <ul className="flex flex-col gap-1">
            {group.items.map((item) => {
              const isActive =
                activeHref === item.href ||
                (item.href !== '/admin' && activeHref.startsWith(`${item.href}/`));

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    prefetch={onNavigate ? false : undefined}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={collapsed ? item.label : undefined}
                    onClick={(e) => handleLinkClick(e, item.href)}
                    className={cn(
                      'flex items-center gap-2.5 rounded-control px-2.5 text-sm font-medium transition-colors duration-fast ease-standard',
                      mobileTouch ? 'min-h-[44px]' : 'min-h-[36px]',
                      collapsed && 'justify-center px-0',
                      isActive
                        ? 'bg-sidebar-active text-sidebar-text shadow-sidebar-active border-s-2 border-accent-primary'
                        : 'text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-text',
                    )}
                  >
                    <span className="inline-flex size-5 shrink-0 items-center justify-center">
                      <DirectionalIcon icon={item.icon} size={18} />
                    </span>
                    {!collapsed ? <span className="truncate">{item.label}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export interface AdminDrawerShellProps {
  activeHref?: string;
  pageTitle: string;
  headerActions?: ReactNode;
  onNavigate?: (href: string) => void;
  children: ReactNode;
  className?: string;
}

/**
 * Responsive Admin shell pairing a collapsible desktop RTL sidebar with a top-layer mobile <dialog> drawer.
 */
export function AdminDrawerShell({
  activeHref = '/admin',
  pageTitle,
  headerActions,
  onNavigate,
  children,
  className,
}: AdminDrawerShellProps) {
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const drawerId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const suppressOutsideClickRef = useRef(false);
  const hasSeenSheetVisibleRef = useRef(false);

  const closeMobileDrawer = useCallback(() => {
    setMobileOpen(false);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const syncDesktopBoundary = (matches: boolean) => {
      if (matches) {
        setMobileOpen(false);
      }
    };
    syncDesktopBoundary(mql.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      syncDesktopBoundary(event.matches);
    };
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (mobileOpen) {
      hasSeenSheetVisibleRef.current = false;
      if (!dialog.open && !dialog.hasAttribute('open')) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      if (typeof sheetRef.current?.scrollIntoView === 'function') {
        sheetRef.current.scrollIntoView({ inline: 'start', block: 'nearest' });
      }
      closeBtnRef.current?.focus();
    } else if (dialog.open || dialog.hasAttribute('open')) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [mobileOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const sheet = sheetRef.current;
    if (!mobileOpen || !dialog || !sheet || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const visibleThreshold = 1 / Math.max(window.innerWidth, 320);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.intersectionRatio >= 0.5) {
          hasSeenSheetVisibleRef.current = true;
        } else if (hasSeenSheetVisibleRef.current && entry.intersectionRatio < visibleThreshold) {
          closeMobileDrawer();
        }
      },
      { root: dialog, threshold: [visibleThreshold, 0.5, 1] },
    );

    observer.observe(sheet);
    return () => observer.disconnect();
  }, [closeMobileDrawer, mobileOpen]);

  const isTargetOutsideSheet = (target: EventTarget | null): boolean => {
    if (!sheetRef.current || !(target instanceof Node)) return true;
    return !sheetRef.current.contains(target);
  };

  const handleDialogPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    const outside = isTargetOutsideSheet(e.target);
    pressedOutsideRef.current = outside;
    suppressOutsideClickRef.current = !outside;
  };

  const handleDialogPointerUp = (e: PointerEvent<HTMLDialogElement>) => {
    if (pressedOutsideRef.current && isTargetOutsideSheet(e.target)) {
      closeMobileDrawer();
    }
    pressedOutsideRef.current = false;
    window.setTimeout(() => {
      suppressOutsideClickRef.current = false;
    }, 0);
  };

  const handleDialogPointerCancel = () => {
    pressedOutsideRef.current = false;
    suppressOutsideClickRef.current = false;
  };

  const handleDialogClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (suppressOutsideClickRef.current) {
      suppressOutsideClickRef.current = false;
      return;
    }
    if (isTargetOutsideSheet(e.target)) {
      closeMobileDrawer();
    }
  };

  return (
    <div className={cn('min-h-screen bg-canvas text-primary lg:flex', className)}>
      {/* Desktop persistent RTL sidebar (>=1024px) — never wrapped in dialog */}
      <aside
        aria-label="قائمة لوحة الإدارة"
        className={cn(
          'hidden shrink-0 flex-col border-e border-sidebar bg-sidebar text-sidebar-text lg:flex',
          desktopCollapsed ? 'w-[72px]' : 'w-64',
        )}
      >
        <div className="flex min-h-[60px] items-center justify-between gap-2 border-b border-sidebar px-3">
          {!desktopCollapsed ? (
            <span className="truncate font-display text-base font-extrabold text-sidebar-text">
              مركز عمليات الأسطول
            </span>
          ) : null}
          <button
            type="button"
            aria-expanded={!desktopCollapsed}
            aria-label={desktopCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            onClick={() => setDesktopCollapsed((prev) => !prev)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-text"
          >
            <DirectionalIcon
              icon={desktopCollapsed ? PanelLeftOpen : PanelLeftClose}
              directional
              size={18}
            />
          </button>
        </div>

        <nav aria-label="أقسام الإدارة" className="min-h-0 flex-1 overflow-y-auto">
          <AdminNavList
            activeHref={activeHref}
            collapsed={desktopCollapsed}
            onNavigate={onNavigate}
          />
        </nav>
      </aside>

      {/* Mobile/Tablet top-layer drawer (<1024px) */}
      <dialog
        id={drawerId}
        ref={dialogRef}
        aria-label="قائمة لوحة الإدارة"
        onCancel={(e) => {
          e.preventDefault();
          closeMobileDrawer();
        }}
        onPointerDown={handleDialogPointerDown}
        onPointerUp={handleDialogPointerUp}
        onPointerCancel={handleDialogPointerCancel}
        onClick={handleDialogClick}
        className="admin-drawer-dialog lg:hidden"
      >
        <div ref={scrollerRef} className="admin-drawer-scroller">
          <nav
            ref={sheetRef}
            aria-label="تنقل الإدارة على الجوال"
            className="admin-drawer-sheet"
          >
            <div className="flex min-h-[60px] items-center justify-between gap-2 border-b border-sidebar px-4">
              <span className="font-display text-base font-extrabold text-sidebar-text">مركز عمليات الأسطول</span>
              <button
                ref={closeBtnRef}
                type="button"
                autoFocus
                aria-label="إغلاق قائمة الإدارة"
                onClick={closeMobileDrawer}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-text"
              >
                <DirectionalIcon icon={X} size={20} />
              </button>
            </div>

            <div className="min-h-0 overflow-y-auto">
              <AdminNavList
                activeHref={activeHref}
                mobileTouch
                onNavigate={onNavigate}
                onItemSelected={closeMobileDrawer}
              />
            </div>
          </nav>

          <div className="admin-drawer-spacer" aria-hidden="true" />
        </div>
      </dialog>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[60px] flex-wrap items-center justify-between gap-3 border-b border-hairline bg-card px-4 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="فتح قائمة الإدارة"
              aria-expanded={mobileOpen}
              aria-controls={drawerId}
              onClick={() => setMobileOpen(true)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control border border-hairline bg-raised text-primary hover:bg-card lg:hidden"
            >
              <DirectionalIcon icon={Menu} size={20} />
            </button>
            <h1 className="truncate font-display text-lg font-extrabold leading-[1.35] text-primary">
              {pageTitle}
            </h1>
          </div>

          {headerActions ? (
            <div className="flex flex-wrap items-center gap-2">{headerActions}</div>
          ) : null}
        </header>

        <div className="min-w-0 flex-1 p-4 sm:p-6">{children}</div>
      </div>
    </div>
  );
}

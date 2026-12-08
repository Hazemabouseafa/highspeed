'use client';

import { Banknote, Inbox, Navigation, User, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { MouseEvent } from 'react';
import { cn } from '@/lib/cn';
import { Bdi } from './Bdi';
import { DirectionalIcon } from './DirectionalIcon';

export interface DriverNavItem {
  id: 'trip' | 'requests' | 'payments' | 'profile';
  label: string;
  href: string;
  icon: LucideIcon;
}

export const DRIVER_NAV_ITEMS: readonly DriverNavItem[] = [
  { id: 'trip', label: 'الرحلة الحالية', href: '/driver', icon: Navigation },
  { id: 'requests', label: 'الطلبات', href: '/driver/requests', icon: Inbox },
  { id: 'payments', label: 'التحصيل', href: '/driver/payments', icon: Banknote },
  { id: 'profile', label: 'حسابي', href: '/driver/profile', icon: User },
] as const;

export interface DriverBottomNavProps {
  activeHref?: string;
  requestsCount?: number;
  fixed?: boolean;
  onNavigate?: (href: string) => void;
  className?: string;
}

/**
 * Four-tab thumb-first Driver bottom navigation bar with >=44px targets and WCAG 1.4.1 active indicator.
 */
export function DriverBottomNav({
  activeHref = '/driver',
  requestsCount = 0,
  fixed = true,
  onNavigate,
  className,
}: DriverBottomNavProps) {
  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!onNavigate) return;
    e.preventDefault();
    onNavigate(href);
  };

  return (
    <nav
      data-testid="driver-bottom-nav"
      aria-label="تنقل السائق"
      className={cn(
        fixed ? 'fixed inset-x-0 bottom-0 z-30' : 'relative',
        'border-t border-hairline bg-card px-2 pt-1 shadow-floating',
        className,
      )}
      style={{ paddingBlockEnd: 'max(8px, env(safe-area-inset-bottom, 0px))' }}
    >
      <ul className="mx-auto grid max-w-lg grid-cols-4 gap-2">
        {DRIVER_NAV_ITEMS.map((item) => {
          const isActive =
            activeHref === item.href ||
            (item.href !== '/driver' && activeHref.startsWith(`${item.href}/`));

          return (
            <li key={item.id} className="min-w-0">
              <Link
                href={item.href}
                prefetch={onNavigate ? false : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={(e) => handleLinkClick(e, item.href)}
                className={cn(
                  'relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-1 rounded-control px-2 py-1.5 text-[13px] font-medium transition-colors duration-fast ease-standard',
                  isActive
                    ? 'bg-accent-primary-subtle text-accent-primary font-semibold'
                    : 'text-secondary hover:bg-raised hover:text-primary',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute inset-x-3 top-0 h-[3px] rounded-full transition-opacity duration-fast ease-standard',
                    isActive ? 'bg-accent-primary opacity-100' : 'opacity-0',
                  )}
                />
                <span className="relative inline-flex items-center justify-center">
                  <DirectionalIcon icon={item.icon} size={20} />
                  {item.id === 'requests' && requestsCount > 0 ? (
                    <span
                      className="ms-1 inline-flex min-w-[20px] items-center justify-center rounded-tag bg-accent-signal px-1.5 py-0.5 text-[12px] font-medium leading-none text-accent-signal-fg"
                      aria-label={`${requestsCount} طلبات مفتوحة`}
                    >
                      <Bdi mono>{requestsCount}</Bdi>
                    </span>
                  ) : null}
                </span>
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

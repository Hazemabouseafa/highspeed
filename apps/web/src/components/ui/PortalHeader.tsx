'use client';

import { Bus, LogOut, Phone } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  Bdi,
  Button,
  ConnectionBanner,
  DirectionalIcon,
  type ConnectionBannerState,
} from '@/components/primitives';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

export interface PortalHeaderProps {
  subtitle?: string;
  connectionState?: ConnectionBannerState;
  onRetryConnection?: () => void;
  rightSlot?: ReactNode;
  className?: string;
}

/**
 * Shared portal header hydrated with public SystemSetting branding, role navigation, and auth actions.
 */
export function PortalHeader({
  subtitle,
  connectionState,
  onRetryConnection,
  rightSlot,
  className,
}: PortalHeaderProps) {
  const { user, branding, isAuthenticated, logout, getDefaultRedirectPath } = useAuth();

  return (
    <div className={cn('w-full', className)}>
      <header className="border-b border-hairline bg-card">
        <div className="mx-auto flex min-h-[56px] max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2.5 rounded-control px-1 text-primary hover:opacity-90"
            >
              {branding.logoUrl ? (
                <Image
                  src={branding.logoUrl}
                  alt={branding.companyName}
                  width={36}
                  height={36}
                  className="h-9 w-9 rounded-control border border-hairline object-cover"
                />
              ) : (
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-accent-primary text-accent-primary-fg">
                  <DirectionalIcon icon={Bus} size={18} />
                </span>
              )}
              <span className="truncate text-base font-semibold text-primary">
                {branding.companyName}
              </span>
            </Link>
            {subtitle ? (
              <span className="hidden rounded-tag bg-raised px-2.5 py-1 text-[13px] font-medium text-secondary sm:inline-flex">
                {subtitle}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {branding.contactPhone ? (
              <a
                href={`tel:${branding.contactPhone}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control px-2.5 text-sm font-medium text-secondary hover:bg-raised hover:text-primary"
              >
                <DirectionalIcon icon={Phone} size={16} />
                <Bdi ltr mono>
                  {branding.contactPhone}
                </Bdi>
              </a>
            ) : null}

            {rightSlot}

            {isAuthenticated && user ? (
              <>
                <Link
                  href={getDefaultRedirectPath(user.primaryRole)}
                  className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary hover:bg-card"
                >
                  <Bdi>{user.fullName}</Bdi>
                </Link>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void logout();
                  }}
                >
                  <DirectionalIcon icon={LogOut} directional size={16} />
                  <span>تسجيل الخروج</span>
                </Button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-primary hover:bg-raised"
                >
                  تسجيل الدخول
                </Link>
                <Link
                  href="/register"
                  className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-3.5 text-sm font-medium text-accent-primary-fg hover:bg-accent-primary-hover"
                >
                  حساب جديد
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {connectionState && connectionState !== 'online' ? (
        <div className="mx-auto max-w-6xl px-4 pt-3 sm:px-6">
          <ConnectionBanner state={connectionState} onRetry={onRetryConnection} />
        </div>
      ) : null}
    </div>
  );
}

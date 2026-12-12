'use client';

import { TelemetryMode } from '@smart-fleet/shared';
import { Compass, LogOut, MapPin, Phone, Radio } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { BrandMark } from './BrandMark';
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
  telemetryMode?: TelemetryMode | 'manual' | 'gps' | null;
  operationsModeLabel?: string;
  connectionState?: ConnectionBannerState;
  onRetryConnection?: () => void;
  rightSlot?: ReactNode;
  className?: string;
}

function resolveOperationsIndicator(
  telemetryMode: PortalHeaderProps['telemetryMode'],
  operationsModeLabel: string | undefined,
): { label: string; icon: typeof Compass; bgToken: string; fgToken: string } | null {
  if (!telemetryMode && !operationsModeLabel) return null;

  if (telemetryMode === TelemetryMode.GPS || telemetryMode === 'gps') {
    return {
      label: operationsModeLabel ?? 'تتبع GPS مباشر',
      icon: Radio,
      bgToken: '--status-live-bg',
      fgToken: '--status-live',
    };
  }

  if (telemetryMode === TelemetryMode.UNPINNED) {
    return {
      label: operationsModeLabel ?? 'غير محدد الموقع',
      icon: MapPin,
      bgToken: '--status-unknown-bg',
      fgToken: '--status-unknown',
    };
  }

  return {
    label: operationsModeLabel ?? 'وضع التشغيل: يدوي',
    icon: Compass,
    bgToken: '--status-info-bg',
    fgToken: '--status-info',
  };
}

/**
 * Shared portal header hydrated with public SystemSetting branding, role navigation, and auth actions.
 */
export function PortalHeader({
  subtitle,
  telemetryMode,
  operationsModeLabel,
  connectionState,
  onRetryConnection,
  rightSlot,
  className,
}: PortalHeaderProps) {
  const { user, branding, isAuthenticated, logout, getDefaultRedirectPath } = useAuth();
  const modeIndicator = resolveOperationsIndicator(telemetryMode, operationsModeLabel);

  return (
    <div className={cn('w-full', className)}>
      <header className="border-b border-hairline bg-card">
        <div className="mx-auto flex min-h-[60px] max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2.5 rounded-control px-1 text-primary transition-colors duration-fast ease-standard hover:opacity-90"
            >
              {branding.logoUrl ? (
                <Image
                  src={branding.logoUrl}
                  alt={branding.companyName}
                  width={44}
                  height={44}
                  className="h-11 w-11 shrink-0 rounded-full border border-hairline bg-[#F4F5F3] p-0.5 object-contain shadow-control"
                />
              ) : (
                <BrandMark size="md" priority />
              )}
              <span className="truncate text-base font-semibold text-primary">
                {branding.companyName}
              </span>
            </Link>
            {subtitle ? (
              <span className="hidden rounded-tag border border-hairline bg-raised px-2.5 py-1 text-[13px] font-medium text-secondary sm:inline-flex">
                {subtitle}
              </span>
            ) : null}
            {modeIndicator ? (
              <span
                data-operations-mode={telemetryMode ?? 'custom'}
                className="hidden items-center gap-1.5 rounded-tag px-2.5 py-1 text-[13px] font-medium md:inline-flex"
                style={{
                  backgroundColor: `var(${modeIndicator.bgToken})`,
                  color: `var(${modeIndicator.fgToken})`,
                }}
              >
                <DirectionalIcon icon={modeIndicator.icon} size={18} />
                <span>{modeIndicator.label}</span>
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {branding.contactPhone ? (
              <a
                href={`tel:${branding.contactPhone}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control px-2.5 text-sm font-medium text-secondary transition-colors duration-fast ease-standard hover:bg-raised hover:text-primary"
              >
                <DirectionalIcon icon={Phone} size={18} />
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
                  className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-card"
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
                  <DirectionalIcon icon={LogOut} directional size={18} />
                  <span>تسجيل الخروج</span>
                </Button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
                >
                  تسجيل الدخول
                </Link>
                <Link
                  href="/register"
                  className="inline-flex min-h-[44px] items-center rounded-control bg-accent-primary px-3.5 text-sm font-medium text-accent-primary-fg transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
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

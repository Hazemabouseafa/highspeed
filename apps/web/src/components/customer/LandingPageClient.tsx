'use client';

import { BookingType, TripKind } from '@smart-fleet/shared';
import {
  ArrowRight,
  Bus,
  ClipboardList,
  Compass,
  LogIn,
  Navigation,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import {
  CAIRO_NILE_CORRIDOR,
  CAIRO_PRESETS,
  CAIRO_RING_CORRIDOR,
  DEFAULT_MAP_VIEWPORT,
  MAP_VIEWBOX_HEIGHT,
  MAP_VIEWBOX_WIDTH,
  projectCoordToCanvas,
} from '@/components/map/map-geometry';
import { Bdi, Button, DirectionalIcon } from '@/components/primitives';
import { PortalHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';

const NILE_POINTS = CAIRO_NILE_CORRIDOR.map((pt) => {
  const projected = projectCoordToCanvas(pt, DEFAULT_MAP_VIEWPORT);
  return `${projected.x.toFixed(1)},${projected.y.toFixed(1)}`;
}).join(' ');

const RING_POINTS = CAIRO_RING_CORRIDOR.map((pt) => {
  const projected = projectCoordToCanvas(pt, DEFAULT_MAP_VIEWPORT);
  return `${projected.x.toFixed(1)},${projected.y.toFixed(1)}`;
}).join(' ');

const CORRIDOR_NODES = CAIRO_PRESETS.map((preset) => ({
  ...preset,
  point: projectCoordToCanvas(preset, DEFAULT_MAP_VIEWPORT),
}));

const PORTAL_QUICK_LINKS = [
  { href: '/book', label: 'حجز رحلة جديدة', meta: 'خريطة تفاعلية وفحص توفر المقاعد', icon: Compass },
  { href: '/trips', label: 'جداول الخطوط الثابتة', meta: 'استكشاف المسارات والمحطات المجدولة', icon: Bus },
  { href: '/bookings', label: 'حجوزاتي وطلباتي', meta: 'متابعة الحجوزات والدفع والتتبع', icon: ClipboardList },
  { href: '/login', label: 'بوابة تسجيل الدخول', meta: 'دخول العملاء والسائقين والإدارة', icon: LogIn },
  { href: '/driver', label: 'بوابة السائق', meta: 'إدارة الرحلة الحالية والتحصيل النقدي', icon: Navigation },
  { href: '/admin', label: 'لوحة العمليات الإدارية', meta: 'مراقبة الأسطول والخطوط والتسعير', icon: ShieldCheck },
] as const;

export function LandingPageClient() {
  const router = useRouter();
  const { branding } = useAuth();

  const [tripKind, setTripKind] = useState<TripKind>(TripKind.FIXED_ROUTE);
  const [pickupId, setPickupId] = useState<string>(CAIRO_PRESETS[2]?.id ?? 'maadi');
  const [destinationId, setDestinationId] = useState<string>(
    CAIRO_PRESETS[5]?.id ?? 'fifth-settlement',
  );
  const [bookingType, setBookingType] = useState<BookingType>(BookingType.SEAT);
  const [seatCount, setSeatCount] = useState<number>(1);

  const handleQuickSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const params = new URLSearchParams({
      mode: tripKind,
      pickupId,
      destinationId,
      bookingType,
    });
    if (bookingType === BookingType.SEAT) {
      params.set('seatCount', String(Math.max(1, Math.min(14, seatCount))));
    }
    router.push(`/book?${params.toString()}`);
  };

  return (
    <div className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle="البوابة العامة"
        rightSlot={
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-secondary hover:bg-raised hover:text-primary"
            >
              الخطوط الثابتة
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-secondary hover:bg-raised hover:text-primary"
            >
              حجوزاتي
            </Link>
          </div>
        }
      />

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Calm Operational Hero */}
          <section
            aria-labelledby="hero-heading"
            className="sf-hero-enter flex min-w-0 flex-col gap-5 rounded-card-lg border border-hairline bg-card p-5 shadow-card sm:p-7 lg:col-span-6"
          >
            <div className="flex flex-col gap-3">
              <h1
                id="hero-heading"
                className="text-[clamp(1.75rem,1.25rem+1.8vw,2.65rem)] font-semibold leading-[1.3] text-primary"
              >
                تنقل منظم عبر الخطوط الثابتة والرحلات المرنة في مصر
              </h1>
              <p className="text-base leading-[1.7] text-secondary">
                احجز مقعداً أو مركبة كاملة عبر <Bdi>{branding.companyName}</Bdi> مع عرض واضح لدقة إشارة{' '}
                <Bdi ltr>GPS</Bdi> والتسعير بالجنيه المصري (<Bdi ltr>{branding.currency}</Bdi>)
                بتوقيت القاهرة (<Bdi ltr>{branding.timezone}</Bdi>)
              </p>
            </div>

            {/* Cairo Corridor Transit Vector */}
            <div className="overflow-hidden rounded-card border border-hairline bg-canvas p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-[13px] text-muted">
                <span>شبكة محاور القاهرة الكبرى</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-status-live">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 rounded-full bg-status-live"
                  />
                  <span>تتبع لحظي نشط</span>
                </span>
              </div>
              <svg
                aria-hidden="true"
                viewBox={`0 0 ${MAP_VIEWBOX_WIDTH} ${MAP_VIEWBOX_HEIGHT}`}
                className="h-44 w-full rounded-control bg-card sm:h-52"
              >
                <polyline
                  points={RING_POINTS}
                  fill="none"
                  stroke="var(--border-hairline)"
                  strokeWidth={3}
                  strokeDasharray="8 6"
                />
                <polyline
                  points={NILE_POINTS}
                  fill="none"
                  stroke="var(--accent-primary-subtle)"
                  strokeWidth={14}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <line
                  x1={CORRIDOR_NODES[2]?.point.x ?? 420}
                  y1={CORRIDOR_NODES[2]?.point.y ?? 340}
                  x2={CORRIDOR_NODES[5]?.point.x ?? 650}
                  y2={CORRIDOR_NODES[5]?.point.y ?? 260}
                  stroke="var(--accent-primary)"
                  strokeWidth={3.5}
                  strokeLinecap="round"
                />
                {CORRIDOR_NODES.map((node, index) => (
                  <g key={node.id}>
                    <circle
                      cx={node.point.x}
                      cy={node.point.y}
                      r={index === 2 || index === 5 ? 8 : 5}
                      fill={index === 2 ? 'var(--accent-signal)' : 'var(--accent-primary)'}
                      stroke="var(--surface-card)"
                      strokeWidth={2.5}
                    />
                    <text
                      x={node.point.x}
                      y={node.point.y - 12}
                      textAnchor="middle"
                      fontSize={12}
                      fill="var(--text-secondary)"
                    >
                      {node.nameAr}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/book"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg shadow-control transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
              >
                <span>بدء الحجز على الخريطة</span>
                <DirectionalIcon icon={ArrowRight} directional size={18} />
              </Link>
              <Link
                href="/trips"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control border border-hairline bg-raised px-5 text-base font-medium text-primary transition-colors duration-fast ease-standard hover:bg-card"
              >
                <span>مواعيد الخطوط الثابتة</span>
              </Link>
            </div>
          </section>

          {/* Immediate Quick-Search Card (never blocked by animations) */}
          <section
            aria-labelledby="quick-search-heading"
            className="min-w-0 rounded-card-lg border border-hairline bg-card p-5 shadow-card sm:p-7 lg:col-span-6"
          >
            <h2
              id="quick-search-heading"
              className="text-xl font-semibold leading-[1.35] text-primary"
            >
              بحث سريع عن رحلة
            </h2>
            <p className="mt-1 text-sm text-secondary">
              اختر المسار ونوع الحجز للانتقال مباشرة إلى الخريطة وقائمة المركبات المتاحة
            </p>

            <search className="mt-5 block">
              <form onSubmit={handleQuickSearch} className="flex flex-col gap-4">
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-medium text-primary">نوع الخدمة</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="landing-trip-kind"
                        value={TripKind.FIXED_ROUTE}
                        checked={tripKind === TripKind.FIXED_ROUTE}
                        onChange={() => setTripKind(TripKind.FIXED_ROUTE)}
                      />
                      <span>الخطوط الثابتة</span>
                    </label>
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="landing-trip-kind"
                        value={TripKind.FLEXIBLE_TRIP}
                        checked={tripKind === TripKind.FLEXIBLE_TRIP}
                        onChange={() => setTripKind(TripKind.FLEXIBLE_TRIP)}
                      />
                      <span>الرحلات المرنة</span>
                    </label>
                  </div>
                </fieldset>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor="landing-pickup" className="text-sm font-medium text-primary">
                      منطقة الانطلاق
                    </label>
                    <select
                      id="landing-pickup"
                      name="pickupId"
                      value={pickupId}
                      onChange={(e) => setPickupId(e.target.value)}
                      className="sf-input w-full min-w-0 px-3 text-base"
                    >
                      {CAIRO_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor="landing-destination" className="text-sm font-medium text-primary">
                      منطقة الوصول
                    </label>
                    <select
                      id="landing-destination"
                      name="destinationId"
                      value={destinationId}
                      onChange={(e) => setDestinationId(e.target.value)}
                      className="sf-input w-full min-w-0 px-3 text-base"
                    >
                      {CAIRO_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-medium text-primary">نظام الحجز</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="landing-booking-type"
                        value={BookingType.SEAT}
                        checked={bookingType === BookingType.SEAT}
                        onChange={() => setBookingType(BookingType.SEAT)}
                      />
                      <span>حجز مقعد</span>
                    </label>
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary">
                      <input
                        type="radio"
                        name="landing-booking-type"
                        value={BookingType.FULL_VEHICLE}
                        checked={bookingType === BookingType.FULL_VEHICLE}
                        onChange={() => setBookingType(BookingType.FULL_VEHICLE)}
                      />
                      <span>حجز المركبة بالكامل</span>
                    </label>
                  </div>
                </fieldset>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="landing-seat-count" className="text-sm font-medium text-primary">
                    عدد المقاعد
                  </label>
                  <input
                    id="landing-seat-count"
                    name="seatCount"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    disabled={bookingType === BookingType.FULL_VEHICLE}
                    value={bookingType === BookingType.FULL_VEHICLE ? '—' : String(seatCount)}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value.replace(/\D/g, ''), 10);
                      if (Number.isFinite(parsed)) {
                        setSeatCount(Math.max(1, Math.min(14, parsed)));
                      } else if (e.target.value.trim() === '') {
                        setSeatCount(1);
                      }
                    }}
                    className="sf-input px-3 font-mono text-base tabular-nums disabled:opacity-50"
                  />
                </div>

                <Button type="submit" size="lg" fullWidth>
                  <span>ابحث عن رحلة</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </Button>
              </form>
            </search>
          </section>
        </div>

        {/* Immediate Portal Quick Links */}
        <section aria-labelledby="portals-quick-heading" className="mt-8">
          <h2 id="portals-quick-heading" className="text-lg font-semibold text-primary">
            الروابط التشغيلية والبوابات
          </h2>
          <nav
            aria-label="الوصول السريع للبوابات"
            className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {PORTAL_QUICK_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={item.href === '/driver' || item.href === '/admin' ? false : undefined}
                className="flex min-h-[56px] items-center justify-between gap-3 rounded-card border border-hairline bg-card px-4 py-3 shadow-control transition-colors duration-fast ease-standard hover:bg-raised"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-raised text-accent-primary">
                    <DirectionalIcon icon={item.icon} size={18} />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-primary">{item.label}</div>
                    <div className="truncate text-[13px] text-secondary">{item.meta}</div>
                  </div>
                </div>
                <DirectionalIcon
                  icon={ArrowRight}
                  directional
                  size={16}
                  className="shrink-0 text-muted"
                />
              </Link>
            ))}
          </nav>
        </section>
      </main>
    </div>
  );
}

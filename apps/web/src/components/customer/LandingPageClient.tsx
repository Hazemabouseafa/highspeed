'use client';

import { BookingType, TripKind } from '@smart-fleet/shared';
import {
  ArrowRight,
  Bus,
  ClipboardList,
  Clock,
  Compass,
  LogIn,
  MapPin,
  Navigation,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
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
import { useLandingMotion } from './useLandingMotion';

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

const SCHEDULED_CORRIDOR_PREVIEW = [
  { route: 'المعادي — التجمع الخامس', tag: 'خط ثابت', departure: '08:00', seats: '14 مقعد' },
  { route: 'الشيخ زايد — التحرير', tag: 'خط ثابت', departure: '08:30', seats: '14 مقعد' },
  { route: 'مدينة نصر — خط الجامعات', tag: 'خط الجامعات', departure: '09:00', seats: '28 مقعد' },
] as const;

const PORTAL_TRACK_LINKS = [
  { href: '/book', label: 'حجز رحلة جديدة', meta: 'خريطة تفاعلية وفحص المقاعد المتاحة', icon: Compass },
  { href: '/trips', label: 'جداول الخطوط الثابتة', meta: 'مواعيد الانطلاق والمحطات اليومية', icon: Bus },
  { href: '/bookings', label: 'حجوزاتي وطلباتي', meta: 'متابعة التذاكر وحالة الدفع والتتبع', icon: ClipboardList },
  { href: '/login', label: 'بوابة تسجيل الدخول', meta: 'دخول الركاب والسائقين والإدارة', icon: LogIn },
  { href: '/driver', label: 'بوابة السائق', meta: 'الرحلة الحالية وقبول الطلبات والتحصيل', icon: Navigation },
  { href: '/admin', label: 'لوحة العمليات الإدارية', meta: 'إدارة الأسطول والخطوط والتسعير', icon: ShieldCheck },
] as const;

export function LandingPageClient() {
  const router = useRouter();
  const { branding } = useAuth();
  const rootRef = useRef<HTMLDivElement | null>(null);

  useLandingMotion(rootRef);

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
    <div ref={rootRef} className="min-h-screen bg-canvas text-primary">
      <PortalHeader
        subtitle="البوابة العامة"
        rightSlot={
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-secondary transition-colors duration-fast ease-standard hover:bg-raised hover:text-primary"
            >
              الخطوط الثابتة
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-secondary transition-colors duration-fast ease-standard hover:bg-raised hover:text-primary"
            >
              حجوزاتي
            </Link>
          </div>
        }
      />

      {/* High Speed signature scroll rule (scaleX transform from start in RTL) */}
      <div className="w-full overflow-hidden bg-accent-primary-subtle">
        <div
          data-motion-progress="high-speed-route"
          className="h-[3px] w-full bg-accent-signal"
        />
      </div>

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-12">
        {/* Asymmetric Hero Split: open editorial typography paired with the High Speed Transit & Search Console */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center lg:gap-10">
          <section
            aria-labelledby="hero-heading"
            data-hero-reveal
            className="flex min-w-0 flex-col gap-6 lg:col-span-6"
          >
            <div className="flex flex-col gap-4">
              <h1
                id="hero-heading"
                className="text-[clamp(1.85rem,1.35rem+2vw,2.75rem)] font-semibold leading-[1.32] text-primary"
              >
                رحلات يومية منضبطة بين أحياء القاهرة وخط الجامعات
              </h1>
              <p className="max-w-[54ch] text-[1.0625rem] leading-[1.7] text-secondary">
                احجز مقعدك في الخطوط الثابتة أو اطلب سيارة كاملة لرحلة مرنة عبر{' '}
                <Bdi>{branding.companyName}</Bdi>، مع تتبع مباشر بدقة{' '}
                <Bdi ltr>GPS</Bdi> وتسعير واضح بالجنيه المصري (<Bdi ltr>{branding.currency}</Bdi>).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/book"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control bg-accent-primary px-6 text-base font-medium text-accent-primary-fg shadow-control transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
              >
                <span>بدء الحجز على الخريطة</span>
                <DirectionalIcon icon={ArrowRight} directional size={18} />
              </Link>
              <Link
                href="/trips"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control border border-hairline bg-card px-5 text-base font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
              >
                <span>مواعيد الخطوط الثابتة</span>
              </Link>
            </div>

            {/* Grounded typographic metrics (plain figures, tabular numerals, zero sparklines) */}
            <dl className="grid grid-cols-3 gap-4 border-t border-hairline pt-5">
              <div className="min-w-0">
                <dt className="text-[0.8125rem] text-muted">أوضاع التشغيل</dt>
                <dd className="mt-1 font-mono text-lg font-medium tabular-nums text-primary">
                  <Bdi>ثابت ومرن</Bdi>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[0.8125rem] text-muted">العملة المعتمدة</dt>
                <dd className="mt-1 font-mono text-lg font-medium tabular-nums text-primary">
                  <Bdi ltr>{branding.currency}</Bdi>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[0.8125rem] text-muted">التوقيت الرسمي</dt>
                <dd className="mt-1 truncate font-mono text-lg font-medium tabular-nums text-primary">
                  <Bdi ltr>{branding.timezone}</Bdi>
                </dd>
              </div>
            </dl>
          </section>

          {/* Signature Product Moment: High Speed Navy Transit Corridor Header + Instant Quick Search */}
          <section
            aria-labelledby="quick-search-heading"
            data-hero-reveal
            className="min-w-0 overflow-hidden rounded-panel border border-hairline bg-card shadow-floating lg:col-span-6"
          >
            {/* Deep Navy Crest Header + Speed-Orange Rule */}
            <div className="border-b-2 border-accent-signal bg-sidebar px-4 py-3 text-sidebar-text sm:px-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <MapPin size={16} strokeWidth={1.5} className="shrink-0 text-accent-signal" />
                  <span className="truncate text-sm font-medium text-sidebar-text">
                    شبكة محاور القاهرة الكبرى وخط الجامعات
                  </span>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[0.8125rem] font-medium text-sidebar-text">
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
                className="mt-3 h-40 w-full rounded-control bg-sidebar-active sm:h-44"
              >
                <polyline
                  points={RING_POINTS}
                  fill="none"
                  stroke="rgba(241, 246, 252, 0.16)"
                  strokeWidth={3}
                  strokeDasharray="8 6"
                />
                <polyline
                  points={NILE_POINTS}
                  fill="none"
                  stroke="rgba(96, 165, 250, 0.25)"
                  strokeWidth={14}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <line
                  x1={CORRIDOR_NODES[2]?.point.x ?? 420}
                  y1={CORRIDOR_NODES[2]?.point.y ?? 340}
                  x2={CORRIDOR_NODES[5]?.point.x ?? 650}
                  y2={CORRIDOR_NODES[5]?.point.y ?? 260}
                  stroke="#EA580C"
                  strokeWidth={4}
                  strokeLinecap="round"
                />
                {CORRIDOR_NODES.map((node, index) => (
                  <g key={node.id}>
                    <circle
                      cx={node.point.x}
                      cy={node.point.y}
                      r={index === 2 || index === 5 ? 8 : 5}
                      fill={index === 2 || index === 5 ? '#EA580C' : '#60A5FA'}
                      stroke="#0B1E3B"
                      strokeWidth={2.5}
                    />
                    <text
                      x={node.point.x}
                      y={node.point.y - 12}
                      textAnchor="middle"
                      fontSize={12}
                      fill="#F1F6FC"
                    >
                      {node.nameAr}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            <div className="p-5 sm:p-6">
              <h2
                id="quick-search-heading"
                className="text-xl font-medium leading-[1.35] text-primary"
              >
                بحث سريع عن رحلة
              </h2>
              <p className="mt-1 text-sm text-secondary">
                اختر نوع الرحلة والمسار للانتقال مباشرة إلى المركبات المتاحة على الخريطة
              </p>

              <search className="mt-4 block">
                <form onSubmit={handleQuickSearch} className="flex flex-col gap-4">
                  <fieldset className="flex flex-col gap-2">
                    <legend className="text-sm font-medium text-primary">نوع الخدمة</legend>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard has-[:checked]:border-accent-primary has-[:checked]:bg-accent-primary-subtle">
                        <input
                          type="radio"
                          name="landing-trip-kind"
                          value={TripKind.FIXED_ROUTE}
                          checked={tripKind === TripKind.FIXED_ROUTE}
                          onChange={() => setTripKind(TripKind.FIXED_ROUTE)}
                        />
                        <span>الخطوط الثابتة</span>
                      </label>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard has-[:checked]:border-accent-primary has-[:checked]:bg-accent-primary-subtle">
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                      <label
                        htmlFor="landing-destination"
                        className="text-sm font-medium text-primary"
                      >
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
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard has-[:checked]:border-accent-primary has-[:checked]:bg-accent-primary-subtle">
                        <input
                          type="radio"
                          name="landing-booking-type"
                          value={BookingType.SEAT}
                          checked={bookingType === BookingType.SEAT}
                          onChange={() => setBookingType(BookingType.SEAT)}
                        />
                        <span>حجز مقعد</span>
                      </label>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard has-[:checked]:border-accent-primary has-[:checked]:bg-accent-primary-subtle">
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="flex flex-col gap-1.5 sm:col-span-5">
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
                    <div className="sm:col-span-7">
                      <Button type="submit" size="lg" fullWidth>
                        <span>ابحث عن رحلة</span>
                        <DirectionalIcon icon={ArrowRight} directional size={18} />
                      </Button>
                    </div>
                  </div>
                </form>
              </search>
            </div>
          </section>
        </div>

        {/* Section 2: Asymmetric Operating Model Contrast (Fixed Schedules Navy Panel + Flexible Daylight Panel) */}
        <section
          aria-labelledby="operations-model-heading"
          data-scroll-reveal
          className="mt-12 grid grid-cols-1 gap-6 lg:mt-16 lg:grid-cols-12"
        >
          <div className="min-w-0 rounded-card-lg bg-sidebar p-6 text-sidebar-text shadow-card lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="operations-model-heading"
                className="text-xl font-medium leading-[1.35] text-sidebar-text"
              >
                الخطوط الثابتة وخط الجامعات
              </h2>
              <Link
                href="/trips"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control px-3 text-sm font-medium text-accent-signal-fg bg-accent-signal hover:bg-accent-signal-hover"
              >
                <span>مواعيد الخطوط</span>
                <DirectionalIcon icon={ArrowRight} directional size={16} />
              </Link>
            </div>
            <p className="mt-2 max-w-[54ch] text-sm leading-[1.65] text-sidebar-muted">
              مسارات يومية بمحطات صعود محددة ومواعيد انطلاق مجدولة مع تأكيد فوري للمقاعد عند توفر السعة
            </p>

            <ul className="mt-5 divide-y divide-sidebar rounded-card border border-sidebar bg-sidebar-active">
              {SCHEDULED_CORRIDOR_PREVIEW.map((item) => (
                <li
                  key={item.route}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Clock size={16} strokeWidth={1.5} className="shrink-0 text-sidebar-muted" />
                    <div className="min-w-0">
                      <div className="font-medium text-sidebar-text">{item.route}</div>
                      <div className="text-[0.8125rem] text-sidebar-muted">{item.tag}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 font-mono tabular-nums">
                    <span className="text-[0.8125rem] text-sidebar-muted">{item.seats}</span>
                    <span className="rounded-tag bg-sidebar px-2.5 py-1 text-sm font-medium text-sidebar-text">
                      <Bdi ltr>{item.departure}</Bdi>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex min-w-0 flex-col justify-between gap-5 rounded-card-lg border border-hairline bg-card p-6 shadow-card lg:col-span-5">
            <div>
              <h2 className="text-xl font-medium leading-[1.35] text-primary">
                الرحلات المرنة وحجز المركبة بالكامل
              </h2>
              <p className="mt-2 text-sm leading-[1.65] text-secondary">
                حدّد نقطة الصعود والوجهة مباشرة على الخريطة لحجز مقاعد أو سيارة كاملة لرحلتك، مع إسناد الطلب للسائق المناسب وتأكيد واضح قبل التحرك
              </p>
              <ul className="mt-4 flex flex-col gap-2.5 text-sm text-secondary">
                <li className="flex items-center gap-2">
                  <MapPin size={16} strokeWidth={1.5} className="shrink-0 text-accent-primary" />
                  <span>تحديد الموقع تلقائياً بموافقتك أو يدوياً من الخريطة</span>
                </li>
                <li className="flex items-center gap-2">
                  <Bus size={16} strokeWidth={1.5} className="shrink-0 text-accent-primary" />
                  <span>فصل واضح بين حالة الحجز وحالة الدفع وحالة الرحلة</span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck size={16} strokeWidth={1.5} className="shrink-0 text-accent-primary" />
                  <span>دعم الدفع النقدي وبوابات الدفع الإلكتروني عبر الخادم فقط</span>
                </li>
              </ul>
            </div>

            <Link
              href="/book?mode=FLEXIBLE_TRIP"
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control border border-hairline bg-raised px-5 text-base font-medium text-primary transition-colors duration-fast ease-standard hover:bg-canvas"
            >
              <span>طلب رحلة مرنة الآن</span>
              <DirectionalIcon icon={ArrowRight} directional size={18} />
            </Link>
          </div>
        </section>

        {/* Section 3: Compact Aligned Operational Index */}
        <section
          aria-labelledby="portals-quick-heading"
          data-scroll-reveal
          className="mt-10 border-t border-hairline pt-8 lg:mt-14"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="portals-quick-heading" className="text-lg font-medium text-primary">
              الروابط التشغيلية والبوابات
            </h2>
            <span className="text-sm text-muted">
              وصول مباشر لبوابات الركاب والسائقين والإدارة
            </span>
          </div>
          <nav
            aria-label="الوصول السريع للبوابات"
            className="mt-4 grid grid-cols-1 gap-px overflow-hidden rounded-card border border-hairline bg-hairline sm:grid-cols-2 lg:grid-cols-3"
          >
            {PORTAL_TRACK_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={item.href === '/admin' ? false : undefined}
                className="flex min-h-[60px] items-center justify-between gap-3 bg-card px-4 py-3.5 transition-colors duration-fast ease-standard hover:bg-raised"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-raised text-secondary">
                    <DirectionalIcon icon={item.icon} size={18} />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-primary">{item.label}</div>
                    <div className="truncate text-[0.8125rem] text-secondary">{item.meta}</div>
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

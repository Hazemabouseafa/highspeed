'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TripKind,
  TripStatus,
} from '@smart-fleet/shared';
import {
  ArrowRight,
  Bus,
  CalendarClock,
  CheckCircle2,
  Compass,
  CreditCard,
  LogOut,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Users,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  CAIRO_NILE_CORRIDOR,
  CAIRO_PRESETS,
  CAIRO_RING_CORRIDOR,
  DEFAULT_MAP_VIEWPORT,
  MAP_VIEWBOX_HEIGHT,
  MAP_VIEWBOX_WIDTH,
  projectCoordToCanvas,
} from '@/components/map/map-geometry';
import {
  Bdi,
  Button,
  DirectionalIcon,
  SkeletonBlock,
} from '@/components/primitives';
import { BrandMark } from '@/components/ui';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import {
  fetchPublicRoutes,
  fetchPublicTrips,
  type PublicRouteDto,
  type PublicTripDto,
} from '@/lib/customer-api';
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

const SPACED_ANCHOR_CODES = new Set([
  'RAMSES',
  'MAADI',
  'NASR_CITY',
  'FIFTH_SETTLEMENT',
  'SHEIKH_ZAYED',
]);

interface FleetTierSpec {
  id: 'sedan' | 'microbus' | 'minibus';
  label: string;
  capacitySeats: number;
  serviceFit: string;
  seatingRule: string;
  dispatchPolicy: string;
  paymentSummary: string;
  bookingHref: string;
  ctaLabel: string;
}

const FLEET_TIERS: readonly FleetTierSpec[] = [
  {
    id: 'sedan',
    label: 'سيدان تنفيذية',
    capacitySeats: 4,
    serviceFit: 'مناسبة للرحلات المرنة وحجز المركبة بالكامل داخل القاهرة والجيزة والمطار',
    seatingRule: 'حجز كامل للمركبة أو حتى 4 ركاب بنقطة صعود ووجهة محددة على الخريطة',
    dispatchPolicy: 'تنسيق مباشر من لوحة التشغيل أو قبول فوري من السائق المعيّن',
    paymentSummary: 'نقدي عند الصعود أو دفع إلكتروني قابل للربط والتحقق عبر الخادم',
    bookingHref: '/book?mode=FLEXIBLE_TRIP&bookingType=FULL_VEHICLE',
    ctaLabel: 'احجز رحلة مرنة',
  },
  {
    id: 'microbus',
    label: 'ميكروباص 14 راكب',
    capacitySeats: 14,
    serviceFit: 'العمود الأساسي للخطوط الثابتة اليومية ومحاور العمل والجامعات',
    seatingRule: 'حجز مقعد فردي أو متعدد بمراقبة صارمة للسعة، أو حجز المركبة بالكامل عند فراغها',
    dispatchPolicy: 'تأكيد فوري على الرحلات المجدولة مع متابعة مراحل التحرك والتسليم',
    paymentSummary: 'نقدي عند الصعود أو دفع إلكتروني قابل للربط بفاتورة واضحة بالجنيه',
    bookingHref: '/book?mode=FIXED_ROUTE&bookingType=SEAT',
    ctaLabel: 'احجز مقعد على خط ثابت',
  },
  {
    id: 'minibus',
    label: 'ميني باص 28 راكب',
    capacitySeats: 28,
    serviceFit: 'مخصص لخطوط الجامعات والرحلات الجماعية ذات الكثافة الصباحية العالية',
    seatingRule: 'تخصيص حتى 28 مقعداً بمحطات صعود ونزول مرتبة أو حجز كامل للمجموعات',
    dispatchPolicy: 'إشراف تشغيلي مركزي مع تحديث يدوي ومباشر لحالة التمركز والانطلاق',
    paymentSummary: 'نقدي عند الصعود أو دفع إلكتروني قابل للربط ومعتمد على التسعير الثابت',
    bookingHref: '/trips',
    ctaLabel: 'استعراض مواعيد الخطوط',
  },
] as const;

const DEFAULT_PICKUP_NODE =
  CORRIDOR_NODES.find((node) => node.code === 'MAADI') ?? CORRIDOR_NODES[0]!;
const DEFAULT_DEST_NODE =
  CORRIDOR_NODES.find((node) => node.code === 'FIFTH_SETTLEMENT') ?? CORRIDOR_NODES[1]!;

export function LandingPageClient() {
  const router = useRouter();
  const { user, branding, isAuthenticated, logout, getDefaultRedirectPath } = useAuth();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useLandingMotion(rootRef);

  const [tripKind, setTripKind] = useState<TripKind>(TripKind.FIXED_ROUTE);
  const [pickupId, setPickupId] = useState<string>(DEFAULT_PICKUP_NODE.id);
  const [destinationId, setDestinationId] = useState<string>(DEFAULT_DEST_NODE.id);
  const [bookingType, setBookingType] = useState<BookingType>(BookingType.SEAT);
  const [seatCount, setSeatCount] = useState<number>(1);
  const [activeTierId, setActiveTierId] = useState<FleetTierSpec['id']>('microbus');

  const [routes, setRoutes] = useState<PublicRouteDto[]>([]);
  const [routesTotal, setRoutesTotal] = useState<number>(0);
  const [trips, setTrips] = useState<PublicTripDto[]>([]);
  const [scheduleLoaded, setScheduleLoaded] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function hydrateLiveCatalog() {
      const [routesResult, tripsResult] = await Promise.allSettled([
        fetchPublicRoutes({ limit: 20 }, controller.signal),
        fetchPublicTrips({ limit: 20 }, controller.signal),
      ]);

      if (!active) return;

      if (routesResult.status === 'fulfilled') {
        setRoutes(routesResult.value.items);
        setRoutesTotal(routesResult.value.total);
      } else {
        setRoutes([]);
        setRoutesTotal(0);
      }

      if (tripsResult.status === 'fulfilled') {
        setTrips(tripsResult.value.items);
      } else {
        setTrips([]);
      }

      setScheduleLoaded(true);
    }

    void hydrateLiveCatalog();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const selectedPickupNode = useMemo(
    () => CORRIDOR_NODES.find((node) => node.id === pickupId) ?? DEFAULT_PICKUP_NODE,
    [pickupId],
  );
  const selectedDestNode = useMemo(
    () => CORRIDOR_NODES.find((node) => node.id === destinationId) ?? DEFAULT_DEST_NODE,
    [destinationId],
  );

  const activeTier = useMemo(
    () => FLEET_TIERS.find((tier) => tier.id === activeTierId) ?? FLEET_TIERS[1]!,
    [activeTierId],
  );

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

  const handleTierKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex + 1) % FLEET_TIERS.length;
    } else if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex - 1 + FLEET_TIERS.length) % FLEET_TIERS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = FLEET_TIERS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTier = FLEET_TIERS[nextIndex];
      if (targetTier) {
        setActiveTierId(targetTier.id);
        tabRefs.current[nextIndex]?.focus();
      }
    }
  };

  return (
    <div ref={rootRef} className="min-h-screen bg-canvas text-primary">
      {/* Quiet Editorial Public Header */}
      <header className="border-b border-hairline bg-card">
        <div className="mx-auto flex min-h-[4.5rem] max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <Link
            href="/"
            className="inline-flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-control px-1 text-primary transition-colors duration-fast ease-standard hover:opacity-90"
          >
            {branding.logoUrl ? (
              <Image
                src={branding.logoUrl}
                alt={branding.companyName}
                width={44}
                height={44}
                className="h-11 w-11 shrink-0 rounded-full border border-hairline bg-canvas p-0.5 object-contain shadow-control"
              />
            ) : (
              <BrandMark size="md" priority />
            )}
            <span className="truncate text-base font-semibold text-primary">
              {branding.companyName}
            </span>
          </Link>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <nav aria-label="التنقل الرئيسي" className="flex flex-wrap items-center gap-1">
              <Link
                href="/trips"
                className="inline-flex min-h-[44px] items-center rounded-control px-2.5 text-sm font-medium text-secondary transition-colors duration-fast ease-standard hover:bg-raised hover:text-primary sm:px-3"
              >
                الخطوط الثابتة
              </Link>
              <Link
                href="/book"
                className="inline-flex min-h-[44px] items-center rounded-control px-2.5 text-sm font-medium text-secondary transition-colors duration-fast ease-standard hover:bg-raised hover:text-primary sm:px-3"
              >
                احجز الآن
              </Link>
              <Link
                href="/bookings"
                className="inline-flex min-h-[44px] items-center rounded-control px-2.5 text-sm font-medium text-secondary transition-colors duration-fast ease-standard hover:bg-raised hover:text-primary sm:px-3"
              >
                حجوزاتي
              </Link>
            </nav>

            {isAuthenticated && user ? (
              <div className="flex items-center gap-2">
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
              </div>
            ) : (
              <Link
                href="/login"
                className="inline-flex min-h-[44px] items-center rounded-control border border-hairline bg-card px-3.5 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
              >
                تسجيل الدخول
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* High Speed signature Transit Waypoint Rail */}
      <div className="w-full overflow-hidden bg-accent-primary-subtle">
        <div
          data-motion-progress="high-speed-route"
          className="h-[3px] w-full bg-accent-primary"
        />
      </div>

      <main id="main-content">
        {/* Chapter 1: Above-the-Fold Asymmetric Split Hero */}
        <section
          aria-labelledby="hero-heading"
          className="mx-auto flex min-h-[calc(100svh-4.5rem)] max-w-6xl items-center px-4 py-8 sm:px-6 lg:py-12"
        >
          <div className="grid w-full grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center lg:gap-10">
            {/* Start Column (Right in RTL): Open Typographic Editorial Column */}
            <div data-hero-reveal className="flex min-w-0 flex-col gap-6 lg:col-span-6">
              <div className="flex flex-col gap-4">
                <span className="inline-flex items-center gap-2 text-sm font-medium text-secondary">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 shrink-0 rounded-full bg-accent-primary"
                  />
                  <span>شبكة النقل المنضبط داخل القاهرة الكبرى وخط الجامعات</span>
                </span>

                <h1
                  id="hero-heading"
                  className="font-display text-[clamp(2.1rem,1.4rem+2.3vw,3.35rem)] font-semibold leading-[1.28] text-primary"
                >
                  تنقّل يومي منضبط بين أحياء القاهرة وخط الجامعات
                </h1>

                <p className="max-w-[54ch] text-[1.0625rem] leading-[1.7] text-secondary">
                  احجز مقعدك على الخطوط الثابتة أو اطلب مركبة كاملة لرحلة مرنة عبر{' '}
                  <Bdi>{branding.companyName}</Bdi>، بتسعير واضح بالجنيه المصري (
                  <Bdi ltr>{branding.currency}</Bdi>) وتنسيق مباشر مع الأسطول.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/book"
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control bg-accent-primary px-6 text-base font-medium text-accent-primary-fg shadow-control transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
                >
                  <span>حجز مقعد أو مركبة</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </Link>
                <a
                  href="#fixed-routes-runway"
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-control border border-hairline bg-card px-5 text-base font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
                >
                  <span>جدول الخطوط الثابتة</span>
                </a>
              </div>

              {/* Grounded Bottom Architectural Rule */}
              <dl className="grid grid-cols-3 gap-4 border-t border-hairline pt-5">
                <div className="min-w-0">
                  <dt className="text-[0.8125rem] text-muted">الخطوط المتاحة</dt>
                  <dd className="mt-1 font-mono text-lg font-medium tabular-nums text-primary">
                    {scheduleLoaded ? routesTotal : '—'}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[0.8125rem] text-muted">نظام التشغيل</dt>
                  <dd className="mt-1 text-base font-medium text-primary">تشغيل يدوي ومباشر</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[0.8125rem] text-muted">العملة المعتمدة</dt>
                  <dd className="mt-1 font-mono text-lg font-medium tabular-nums text-primary">
                    <Bdi ltr>{branding.currency}</Bdi>
                  </dd>
                </div>
              </dl>
            </div>

            {/* End Column (Left in RTL): Interactive Quick-Book & Live Cairo Corridor Console */}
            <div
              data-hero-reveal
              className="min-w-0 overflow-hidden rounded-panel border border-hairline bg-card shadow-floating lg:col-span-6"
            >
              {/* Asphalt Graphite Live Corridor Schematic */}
              <div
                data-theme="dark"
                className="border-b border-hairline bg-[#111413] px-4 py-4 text-primary sm:px-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <MapPin size={18} strokeWidth={1.5} className="shrink-0 text-accent-primary" />
                    <span className="truncate text-sm font-medium text-primary">
                      شبكة محاور القاهرة الكبرى
                    </span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[0.8125rem] font-medium text-secondary">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2 w-2 rounded-full bg-accent-primary"
                    />
                    <span>تشغيل مباشر</span>
                  </span>
                </div>

                <svg
                  aria-hidden="true"
                  viewBox={`0 0 ${MAP_VIEWBOX_WIDTH} ${MAP_VIEWBOX_HEIGHT}`}
                  className="mt-3 h-40 w-full rounded-control border border-hairline bg-[#0A0D0C] sm:h-44"
                >
                  <polyline
                    points={RING_POINTS}
                    fill="none"
                    stroke="rgba(236, 237, 235, 0.14)"
                    strokeWidth={3}
                    strokeDasharray="8 6"
                  />
                  <polyline
                    points={NILE_POINTS}
                    fill="none"
                    stroke="rgba(34, 168, 126, 0.22)"
                    strokeWidth={14}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <line
                    data-testid="corridor-active-vector"
                    x1={selectedPickupNode.point.x}
                    y1={selectedPickupNode.point.y}
                    x2={selectedDestNode.point.x}
                    y2={selectedDestNode.point.y}
                    stroke="#22A87E"
                    strokeWidth={3.5}
                    strokeLinecap="round"
                  />
                  {CORRIDOR_NODES.map((node) => {
                    const isPickup = node.id === selectedPickupNode.id;
                    const isDest = node.id === selectedDestNode.id;
                    const showLabel =
                      isPickup || isDest || SPACED_ANCHOR_CODES.has(node.code);

                    return (
                      <g
                        key={node.id}
                        data-corridor-node={node.id}
                        data-corridor-role={isPickup ? 'pickup' : isDest ? 'destination' : 'hub'}
                      >
                        {isPickup || isDest ? (
                          <circle
                            cx={node.point.x}
                            cy={node.point.y}
                            r={13}
                            fill="none"
                            stroke={isPickup ? '#22A87E' : '#F59E0B'}
                            strokeOpacity={0.5}
                            strokeWidth={2}
                          />
                        ) : null}
                        <circle
                          cx={node.point.x}
                          cy={node.point.y}
                          r={isPickup || isDest ? 7.5 : 4.5}
                          fill={isPickup ? '#22A87E' : isDest ? '#F59E0B' : '#8F9994'}
                          stroke="#111413"
                          strokeWidth={2}
                        />
                        {showLabel ? (
                          <text
                            x={node.point.x}
                            y={isDest && isPickup ? node.point.y - 16 : node.point.y - 14}
                            textAnchor="middle"
                            fontSize={12}
                            fontWeight={isPickup || isDest ? 600 : 400}
                            fill={isPickup || isDest ? '#ECEDEB' : '#A2ACA7'}
                          >
                            {node.nameAr}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                </svg>

                <div
                  data-corridor-pickup={selectedPickupNode.id}
                  data-corridor-destination={selectedDestNode.id}
                  className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-secondary"
                >
                  <span>
                    المسار المختار:{' '}
                    <strong className="font-medium text-primary">
                      <Bdi>{selectedPickupNode.nameAr}</Bdi>
                    </strong>{' '}
                    ←{' '}
                    <strong className="font-medium text-primary">
                      <Bdi>{selectedDestNode.nameAr}</Bdi>
                    </strong>
                  </span>
                  <Bdi mono ltr className="text-[12px] text-muted">
                    {selectedPickupNode.code} → {selectedDestNode.code}
                  </Bdi>
                </div>
              </div>

              <div className="p-5 sm:p-6">
                <h2
                  id="quick-search-heading"
                  className="text-xl font-medium leading-[1.35] text-primary"
                >
                  بحث وحجز سريع
                </h2>
                <p className="mt-1 text-sm text-secondary">
                  حدّد نمط الرحلة والمحاور للانتقال مباشرة إلى الخيارات المتاحة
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
                          {CORRIDOR_NODES.map((preset) => (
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
                          {CORRIDOR_NODES.map((preset) => (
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
                        <label
                          htmlFor="landing-seat-count"
                          className="text-sm font-medium text-primary"
                        >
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
            </div>
          </div>
        </section>

        {/* Chapter 2: Live Hydrated Fixed Routes Timetable Runway (Dark Graphite Chapter) */}
        <section
          id="fixed-routes-runway"
          aria-labelledby="timetable-runway-heading"
          data-theme="dark"
          data-scroll-reveal
          className="border-y border-hairline bg-[#111413] py-12 text-primary lg:py-16"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
              <div>
                <h2
                  id="timetable-runway-heading"
                  className="font-display text-2xl font-semibold leading-[1.32] text-primary sm:text-3xl"
                >
                  جدول رحلات الخطوط الثابتة
                </h2>
                <p className="mt-2 max-w-[58ch] text-sm leading-[1.7] text-secondary">
                  الرحلات المجدولة والمفعّلة مباشرة من قاعدة التشغيل بتوقيت القاهرة (
                  <Bdi ltr>{branding.timezone}</Bdi>)
                </p>
              </div>

              <Link
                href="/trips"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-control border border-hairline bg-card px-4 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-raised"
              >
                <span>عرض كل الرحلات</span>
                <DirectionalIcon icon={ArrowRight} directional size={16} />
              </Link>
            </div>

            {!scheduleLoaded ? (
              <div className="mt-6 flex flex-col gap-3">
                <SkeletonBlock variant="row" label="جارٍ تحميل مواعيد الخطوط" />
                <SkeletonBlock variant="row" label="جارٍ تحميل الرحلات المتاحة" />
              </div>
            ) : trips.length > 0 ? (
              <ul className="mt-6 divide-y divide-hairline overflow-hidden rounded-card-lg border border-hairline bg-card">
                {trips.map((trip) => {
                  const routeTitle =
                    trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`;
                  const cairoDeparture = formatCairoDateTime(trip.scheduledDepartureAt, 'ar-EG', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const bookHref = trip.routeId
                    ? `/book?mode=FIXED_ROUTE&routeId=${encodeURIComponent(trip.routeId)}&tripId=${encodeURIComponent(trip.id)}`
                    : `/book?mode=FIXED_ROUTE&tripId=${encodeURIComponent(trip.id)}`;
                  const isBookable =
                    trip.availableSeats > 0 &&
                    trip.status !== TripStatus.IN_PROGRESS &&
                    trip.status !== TripStatus.COMPLETED &&
                    trip.status !== TripStatus.CANCELLED &&
                    (trip.allowSeatBooking || trip.allowFullVehicleBooking);

                  return (
                    <li
                      key={trip.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors duration-fast ease-standard hover:bg-raised"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {trip.route?.code ? (
                            <Bdi
                              mono
                              ltr
                              className="rounded-tag border border-hairline bg-raised px-2 py-0.5 text-[12px] text-secondary"
                            >
                              {trip.route.code}
                            </Bdi>
                          ) : null}
                          <span className="text-[13px] text-secondary">
                            <Bdi>{trip.originNameAr}</Bdi> ← <Bdi>{trip.destinationNameAr}</Bdi>
                          </span>
                        </div>
                        <div className="mt-1.5 text-base font-medium text-primary">
                          {routeTitle}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                        <div className="flex items-center gap-1.5 text-sm text-secondary">
                          <DirectionalIcon icon={CalendarClock} size={16} />
                          <Bdi mono ltr className="font-medium text-primary">
                            {cairoDeparture}
                          </Bdi>
                        </div>

                        <div className="flex items-center gap-1.5 text-sm text-secondary tabular-nums">
                          <DirectionalIcon icon={Users} size={16} />
                          <span>
                            {trip.availableSeats > 0
                              ? `متاح ${trip.availableSeats} من ${trip.totalSeatCapacity}`
                              : 'مكتملة المقاعد'}
                          </span>
                        </div>

                        <div className="font-mono text-base font-medium tabular-nums text-primary">
                          <Bdi mono>{formatEgpCurrency(trip.seatPrice, 'ar-EG')}</Bdi>
                        </div>

                        {isBookable ? (
                          <Link
                            href={bookHref}
                            aria-label={`احجز رحلة ${routeTitle} موعد ${cairoDeparture}`}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
                          >
                            احجز
                          </Link>
                        ) : (
                          <span className="inline-flex min-h-[44px] items-center justify-center rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-muted">
                            غير متاح للحجز
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="mt-6 rounded-card-lg border border-hairline bg-card p-6 sm:p-8">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="max-w-[56ch]">
                    <div className="flex items-center gap-2 text-sm font-medium text-accent-primary">
                      <DirectionalIcon icon={CalendarClock} size={18} />
                      <span>جدولة الخطوط الثابتة</span>
                    </div>
                    <h3 className="mt-2 text-lg font-medium text-primary">
                      تتم جدولة مواعيد الخطوط حاليًا من لوحة التشغيل
                    </h3>
                    <p className="mt-1.5 text-sm leading-[1.65] text-secondary">
                      لم تُطرح مواعيد انطلاق ثابتة متاحة للحجز الفوري في هذه اللحظة، ويمكنك إرسال
                      طلب رحلة مرنة الآن وسيتولى فريق التشغيل تنسيقه وتأكيد الموعد.
                    </p>
                  </div>

                  <Link
                    href="/book?mode=FLEXIBLE_TRIP"
                    className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
                  >
                    <span>طلب رحلة مرنة الآن</span>
                    <DirectionalIcon icon={ArrowRight} directional size={18} />
                  </Link>
                </div>

                {routes.length > 0 ? (
                  <div className="mt-6 border-t border-hairline pt-5">
                    <div className="text-[13px] font-medium text-muted">
                      الخطوط المعرّفة في المنصة
                    </div>
                    <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {routes.map((route) => (
                        <li
                          key={route.id}
                          className="flex items-center justify-between gap-3 rounded-control border border-hairline bg-raised px-3.5 py-2.5 text-sm"
                        >
                          <span className="min-w-0 truncate font-medium text-primary">
                            {route.nameAr}
                          </span>
                          <Bdi mono className="shrink-0 text-[13px] text-secondary">
                            {formatEgpCurrency(route.seatPrice, 'ar-EG')}
                          </Bdi>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {/* Chapter 3: Asymmetric Operating Models & Fleet Tier Showcase */}
        <section
          aria-labelledby="operations-model-heading"
          data-scroll-reveal
          className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16"
        >
          {/* Asymmetric Contrast Split */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="flex min-w-0 flex-col justify-between gap-6 rounded-card-lg border border-hairline bg-card p-6 shadow-card lg:col-span-7">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium text-accent-primary">
                  <DirectionalIcon icon={Bus} size={18} />
                  <span>التشغيل المجدول</span>
                </div>
                <h2
                  id="operations-model-heading"
                  className="mt-2 font-display text-xl font-semibold leading-[1.35] text-primary sm:text-2xl"
                >
                  الخطوط الثابتة وخط الجامعات
                </h2>
                <p className="mt-2 max-w-[54ch] text-sm leading-[1.7] text-secondary">
                  مسارات يومية بمحطات ركوب ونزول مرتبة ومواعيد انطلاق مجدولة بتوقيت القاهرة، مع
                  تأكيد فوري للمقاعد عند توفر السعة وأسعار محددة مسبقاً.
                </p>
                <ul className="mt-5 flex flex-col gap-2.5 text-sm text-secondary">
                  <li className="flex items-center gap-2.5">
                    <DirectionalIcon icon={CheckCircle2} size={18} className="text-accent-primary" />
                    <span>تأكيد مباشر لحجز المقعد أو المركبة بالكامل ضمن السعة المتاحة</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <DirectionalIcon icon={CheckCircle2} size={18} className="text-accent-primary" />
                    <span>اختيار محطة الركوب ومحطة النزول حسب ترتيب المسار الفعلي</span>
                  </li>
                </ul>
              </div>

              <div>
                <Link
                  href="/trips"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-control border border-hairline bg-raised px-4 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-card"
                >
                  <span>استعراض الخطوط الثابتة</span>
                  <DirectionalIcon icon={ArrowRight} directional size={16} />
                </Link>
              </div>
            </div>

            <div className="flex min-w-0 flex-col justify-between gap-6 rounded-card-lg border border-hairline bg-raised p-6 lg:col-span-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium text-accent-signal">
                  <DirectionalIcon icon={Compass} size={18} />
                  <span>الطلب المرن من الباب للباب</span>
                </div>
                <h3 className="mt-2 font-display text-xl font-semibold leading-[1.35] text-primary">
                  الرحلات المرنة وحجز المركبة بالكامل
                </h3>
                <p className="mt-2 text-sm leading-[1.7] text-secondary">
                  حدّد نقطة الانطلاق والوجهة داخل القاهرة الكبرى على الخريطة أو من نقاط المحاور،
                  مع مراجعة وإسناد مباشر من غرفة التشغيل أو السائق دون أي حجز مزدوج.
                </p>
                <ul className="mt-5 flex flex-col gap-2.5 text-sm text-secondary">
                  <li className="flex items-center gap-2.5">
                    <DirectionalIcon icon={ShieldCheck} size={18} className="text-accent-primary" />
                    <span>فصل واضح بين حالة الحجز وحالة السداد وحالة تنفيذ الرحلة</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <DirectionalIcon icon={CreditCard} size={18} className="text-accent-primary" />
                    <span>دعم الدفع النقدي وبوابات الدفع الإلكتروني المتصلة بالخادم</span>
                  </li>
                </ul>
              </div>

              <div>
                <Link
                  href="/book?mode=FLEXIBLE_TRIP"
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-accent-primary px-5 text-base font-medium text-accent-primary-fg transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
                >
                  <span>طلب رحلة مرنة</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </Link>
              </div>
            </div>
          </div>

          {/* Interactive Fleet Tier Showcase */}
          <div className="mt-8 rounded-card-lg border border-hairline bg-card p-6 shadow-card">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-primary">فئات الأسطول ونظام السداد</h3>
                <p className="mt-1 text-sm text-secondary">
                  اختر فئة المركبة لمراجعة سعة المقاعد وقواعد الحجز وخيارات الدفع
                </p>
              </div>
              <span className="font-mono text-[13px] text-muted tabular-nums">
                {FLEET_TIERS.length} فئات تشغيلية
              </span>
            </div>

            <div
              role="tablist"
              aria-label="فئات الأسطول"
              className="mt-5 flex overflow-x-auto border-b border-hairline"
            >
              {FLEET_TIERS.map((tier, index) => {
                const isSelected = tier.id === activeTier.id;
                return (
                  <button
                    key={tier.id}
                    ref={(el) => {
                      tabRefs.current[index] = el;
                    }}
                    id={`fleet-tab-${tier.id}`}
                    type="button"
                    role="tab"
                    tabIndex={isSelected ? 0 : -1}
                    aria-selected={isSelected}
                    onClick={() => setActiveTierId(tier.id)}
                    onKeyDown={(e) => handleTierKeyDown(e, index)}
                    className={cn(
                      'relative inline-flex min-h-[44px] shrink-0 items-center px-4 text-sm font-medium transition-colors duration-fast ease-standard',
                      isSelected
                        ? 'border-b-2 border-accent-primary text-accent-primary'
                        : 'border-b-2 border-transparent text-secondary hover:text-primary',
                    )}
                  >
                    {tier.label}
                  </button>
                );
              })}
            </div>

            <div
              role="tabpanel"
              aria-labelledby={`fleet-tab-${activeTier.id}`}
              className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center"
            >
              <div className="flex flex-col gap-3 lg:col-span-8">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-lg font-semibold text-primary">{activeTier.label}</span>
                  <span className="rounded-tag border border-hairline bg-raised px-2.5 py-0.5 font-mono text-[13px] font-medium tabular-nums text-primary">
                    {activeTier.capacitySeats} مقاعد
                  </span>
                </div>
                <p className="text-sm leading-[1.65] text-secondary">{activeTier.serviceFit}</p>

                <dl className="mt-2 grid grid-cols-1 gap-3 border-t border-hairline pt-4 sm:grid-cols-3">
                  <div>
                    <dt className="text-[13px] font-medium text-muted">قواعد المقاعد</dt>
                    <dd className="mt-1 text-sm text-primary">{activeTier.seatingRule}</dd>
                  </div>
                  <div>
                    <dt className="text-[13px] font-medium text-muted">الإسناد والتشغيل</dt>
                    <dd className="mt-1 text-sm text-primary">{activeTier.dispatchPolicy}</dd>
                  </div>
                  <div>
                    <dt className="text-[13px] font-medium text-muted">خيارات السداد</dt>
                    <dd className="mt-1 text-sm text-primary">{activeTier.paymentSummary}</dd>
                  </div>
                </dl>
              </div>

              <div className="flex flex-col gap-2 rounded-card border border-hairline bg-raised p-4 lg:col-span-4">
                <span className="text-[13px] text-secondary">
                  حجز فوري وفق التوفر الفعلي والتسعير بالجنيه المصري (<Bdi ltr>{branding.currency}</Bdi>)
                </span>
                <Link
                  href={activeTier.bookingHref}
                  className="mt-1 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-control bg-accent-primary px-4 text-sm font-medium text-accent-primary-fg transition-colors duration-fast ease-standard hover:bg-accent-primary-hover"
                >
                  <span>{activeTier.ctaLabel}</span>
                  <DirectionalIcon icon={ArrowRight} directional size={16} />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Chapter 4: Quiet Architectural Waypoint Footer */}
      <footer className="border-t border-hairline bg-card py-10 text-sm text-secondary">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-4 sm:px-6 md:grid-cols-12">
          <div className="flex flex-col gap-3 md:col-span-5">
            <div className="flex items-center gap-2.5">
              <BrandMark size="sm" />
              <span className="text-base font-semibold text-primary">{branding.companyName}</span>
            </div>
            <p className="max-w-[44ch] text-sm leading-[1.65] text-secondary">
              منصة حجز وتشغيل الخطوط الثابتة والرحلات المرنة داخل القاهرة الكبرى بتوقيت{' '}
              <Bdi ltr>{branding.timezone}</Bdi> وعملة <Bdi ltr>{branding.currency}</Bdi>.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-[13px]">
              {branding.contactPhone ? (
                <a
                  href={`tel:${branding.contactPhone}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-secondary transition-colors duration-fast ease-standard hover:text-primary"
                >
                  <DirectionalIcon icon={Phone} size={16} />
                  <Bdi ltr mono>
                    {branding.contactPhone}
                  </Bdi>
                </a>
              ) : null}
              {branding.contactEmail ? (
                <a
                  href={`mailto:${branding.contactEmail}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-secondary transition-colors duration-fast ease-standard hover:text-primary"
                >
                  <DirectionalIcon icon={Mail} size={16} />
                  <Bdi ltr>{branding.contactEmail}</Bdi>
                </a>
              ) : null}
              {branding.supportWhatsapp &&
              branding.supportWhatsapp !== branding.contactPhone ? (
                <span className="inline-flex min-h-[44px] items-center gap-1.5 text-secondary">
                  <span>واتساب الدعم:</span>
                  <Bdi ltr mono>
                    {branding.supportWhatsapp}
                  </Bdi>
                </span>
              ) : null}
            </div>
          </div>

          <nav aria-label="روابط الركاب" className="flex flex-col gap-1 md:col-span-4">
            <span className="mb-1 text-[13px] font-medium text-muted">خدمات الركاب</span>
            <Link
              href="/book"
              className="inline-flex min-h-[44px] items-center text-secondary transition-colors duration-fast ease-standard hover:text-primary"
            >
              حجز رحلة جديدة
            </Link>
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center text-secondary transition-colors duration-fast ease-standard hover:text-primary"
            >
              الخطوط الثابتة
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center text-secondary transition-colors duration-fast ease-standard hover:text-primary"
            >
              حجوزاتي وطلباتي
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center text-secondary transition-colors duration-fast ease-standard hover:text-primary"
            >
              تسجيل الدخول
            </Link>
          </nav>

          <nav aria-label="بوابات التشغيل" className="flex flex-col gap-1 md:col-span-3">
            <span className="mb-1 text-[13px] font-medium text-muted">فريق التشغيل</span>
            <Link
              href="/driver"
              className="inline-flex min-h-[44px] items-center text-[13px] text-muted transition-colors duration-fast ease-standard hover:text-primary"
            >
              بوابة السائق
            </Link>
            <Link
              href="/login?redirect=%2Fadmin"
              prefetch={false}
              className="inline-flex min-h-[44px] items-center text-[13px] text-muted transition-colors duration-fast ease-standard hover:text-primary"
            >
              دخول الإدارة
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

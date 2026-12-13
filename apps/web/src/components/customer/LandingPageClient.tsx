'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  TripKind,
  TripStatus,
} from '@smart-fleet/shared';
import {
  ArrowLeftRight,
  ArrowRight,
  Bus,
  CalendarClock,
  Clock,
  CreditCard,
  Headphones,
  Home,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Ticket,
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
  summary: string;
  bookingType: BookingType;
}

const FLEET_TIERS: readonly FleetTierSpec[] = [
  {
    id: 'sedan',
    label: 'سيدان 4 مقاعد',
    capacitySeats: 4,
    summary: 'حجز العربية بالكامل للتنقلات الخاصة والسريعة داخل القاهرة والجيزة.',
    bookingType: BookingType.FULL_VEHICLE,
  },
  {
    id: 'microbus',
    label: 'ميكروباص 14 راكب',
    capacitySeats: 14,
    summary: 'حجز مقعد واحد أو عدة مقاعد بمواعيد ثابتة على خطوط القاهرة والجامعات.',
    bookingType: BookingType.SEAT,
  },
  {
    id: 'minibus',
    label: 'ميني باص 28 راكب',
    capacitySeats: 28,
    summary: 'حجز مقاعد أو المركبة بالكامل للمجموعات والخطوط الرئيسية.',
    bookingType: BookingType.FULL_VEHICLE,
  },
];

const HERO_PILLARS = [
  { label: 'حجز سريع في دقائق', icon: Clock },
  { label: 'تغطية واسعة للمحافظات', icon: MapPin },
  { label: 'دعم متواصل', icon: Headphones },
  { label: 'رحلات آمنة', icon: ShieldCheck },
] as const;

const SYSTEM_CAPABILITIES = [
  { label: 'حجز موثوق ومنع التعارض', icon: ShieldCheck },
  { label: 'تتبع الأسطول يدويًا أو GPS', icon: MapPin },
  { label: 'دفع نقدي وإلكتروني', icon: CreditCard },
  { label: 'أمان وصلاحيات', icon: Lock },
  { label: 'رحلات يومية منتظمة', icon: Bus },
] as const;

const DEFAULT_PICKUP_NODE =
  CORRIDOR_NODES.find((node) => node.code === 'MAADI') ?? CORRIDOR_NODES[0]!;
const DEFAULT_DEST_NODE =
  CORRIDOR_NODES.find((node) => node.code === 'FIFTH_SETTLEMENT') ?? CORRIDOR_NODES[1]!;

function getCairoTodayDateString(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function LandingPageClient() {
  const router = useRouter();
  const { user, isAuthenticated, branding, logout, getDefaultRedirectPath } = useAuth();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);

  useLandingMotion(rootRef);

  const todayCairo = useMemo(() => getCairoTodayDateString(), []);

  const [pickupId, setPickupId] = useState<string>(DEFAULT_PICKUP_NODE.id);
  const [destinationId, setDestinationId] = useState<string>(DEFAULT_DEST_NODE.id);
  const [travelDate, setTravelDate] = useState<string>(todayCairo);
  const [bookingType, setBookingType] = useState<BookingType>(BookingType.SEAT);
  const [seatCount, setSeatCount] = useState<number>(1);
  const [activeTierId, setActiveTierId] = useState<FleetTierSpec['id']>('microbus');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [routes, setRoutes] = useState<PublicRouteDto[]>([]);
  const [trips, setTrips] = useState<PublicTripDto[]>([]);
  const [scheduleLoaded, setScheduleLoaded] = useState<boolean>(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        hamburgerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function hydrateCatalog() {
      const [routesRes, tripsRes] = await Promise.allSettled([
        fetchPublicRoutes({ limit: 12 }, controller.signal),
        fetchPublicTrips({ limit: 12 }, controller.signal),
      ]);

      if (!active) return;

      setRoutes(routesRes.status === 'fulfilled' ? routesRes.value.items : []);
      setTrips(tripsRes.status === 'fulfilled' ? tripsRes.value.items : []);
      setScheduleLoaded(true);
    }

    void hydrateCatalog();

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

  const handleSwapEndpoints = () => {
    setPickupId(destinationId);
    setDestinationId(pickupId);
  };

  const handleQuickSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const params = new URLSearchParams({
      mode: TripKind.FIXED_ROUTE,
      pickupId,
      destinationId,
      bookingType,
    });
    if (travelDate) {
      params.set('date', travelDate);
    }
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
    <div ref={rootRef} className="min-h-screen bg-[#F8FAFC] text-[#0B1F3A]">
      {/* Sticky High-Contrast Navy Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B1F3A]/95 text-white backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-control px-1 text-white hover:opacity-90"
          >
            {branding.logoUrl ? (
              <Image
                src={branding.logoUrl}
                alt={branding.companyName}
                width={40}
                height={40}
                className="h-10 w-10 shrink-0 rounded-full border border-white/20 bg-white p-0.5 object-contain"
              />
            ) : (
              <BrandMark size="md" surface="graphite" priority />
            )}
            <span className="truncate font-display text-lg font-semibold text-white">
              {branding.companyName}
            </span>
          </Link>

          <nav aria-label="التنقل الرئيسي" className="hidden items-center gap-1 md:flex">
            <Link
              href="/"
              aria-current="page"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-white underline decoration-[#EA580C] decoration-2 underline-offset-8"
            >
              الرئيسية
            </Link>
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              الرحلات
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              حجوزاتي
            </Link>
            <a
              href="#about-company"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              عن الشركة
            </a>
            <a
              href="#contact-footer"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-medium text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              تواصل معنا
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 md:flex">
              <Link
                href="/book"
                className="inline-flex min-h-[44px] items-center rounded-control bg-[#EA580C] px-4 text-sm font-semibold text-white hover:bg-[#C2410C]"
              >
                حجز رحلة
              </Link>
              {isAuthenticated && user ? (
                <>
                  <Link
                    href={getDefaultRedirectPath(user.primaryRole)}
                    className="inline-flex min-h-[44px] items-center rounded-control border border-white/25 bg-white/10 px-3 text-sm font-medium text-white hover:bg-white/20"
                  >
                    <Bdi>{user.fullName}</Bdi>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-white hover:bg-white/10"
                    onClick={() => {
                      void logout();
                    }}
                  >
                    <DirectionalIcon icon={LogOut} directional size={18} />
                    <span>خروج</span>
                  </Button>
                </>
              ) : (
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center rounded-control border border-white/25 bg-white/5 px-4 text-sm font-semibold text-white hover:bg-white/15"
                >
                  تسجيل الدخول
                </Link>
              )}
            </div>

            <button
              ref={hamburgerRef}
              type="button"
              aria-expanded={mobileMenuOpen}
              aria-controls="landing-mobile-overlay"
              aria-label={mobileMenuOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="inline-flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-[5px] rounded-control p-2 text-white md:hidden"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'block h-[2px] w-6 rounded-full bg-white motion-safe:transition-transform duration-300 ease-standard',
                  mobileMenuOpen ? 'translate-y-[7px] rotate-45' : '',
                )}
              />
              <span
                aria-hidden="true"
                className={cn(
                  'block h-[2px] w-6 rounded-full bg-white transition-opacity duration-300 ease-standard',
                  mobileMenuOpen ? 'opacity-0' : 'opacity-100',
                )}
              />
              <span
                aria-hidden="true"
                className={cn(
                  'block h-[2px] w-6 rounded-full bg-white motion-safe:transition-transform duration-300 ease-standard',
                  mobileMenuOpen ? '-translate-y-[7px] -rotate-45' : '',
                )}
              />
            </button>
          </div>
        </div>
        <div
          aria-hidden="true"
          data-motion-progress="high-speed-route"
          className="h-[2px] w-full scale-x-0 bg-[#EA580C]"
        />
      </header>

      {/* Mobile Full-Screen Drawer */}
      <div
        id="landing-mobile-overlay"
        data-open={mobileMenuOpen ? 'true' : 'false'}
        aria-hidden={!mobileMenuOpen}
        className={cn(
          'fixed inset-0 z-20 flex flex-col items-start justify-center gap-5 bg-[#0B1F3A] px-8 transition-opacity duration-200 md:hidden',
          mobileMenuOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none invisible opacity-0',
        )}
      >
        <nav aria-label="قائمة الهاتف" className="flex w-full flex-col items-start gap-4">
          <Link
            href="/trips"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center text-2xl font-medium text-white hover:text-[#38BDF8]"
          >
            الرحلات
          </Link>
          <Link
            href="/book"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center text-2xl font-medium text-white hover:text-[#38BDF8]"
          >
            احجز الآن
          </Link>
          <Link
            href="/bookings"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center text-2xl font-medium text-white hover:text-[#38BDF8]"
          >
            حجوزاتي
          </Link>
          {isAuthenticated && user ? (
            <Link
              href={getDefaultRedirectPath(user.primaryRole)}
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-[48px] items-center text-xl font-medium text-[#38BDF8] underline"
            >
              <Bdi>{user.fullName}</Bdi>
            </Link>
          ) : (
            <Link
              href="/login"
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-[48px] items-center text-2xl font-medium text-[#FB923C] underline"
            >
              تسجيل الدخول
            </Link>
          )}
        </nav>
      </div>

      <main id="main-content">
        {/* SECTION 1 — Scenic Navy Dusk Hero + Clean 4 Pillars */}
        <section
          aria-labelledby="landing-hero-title"
          className="relative bg-[#0B1F3A] text-white"
        >
          {/* Bounded atmospheric fleet highway background */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <Image
              src="/hero-fleet.jpg"
              alt=""
              fill
              priority
              sizes="100vw"
              className="object-cover object-[22%_center] sm:object-left"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(270deg, rgba(6, 14, 27, 0.94) 0%, rgba(11, 31, 58, 0.80) 45%, rgba(11, 31, 58, 0.25) 100%)',
              }}
            />
            <div
              className="absolute inset-x-0 bottom-0 h-28"
              style={{
                background:
                  'linear-gradient(to top, rgba(6, 14, 27, 0.92) 0%, rgba(6, 14, 27, 0) 100%)',
              }}
            />
          </div>

          <div className="relative z-10 mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 md:pb-24 md:pt-12">
            <div data-hero-reveal className="max-w-xl space-y-4">
              <p className="text-sm font-semibold text-[#38BDF8]">
                {branding.companyName}
              </p>
              <h1
                id="landing-hero-title"
                className="font-display text-[clamp(1.75rem,1.2rem+2.5vw,3rem)] font-semibold leading-[1.3] text-white"
              >
                توصّل إلى وجهتك
              </h1>
              <p className="text-base leading-[1.6] text-[#E2E8F0]">
                احجز رحلتك بسهولة بين محافظات مصر بمقاعد مريحة وأسعار مناسبة.
              </p>
              <div className="pt-1">
                <Link
                  href="/book"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-control bg-[#EA580C] px-6 text-base font-semibold text-white shadow-floating hover:bg-[#C2410C]"
                >
                  <span>احجز رحلتك الآن</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </Link>
              </div>
            </div>

            {/* 4 Clean Hero Value Pillars above Search Bar */}
            <div className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {HERO_PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.label}
                    className="flex items-center gap-2.5 rounded-card border border-white/15 bg-[#071426]/85 px-3.5 py-2.5 text-sm font-medium text-white"
                  >
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-[#1653A8]/60 text-[#38BDF8]">
                      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <span className="truncate">{pillar.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* FLOATING OVERLAPPING WHITE BOOKING BAR */}
        <div className="relative z-20 mx-auto -mt-10 max-w-6xl px-4 sm:px-6">
          <section
            aria-label="البحث السريع عن رحلة"
            className="rounded-panel border border-[#0B1F3A]/12 bg-white shadow-floating"
          >
            <search className="block">
              <form onSubmit={handleQuickSearch}>
                {/* Mode Selector Header Strip */}
                <fieldset className="flex flex-wrap items-center gap-2 border-b border-[#0B1F3A]/10 bg-[#EFF4FA]/70 px-4 py-3 sm:px-5">
                  <legend className="sr-only">نوع الحجز</legend>
                  <label
                    className={cn(
                      'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border px-4 text-sm font-semibold transition-colors duration-fast ease-standard',
                      bookingType === BookingType.SEAT
                        ? 'border-[#1653A8] bg-[#1653A8] text-white'
                        : 'border-[#0B1F3A]/15 bg-white text-[#0B1F3A] hover:border-[#1653A8]',
                    )}
                  >
                    <input
                      type="radio"
                      name="landing-booking-type"
                      value={BookingType.SEAT}
                      checked={bookingType === BookingType.SEAT}
                      onChange={() => setBookingType(BookingType.SEAT)}
                      className="sr-only"
                    />
                    <Ticket size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>حجز مقعد</span>
                  </label>

                  <label
                    className={cn(
                      'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border px-4 text-sm font-semibold transition-colors duration-fast ease-standard',
                      bookingType === BookingType.FULL_VEHICLE
                        ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                        : 'border-[#0B1F3A]/15 bg-white text-[#0B1F3A] hover:border-[#0B1F3A]',
                    )}
                  >
                    <input
                      type="radio"
                      name="landing-booking-type"
                      value={BookingType.FULL_VEHICLE}
                      checked={bookingType === BookingType.FULL_VEHICLE}
                      onChange={() => setBookingType(BookingType.FULL_VEHICLE)}
                      className="sr-only"
                    />
                    <Users size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>العربية بالكامل</span>
                  </label>
                </fieldset>

                {/* Horizontal Search Bar Fields */}
                <div className="grid grid-cols-1 gap-3 p-4 sm:p-5 lg:grid-cols-12 lg:items-end">
                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-3">
                    <label htmlFor="landing-pickup" className="text-sm font-semibold text-[#0B1F3A]">
                      من
                    </label>
                    <select
                      id="landing-pickup"
                      value={pickupId}
                      onChange={(event) => setPickupId(event.target.value)}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm font-medium text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                    >
                      {CORRIDOR_NODES.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end justify-center lg:col-span-1">
                    <button
                      type="button"
                      onClick={handleSwapEndpoints}
                      aria-label="تبديل محطة الانطلاق والوجهة"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-input border border-[#0B1F3A]/15 bg-[#EFF4FA] text-[#1653A8] hover:bg-[#DBEAFE]"
                    >
                      <ArrowLeftRight size={17} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-3">
                    <label htmlFor="landing-destination" className="text-sm font-semibold text-[#0B1F3A]">
                      إلى
                    </label>
                    <select
                      id="landing-destination"
                      value={destinationId}
                      onChange={(event) => setDestinationId(event.target.value)}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm font-medium text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                    >
                      {CORRIDOR_NODES.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-2">
                    <label htmlFor="landing-travel-date" className="text-sm font-semibold text-[#0B1F3A]">
                      تاريخ السفر
                    </label>
                    <input
                      id="landing-travel-date"
                      type="date"
                      min={todayCairo}
                      value={travelDate}
                      onChange={(event) => setTravelDate(event.target.value)}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 font-mono text-sm text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                    />
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-1">
                    <label htmlFor="landing-seat-count" className="text-sm font-semibold text-[#0B1F3A]">
                      عدد المقاعد
                    </label>
                    <input
                      id="landing-seat-count"
                      type="number"
                      min={1}
                      max={14}
                      disabled={bookingType === BookingType.FULL_VEHICLE}
                      value={seatCount}
                      onChange={(event) => {
                        const nextVal = Number(event.target.value);
                        setSeatCount(Number.isFinite(nextVal) ? Math.max(1, Math.min(14, nextVal)) : 1);
                      }}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 font-mono text-sm tabular-nums text-[#0B1F3A] disabled:opacity-50"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <Button
                      type="submit"
                      size="lg"
                      className="w-full bg-[#EA580C] text-white hover:bg-[#C2410C]"
                    >
                      <Search size={17} strokeWidth={1.75} aria-hidden="true" />
                      <span>ابحث واحجز الآن</span>
                    </Button>
                  </div>
                </div>
              </form>
            </search>
          </section>
        </div>

        {/* SECTION 2 — Live Schedule + Interactive Corridor Map */}
        <section className="mx-auto grid max-w-6xl items-start gap-6 px-4 py-8 sm:px-6 sm:py-10 lg:grid-cols-12">
          {/* Today's Available Trips */}
          <section
            id="fixed-routes-runway"
            aria-labelledby="fixed-routes-heading"
            className="rounded-panel border border-[#0B1F3A]/12 bg-white p-4 shadow-card sm:p-5 lg:col-span-7"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="fixed-routes-heading" className="text-base font-semibold text-[#0B1F3A]">
                المواعيد المتاحة اليوم
              </h2>
              <Link
                href="/trips"
                className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-[#1653A8] hover:underline"
              >
                <span>عرض الكل</span>
                <DirectionalIcon icon={ArrowRight} directional size={15} />
              </Link>
            </div>

            {!scheduleLoaded ? (
              <div className="space-y-2" aria-busy="true" aria-label="جارٍ التحميل">
                <SkeletonBlock className="h-14 w-full" />
                <SkeletonBlock className="h-14 w-full" />
              </div>
            ) : trips.length > 0 ? (
              <div className="flex flex-col gap-2.5">
                {trips.slice(0, 4).map((trip) => {
                  const isOpenForBooking =
                    trip.availableSeats > 0 &&
                    (trip.status === TripStatus.SCHEDULED ||
                      trip.status === TripStatus.ACCEPTING_REQUESTS ||
                      trip.status === TripStatus.DRIVER_ASSIGNED ||
                      trip.status === TripStatus.READY);

                  return (
                    <article
                      key={trip.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[#0B1F3A]/10 bg-[#F8FAFC] p-3"
                    >
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#0B1F3A]">
                          <Bdi>{trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`}</Bdi>
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-[13px] text-[#475569]">
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock size={14} strokeWidth={1.5} aria-hidden="true" />
                            <Bdi ltr mono className="tabular-nums">
                              {formatCairoDateTime(trip.scheduledDepartureAt)}
                            </Bdi>
                          </span>
                          <Bdi mono ltr className="font-semibold text-[#1653A8] tabular-nums">
                            {formatEgpCurrency(trip.seatPrice)}
                          </Bdi>
                          <span>
                            {trip.availableSeats > 0
                              ? `متبقي ${trip.availableSeats}`
                              : 'مكتملة المقاعد'}
                          </span>
                        </div>
                      </div>

                      {isOpenForBooking ? (
                        <Link
                          href={`/book?mode=FIXED_ROUTE&routeId=${trip.routeId ?? ''}&tripId=${trip.id}`}
                          aria-label={`احجز ${trip.route?.nameAr ?? trip.originNameAr}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control bg-[#EA580C] px-4 text-sm font-medium text-white hover:bg-[#C2410C]"
                        >
                          <span>احجز</span>
                          <DirectionalIcon icon={ArrowRight} directional size={15} />
                        </Link>
                      ) : (
                        <span className="inline-flex min-h-[44px] items-center rounded-control border border-[#0B1F3A]/15 px-3 text-xs text-[#64748B]">
                          مكتملة
                        </span>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-start justify-between gap-3 rounded-card border border-[#0B1F3A]/10 bg-[#F8FAFC] p-4 sm:flex-row sm:items-center">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[#0B1F3A]">
                    لا توجد رحلات مجدولة حاليًا
                  </p>
                  {routes.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {routes.slice(0, 3).map((route) => (
                        <span
                          key={route.id}
                          className="inline-flex items-center gap-1.5 rounded-tag border border-[#0B1F3A]/10 bg-white px-2.5 py-1 text-xs font-medium text-[#0B1F3A]"
                        >
                          <span>{route.nameAr}</span>
                          <Bdi mono ltr className="text-[#1653A8]">
                            {formatEgpCurrency(route.seatPrice)}
                          </Bdi>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <Link
                  href="/trips"
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-control bg-[#1653A8] px-4 text-sm font-medium text-white hover:bg-[#0B1F3A]"
                >
                  <span>عرض الخطوط</span>
                  <DirectionalIcon icon={ArrowRight} directional size={15} />
                </Link>
              </div>
            )}
          </section>

          {/* Interactive Corridor Map Preview */}
          <div
            data-corridor-pickup={pickupId}
            data-corridor-destination={destinationId}
            className="rounded-panel border border-[#0B1F3A]/15 bg-[#0B1F3A] p-4 text-white shadow-panel sm:p-5 lg:col-span-5"
          >
            <div className="mb-3 flex items-center justify-between gap-2 text-xs font-medium text-[#CBD5E1]">
              <span className="inline-flex items-center gap-1.5 text-white">
                <MapPin size={15} strokeWidth={1.75} className="text-[#38BDF8]" aria-hidden="true" />
                <span>خريطة المحاور</span>
              </span>
              <Bdi mono ltr className="text-[#38BDF8]">
                {selectedPickupNode.code} → {selectedDestNode.code}
              </Bdi>
            </div>

            <svg
              role="img"
              aria-label="مخطط مسار القاهرة"
              viewBox={`0 0 ${MAP_VIEWBOX_WIDTH} ${MAP_VIEWBOX_HEIGHT}`}
              className="h-44 w-full rounded-control border border-white/15 bg-[#071426] sm:h-48"
            >
              <polyline
                points={NILE_POINTS}
                fill="none"
                stroke="rgba(56, 189, 248, 0.25)"
                strokeWidth={5}
                strokeLinecap="round"
              />
              <polygon
                points={RING_POINTS}
                fill="none"
                stroke="rgba(226, 232, 240, 0.18)"
                strokeWidth={1.5}
                strokeDasharray="6 6"
              />
              <line
                x1={selectedPickupNode.point.x}
                y1={selectedPickupNode.point.y}
                x2={selectedDestNode.point.x}
                y2={selectedDestNode.point.y}
                stroke="#EA580C"
                strokeWidth={3}
                strokeLinecap="round"
              />
              {CORRIDOR_NODES.map((node) => {
                const isPickup = node.id === selectedPickupNode.id;
                const isDest = node.id === selectedDestNode.id;
                const showLabel = isPickup || isDest || SPACED_ANCHOR_CODES.has(node.code);

                return (
                  <g key={node.id}>
                    <circle
                      cx={node.point.x}
                      cy={node.point.y}
                      r={isPickup ? 7 : isDest ? 6.5 : 3.5}
                      fill={isPickup ? '#38BDF8' : isDest ? '#EA580C' : '#94A3B8'}
                      stroke="#FFFFFF"
                      strokeWidth={isPickup || isDest ? 2 : 1}
                    />
                    {showLabel ? (
                      <text
                        x={node.point.x}
                        y={node.point.y - (isPickup || isDest ? 12 : 8)}
                        textAnchor="middle"
                        fill={isPickup || isDest ? '#FFFFFF' : '#CBD5E1'}
                        fontSize={isPickup || isDest ? 10.5 : 9}
                        fontWeight={isPickup || isDest ? 700 : 500}
                      >
                        {node.nameAr}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </svg>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#CBD5E1]">
              <span>
                <strong className="font-semibold text-white">
                  <Bdi>{selectedPickupNode.nameAr}</Bdi>
                </strong>{' '}
                ←{' '}
                <strong className="font-semibold text-white">
                  <Bdi>{selectedDestNode.nameAr}</Bdi>
                </strong>
              </span>
              <Bdi mono ltr className="text-[12px] text-[#93C5FD]">
                EGP
              </Bdi>
            </div>
          </div>
        </section>

        {/* SECTION 3 — About Company & Fleet Tiers + Bottom Capability Strip */}
        <section
          id="about-company"
          aria-labelledby="fleet-tiers-heading"
          className="border-t border-[#0B1F3A]/10 bg-white py-8 sm:py-10"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 id="fleet-tiers-heading" className="text-lg font-semibold text-[#0B1F3A]">
                  فئات الأسطول المتاحة
                </h2>
              </div>

              <div
                role="tablist"
                aria-label="فئات الأسطول"
                className="flex flex-nowrap gap-1 overflow-x-auto border-b border-[#0B1F3A]/10 pb-1"
              >
                {FLEET_TIERS.map((tier, index) => {
                  const selected = tier.id === activeTier.id;
                  return (
                    <button
                      key={tier.id}
                      ref={(el) => {
                        tabRefs.current[index] = el;
                      }}
                      type="button"
                      role="tab"
                      id={`tier-tab-${tier.id}`}
                      aria-selected={selected}
                      aria-controls={`tier-panel-${tier.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setActiveTierId(tier.id)}
                      onKeyDown={(event) => handleTierKeyDown(event, index)}
                      className={cn(
                        'min-h-[44px] shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-fast ease-standard',
                        selected
                          ? 'border-[#1653A8] text-[#1653A8]'
                          : 'border-transparent text-[#475569] hover:text-[#0B1F3A]',
                      )}
                    >
                      {tier.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              role="tabpanel"
              id={`tier-panel-${activeTier.id}`}
              aria-labelledby={`tier-tab-${activeTier.id}`}
              className="mt-4 flex flex-col justify-between gap-4 rounded-panel border border-[#0B1F3A]/12 bg-[#F8FAFC] p-5 sm:flex-row sm:items-center"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <Bus size={18} strokeWidth={1.75} className="text-[#1653A8]" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-[#0B1F3A]">{activeTier.label}</h3>
                  <span className="inline-flex items-center gap-1 rounded-tag border border-[#0B1F3A]/10 bg-white px-2.5 py-0.5 text-xs font-medium text-[#0B1F3A]">
                    <Users size={13} strokeWidth={1.5} aria-hidden="true" />
                    <Bdi mono ltr>{activeTier.capacitySeats} مقاعد</Bdi>
                  </span>
                </div>
                <p className="text-sm text-[#475569]">{activeTier.summary}</p>
              </div>

              <Link
                href={`/book?mode=FIXED_ROUTE&bookingType=${activeTier.bookingType}`}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-control bg-[#EA580C] px-5 text-sm font-medium text-white hover:bg-[#C2410C]"
              >
                <span>احجز الآن</span>
                <DirectionalIcon icon={ArrowRight} directional size={16} />
              </Link>
            </div>

            {/* Bottom 5 Capabilities Strip */}
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {SYSTEM_CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.label}
                    className="flex items-center gap-2.5 rounded-card border border-[#0B1F3A]/10 bg-[#EFF4FA]/60 px-3 py-2.5 text-xs font-medium text-[#0B1F3A]"
                  >
                    <Icon size={16} strokeWidth={1.75} className="shrink-0 text-[#1653A8]" aria-hidden="true" />
                    <span>{cap.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* Clean Compact Navy Footer */}
      <footer
        id="contact-footer"
        className="border-t border-[#0B1F3A]/15 bg-[#0B1F3A] py-8 pb-24 text-sm text-white md:pb-8"
      >
        <div className="mx-auto grid max-w-6xl gap-6 px-4 sm:px-6 md:grid-cols-12">
          <div className="space-y-2 md:col-span-5">
            <div className="flex items-center gap-2.5">
              <BrandMark size="sm" surface="graphite" />
              <span className="font-display text-base font-semibold text-white">
                {branding.companyName}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[13px]">
              {branding.contactPhone ? (
                <a
                  href={`tel:${branding.contactPhone}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[#CBD5E1] hover:text-white"
                >
                  <DirectionalIcon icon={Phone} size={15} />
                  <Bdi ltr mono>
                    {branding.contactPhone}
                  </Bdi>
                </a>
              ) : null}
              {branding.contactEmail ? (
                <a
                  href={`mailto:${branding.contactEmail}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[#CBD5E1] hover:text-white"
                >
                  <DirectionalIcon icon={Mail} size={15} />
                  <Bdi ltr>{branding.contactEmail}</Bdi>
                </a>
              ) : null}
            </div>
          </div>

          <nav aria-label="روابط الركاب" className="flex flex-wrap items-center gap-4 md:col-span-4">
            <Link href="/book" className="inline-flex min-h-[44px] items-center text-[#CBD5E1] hover:text-white">
              احجز رحلة
            </Link>
            <Link href="/trips" className="inline-flex min-h-[44px] items-center text-[#CBD5E1] hover:text-white">
              الخطوط
            </Link>
            <Link href="/bookings" className="inline-flex min-h-[44px] items-center text-[#CBD5E1] hover:text-white">
              حجوزاتي
            </Link>
            <Link href="/login" className="inline-flex min-h-[44px] items-center text-[#CBD5E1] hover:text-white">
              دخول الركاب
            </Link>
          </nav>

          <nav aria-label="بوابات التشغيل" className="flex flex-wrap items-center gap-4 text-[13px] text-[#94A3B8] md:col-span-3 md:justify-end">
            <Link href="/driver" className="inline-flex min-h-[44px] items-center hover:text-white">
              بوابة السائق
            </Link>
            <Link
              href="/login?redirect=%2Fadmin"
              className="inline-flex min-h-[44px] items-center hover:text-white"
            >
              لوحة الإدارة
            </Link>
          </nav>
        </div>
      </footer>

      {/* Mobile Bottom Quick Nav Bar */}
      <nav
        aria-label="شريط التنقل السريع للهاتف"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-[#0B1F3A]/12 bg-white/95 backdrop-blur-sm md:hidden"
      >
        <Link
          href="/"
          aria-current="page"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-semibold text-[#1653A8]"
        >
          <Home size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>الرئيسية</span>
        </Link>
        <Link
          href="/trips"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-medium text-[#475569] hover:text-[#1653A8]"
        >
          <Bus size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>الرحلات</span>
        </Link>
        <Link
          href="/book"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-semibold text-[#EA580C]"
        >
          <Ticket size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>احجز</span>
        </Link>
        <Link
          href="/bookings"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-medium text-[#475569] hover:text-[#1653A8]"
        >
          <CalendarClock size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>حجوزاتي</span>
        </Link>
      </nav>
    </div>
  );
}

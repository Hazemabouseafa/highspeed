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
  Check,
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
import { usePrefersReducedMotion, useTypewriter } from '@/hooks/useTypewriter';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import {
  fetchPublicRoutes,
  fetchPublicTrips,
  type PublicRouteDto,
  type PublicTripDto,
} from '@/lib/customer-api';
import { HighSpeedScrubBackdrop } from './HighSpeedScrubBackdrop';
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

const HERO_TYPEWRITER_PROMPT =
  'خطوط يومية منتظمة بمواعيد ثابتة، أو مركبة خاصة تصلك إلى بابك في القاهرة. حدّد وجهتك وابدأ رحلتك الآن.';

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
    serviceFit: 'العمود الفقري للخطوط الثابتة وخط الجامعات بمواعيد انطلاق مجدولة',
    seatingRule: 'حجز مقعد واحد أو عدة مقاعد مع إقفال آلي للسعة ومنع الحجز الزائد',
    dispatchPolicy: 'تأكيد تلقائي للرحلات الثابتة عند توفر المقاعد الشاغرة',
    paymentSummary: 'تسعير موحّد للمقعد مع خيار حجز المركبة بالكامل للمجموعات',
    bookingHref: '/book?mode=FIXED_ROUTE&bookingType=SEAT',
    ctaLabel: 'احجز على الخطوط الثابتة',
  },
  {
    id: 'minibus',
    label: 'ميني باص 28 راكب',
    capacitySeats: 28,
    serviceFit: 'مخصص للخطوط عالية الكثافة والرحلات الجماعية والشركات والجامعات',
    seatingRule: 'توزيع مقاعد أو حجز كامل بسعة 28 راكبًا دون تعارض تشغيلي',
    dispatchPolicy: 'إشراف كامل من مركز الإدارة مع متابعة مستمرة لمحطة الانطلاق والوصول',
    paymentSummary: 'فواتير وسداد نقدي أو إلكتروني موثق داخل سجل المعاملات',
    bookingHref: '/book?mode=FIXED_ROUTE&bookingType=FULL_VEHICLE',
    ctaLabel: 'اطلب مركبة جماعية',
  },
];

const DEFAULT_PICKUP_NODE =
  CORRIDOR_NODES.find((node) => node.code === 'MAADI') ?? CORRIDOR_NODES[0]!;
const DEFAULT_DEST_NODE =
  CORRIDOR_NODES.find((node) => node.code === 'FIFTH_SETTLEMENT') ?? CORRIDOR_NODES[1]!;

export function LandingPageClient() {
  const router = useRouter();
  const { user, isAuthenticated, branding, logout, getDefaultRedirectPath } = useAuth();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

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

  // Mainframe hero choreography & overlay states
  const prefersReducedMotion = usePrefersReducedMotion();
  const { displayed: typedLead, done: typingDone } = useTypewriter(HERO_TYPEWRITER_PROMPT, 30, 480);
  const [delayElapsed, setDelayElapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [copiedContact, setCopiedContact] = useState<boolean>(false);
  const pillsReady = prefersReducedMotion || delayElapsed;

  const directContactValue = useMemo(() => {
    return branding.contactEmail?.trim() || branding.contactPhone?.trim() || 'care@highspeed.eg';
  }, [branding.contactEmail, branding.contactPhone]);

  useEffect(() => {
    if (typeof window === 'undefined' || prefersReducedMotion) return;

    const timer = window.setTimeout(() => {
      setDelayElapsed(true);
    }, 400);

    return () => {
      window.clearTimeout(timer);
    };
  }, [prefersReducedMotion]);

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
    return () => {
      if (copyTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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

  const handleCopyContact = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(directContactValue);
      }
      setCopiedContact(true);
      if (typeof window !== 'undefined') {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedContact(false);
        }, 2200);
      }
    } catch {
      // Clipboard blocked in restricted context; preserve link fallback without throwing
      setCopiedContact(false);
    }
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
    <div ref={rootRef} className="min-h-screen bg-[#060E1B] text-[#0B1F3A]">
      {/* Fixed Minimal Editorial Navbar (Mainframe-inspired, High Speed Logo Navy + Blue + Orange) */}
      <header className="fixed inset-x-0 top-0 z-30 border-b border-white/10 bg-[#060E1B]/80 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-5 py-3 sm:px-8 sm:py-3.5">
          <Link
            href="/"
            className="inline-flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-control px-1 text-white transition-opacity duration-fast ease-standard hover:opacity-85"
          >
            {branding.logoUrl ? (
              <Image
                src={branding.logoUrl}
                alt={branding.companyName}
                width={42}
                height={42}
                className="h-10 w-10 shrink-0 rounded-full border border-white/20 bg-white p-0.5 object-contain shadow-control"
              />
            ) : (
              <BrandMark size="md" priority surface="graphite" />
            )}
            <span className="truncate font-display text-[19px] font-semibold text-white sm:text-[22px]">
              {branding.companyName}
              <sup className="ms-0.5 text-[11px] font-medium text-[#38BDF8]">®</sup>
            </span>
            {/* Geometric Transit Starburst matching High Speed Shield Blue & Flame Orange (SVG, zero Unicode emoji) */}
            <svg
              aria-hidden="true"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              className="hidden shrink-0 select-none sm:block"
            >
              <path
                d="M12 2L14.2 9.8L22 12L14.2 14.2L12 22L9.8 14.2L2 12L9.8 9.8L12 2Z"
                fill="#38BDF8"
              />
              <circle cx="12" cy="12" r="2.8" fill="#EA580C" />
            </svg>
          </Link>

          {/* Desktop Center Navigation Links (comma-separated editorial links) */}
          <nav
            aria-label="التنقل الرئيسي"
            className="hidden items-center gap-1.5 text-[16px] text-white/90 md:flex lg:text-[18px]"
          >
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center rounded-control px-2 transition-opacity duration-fast ease-standard hover:opacity-65"
            >
              الخطوط الثابتة
            </Link>
            <span aria-hidden="true" className="select-none text-white/40">
              ،
            </span>
            <Link
              href="/book"
              className="inline-flex min-h-[44px] items-center rounded-control px-2 transition-opacity duration-fast ease-standard hover:opacity-65"
            >
              احجز الآن
            </Link>
            <span aria-hidden="true" className="select-none text-white/40">
              ،
            </span>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-2 transition-opacity duration-fast ease-standard hover:opacity-65"
            >
              حجوزاتي
            </Link>
            <span aria-hidden="true" className="select-none text-white/40">
              ،
            </span>
            <a
              href="#quick-book-console"
              className="inline-flex min-h-[44px] items-center rounded-control px-2 transition-opacity duration-fast ease-standard hover:opacity-65"
            >
              البحث السريع
            </a>
          </nav>

          {/* Desktop End Auth CTA + Mobile 3-Bar Hamburger */}
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 md:flex">
              {isAuthenticated && user ? (
                <>
                  <Link
                    href={getDefaultRedirectPath(user.primaryRole)}
                    className="inline-flex min-h-[44px] items-center rounded-full border border-white/25 bg-white/10 px-4 text-sm font-medium text-white transition-colors duration-fast ease-standard hover:bg-white hover:text-[#071426]"
                  >
                    <Bdi>{user.fullName}</Bdi>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-white hover:bg-white/10 hover:text-white"
                    onClick={() => {
                      void logout();
                    }}
                  >
                    <DirectionalIcon icon={LogOut} directional size={18} />
                    <span>تسجيل الخروج</span>
                  </Button>
                </>
              ) : (
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center px-2 text-[17px] font-medium text-white underline underline-offset-4 transition-opacity duration-fast ease-standard hover:opacity-70"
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

        {/* Route Waypoint Progress Line in Express Blue + Orange */}
        <div
          aria-hidden="true"
          data-motion-progress="high-speed-route"
          className="h-[2px] w-full origin-right"
          style={{
            background: 'linear-gradient(270deg, #EA580C 0%, #38BDF8 55%, #1653A8 100%)',
          }}
        />
      </header>

      {/* Mobile Full-Screen Overlay Menu (sibling outside <header>, hidden when closed) */}
      <div
        id="landing-mobile-overlay"
        data-open={mobileMenuOpen ? 'true' : 'false'}
        aria-hidden={!mobileMenuOpen}
        className={cn(
          'fixed inset-0 z-20 flex flex-col items-start justify-center gap-6 bg-[#060E1B]/95 px-8 backdrop-blur-md transition-opacity duration-300 md:hidden',
          mobileMenuOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none invisible opacity-0',
        )}
      >
        <nav aria-label="قائمة الهاتف" className="flex w-full flex-col items-start gap-4">
          <Link
            href="/trips"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center text-[28px] font-medium text-white transition-colors duration-fast ease-standard hover:text-[#38BDF8]"
          >
            الخطوط الثابتة
          </Link>
          <Link
            href="/book"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center text-[28px] font-medium text-white transition-colors duration-fast ease-standard hover:text-[#38BDF8]"
          >
            احجز الآن
          </Link>
          <Link
            href="/bookings"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center text-[28px] font-medium text-white transition-colors duration-fast ease-standard hover:text-[#38BDF8]"
          >
            حجوزاتي
          </Link>
          {isAuthenticated && user ? (
            <Link
              href={getDefaultRedirectPath(user.primaryRole)}
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-[48px] items-center text-[24px] font-medium text-[#38BDF8] underline underline-offset-4"
            >
              <Bdi>{user.fullName}</Bdi>
            </Link>
          ) : (
            <Link
              href="/login"
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-[48px] items-center text-[26px] font-medium text-[#FB923C] underline underline-offset-4"
            >
              تسجيل الدخول
            </Link>
          )}
        </nav>
      </div>

      <main id="main-content">
        {/* CHAPTER 1 — Full-Viewport Interactive Mouse-Scrubbed High Speed Hero */}
        <section
          aria-labelledby="landing-hero-title"
          className="relative flex min-h-screen flex-col justify-end overflow-hidden bg-[#060E1B] px-5 pb-12 pt-24 sm:px-8 md:justify-center md:px-10 md:pb-16 md:pt-28"
        >
          <HighSpeedScrubBackdrop />

          <div className="relative z-10 mx-auto w-full max-w-6xl">
            <div className="max-w-2xl">
              {/* 1. Atmospheric blurred dispatch whisper (Mainframe signature element adapted for High Speed) */}
              <p
                data-hero-reveal
                className="pointer-events-none mb-4 select-none text-[clamp(16px,3.2vw,22px)] font-normal leading-[1.35] text-[#BAE6FD]/85 [filter:blur(2.5px)] sm:mb-5"
              >
                مرحبًا بك في شبكة التشغيل المباشر — هاي سبيد
                <br />
                منسّق الحجوزات الفوري للخطوط الثابتة والرحلات المرنة في مصر
              </p>

              {/* 2. Primary Expressive Headline */}
              <h1
                id="landing-hero-title"
                data-hero-reveal
                className="mb-4 font-display text-[clamp(2rem,1.3rem+2.7vw,3.55rem)] font-semibold leading-[1.25] text-white"
              >
                تنقّل يومي منضبط بين أحياء القاهرة وخط الجامعات
              </h1>

              {/* 3. Custom Typewriter Line + Blinking Speed-Orange Caret */}
              <p
                data-testid="hero-typewriter-text"
                className="mb-6 min-h-[54px] text-[clamp(17px,3.4vw,24px)] font-normal leading-[1.4] text-white/95 sm:mb-7"
              >
                <span>{typedLead}</span>
                {!typingDone ? (
                  <span
                    data-testid="hero-typewriter-cursor"
                    aria-hidden="true"
                    className="sf-caret-blink ms-1 inline-block h-[1.1em] w-[2px] align-middle bg-[#F97316]"
                  />
                ) : null}
              </p>

              {/* 4. Action Pill Buttons (reveal at 400ms independent of typewriter completion) */}
              <div
                data-testid="hero-action-pills"
                data-revealed={pillsReady ? 'true' : 'false'}
                className={cn(
                  'flex flex-wrap items-center gap-2.5 transition-opacity duration-300 motion-safe:transition-transform',
                  pillsReady ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
                )}
              >
                <Link
                  href="/book"
                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full border border-[#F97316] bg-[#EA580C] px-5 py-2 text-[14px] font-medium text-white transition-colors duration-200 hover:bg-[#C2410C] sm:text-[15px]"
                >
                  احجز مقعدًا أو مركبة
                </Link>
                <a
                  href="#quick-book-console"
                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full border border-white/15 bg-white px-5 py-2 text-[14px] font-medium text-[#071426] transition-colors duration-200 hover:bg-[#1653A8] hover:text-white sm:text-[15px]"
                >
                  بحث وحجز سريع
                </a>
                <a
                  href="#fixed-routes-runway"
                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full border border-white/15 bg-white px-5 py-2 text-[14px] font-medium text-[#071426] transition-colors duration-200 hover:bg-[#1653A8] hover:text-white sm:text-[15px]"
                >
                  جدول الخطوط الثابتة
                </a>
                <Link
                  href="/book?mode=FLEXIBLE_TRIP"
                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full border border-white/15 bg-white px-5 py-2 text-[14px] font-medium text-[#071426] transition-colors duration-200 hover:bg-[#1653A8] hover:text-white sm:text-[15px]"
                >
                  اطلب رحلة مرنة
                </Link>

                {/* Copyable Contact Outline Pill with overlapping-rectangles SVG */}
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyContact();
                  }}
                  className="inline-flex min-h-[44px] max-w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-full border border-white/75 bg-transparent px-5 py-2 text-[14px] font-medium text-white transition-colors duration-200 hover:bg-white hover:text-[#071426] sm:gap-3 sm:text-[15px]"
                >
                  <span>
                    تواصل مباشر:{' '}
                    <Bdi ltr className="underline underline-offset-2">
                      {directContactValue}
                    </Bdi>
                  </span>
                  {copiedContact ? (
                    <Check size={14} strokeWidth={2} aria-hidden="true" className="shrink-0 text-[#38BDF8]" />
                  ) : (
                    <svg
                      aria-hidden="true"
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      className="shrink-0"
                    >
                      <rect x="5" y="5" width="9" height="9" rx="1.5" />
                      <path d="M3 11V3.5C3 2.67 3.67 2 4.5 2H11" />
                    </svg>
                  )}
                </button>
              </div>

              <div aria-live="polite" className="mt-2 min-h-[22px] text-[13px] font-medium text-[#38BDF8]">
                {copiedContact ? 'تم النسخ إلى الحافظة' : null}
              </div>

              {/* Calm Verified Operational Telemetry Rule */}
              <div
                data-hero-reveal
                className="mt-6 grid grid-cols-1 gap-4 border-t border-white/15 pt-5 text-white sm:grid-cols-3"
              >
                <div>
                  <span className="block text-[13px] text-[#93C5FD]">الخطوط المتاحة</span>
                  <Bdi mono ltr className="mt-0.5 block text-xl font-semibold tabular-nums text-white">
                    {scheduleLoaded ? routesTotal : '—'}
                  </Bdi>
                </div>
                <div>
                  <span className="block text-[13px] text-[#93C5FD]">نظام التشغيل</span>
                  <span className="mt-0.5 block text-sm font-medium text-white">
                    تشغيل يدوي ومباشر
                  </span>
                </div>
                <div>
                  <span className="block text-[13px] text-[#93C5FD]">العملة المعتمدة</span>
                  <Bdi mono ltr className="mt-0.5 block text-sm font-medium text-white">
                    EGP · Africa/Cairo
                  </Bdi>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* CHAPTER 2 — Interactive Cairo Corridor Schematic & Quick-Book Console */}
        <section
          id="quick-book-console"
          aria-labelledby="quick-search-heading"
          className="border-t border-white/10 bg-[#F8FAFC] py-12 text-[#0B1F3A] lg:py-16"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2
                  id="quick-search-heading"
                  className="font-display text-2xl font-semibold text-[#0B1F3A] sm:text-3xl"
                >
                  بحث وحجز سريع
                </h2>
                <p className="mt-1.5 max-w-[52ch] text-base leading-[1.65] text-[#334155]">
                  اختر مسارك من محاور القاهرة الكبرى أو حدّد وجهتك على الخريطة لمعرفة الخيارات المتاحة فورًا.
                </p>
              </div>
              <Link
                href="/book"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-control border border-[#0B1F3A]/15 bg-white px-4 text-sm font-medium text-[#0B1F3A] transition-colors duration-fast ease-standard hover:border-[#1653A8] hover:text-[#1653A8]"
              >
                <Compass size={18} strokeWidth={1.5} aria-hidden="true" />
                <span>الانتقال لخريطة الحجز الكاملة</span>
              </Link>
            </div>

            <div className="overflow-hidden rounded-panel border border-[#0B1F3A]/15 bg-white shadow-panel lg:grid lg:grid-cols-12">
              {/* Interactive Cairo Corridor Schematic */}
              <div className="border-b border-[#0B1F3A]/10 bg-[#071426] p-5 text-white lg:col-span-5 lg:border-b-0 lg:border-e lg:border-white/10 lg:p-6">
                <div className="mb-3 flex items-center justify-between gap-2 text-[13px] font-medium">
                  <span className="inline-flex items-center gap-2 text-white">
                    <MapPin size={16} strokeWidth={1.75} className="text-[#38BDF8]" aria-hidden="true" />
                    <span>شبكة محاور القاهرة الكبرى</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#BAE6FD]">
                    <span className="h-2 w-2 rounded-full bg-[#38BDF8]" aria-hidden="true" />
                    <span>تشغيل مباشر</span>
                  </span>
                </div>

                <svg
                  role="img"
                  aria-label="مخطط شبكة محاور القاهرة الكبرى"
                  viewBox={`0 0 ${MAP_VIEWBOX_WIDTH} ${MAP_VIEWBOX_HEIGHT}`}
                  className="h-48 w-full rounded-control border border-white/15 bg-[#050C17] sm:h-56"
                >
                  <polyline
                    points={NILE_POINTS}
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.28)"
                    strokeWidth={6}
                    strokeLinecap="round"
                  />
                  <polygon
                    points={RING_POINTS}
                    fill="none"
                    stroke="rgba(226, 232, 240, 0.22)"
                    strokeWidth={1.6}
                    strokeDasharray="6 6"
                  />
                  <line
                    x1={selectedPickupNode.point.x}
                    y1={selectedPickupNode.point.y}
                    x2={selectedDestNode.point.x}
                    y2={selectedDestNode.point.y}
                    stroke="#F97316"
                    strokeWidth={2.75}
                    strokeLinecap="round"
                  />
                  {CORRIDOR_NODES.map((node) => {
                    const isPickup = node.id === selectedPickupNode.id;
                    const isDest = node.id === selectedDestNode.id;
                    const showLabel = isPickup || isDest || SPACED_ANCHOR_CODES.has(node.code);

                    return (
                      <g key={node.id}>
                        {isPickup || isDest ? (
                          <circle
                            cx={node.point.x}
                            cy={node.point.y}
                            r={10}
                            fill={isPickup ? '#38BDF8' : '#EA580C'}
                            fillOpacity={0.28}
                          />
                        ) : null}
                        <circle
                          cx={node.point.x}
                          cy={node.point.y}
                          r={isPickup || isDest ? 5 : 2.5}
                          fill={isPickup ? '#38BDF8' : isDest ? '#F97316' : '#CBD5E1'}
                        />
                        {showLabel ? (
                          <text
                            x={node.point.x}
                            y={Math.max(16, node.point.y - 10)}
                            textAnchor="middle"
                            fontSize={12}
                            fontWeight={isPickup || isDest ? 600 : 400}
                            fill={isPickup || isDest ? '#FFFFFF' : '#94A3B8'}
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
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#CBD5E1]"
                >
                  <span>
                    المسار المختار:{' '}
                    <strong className="font-semibold text-white">
                      <Bdi>{selectedPickupNode.nameAr}</Bdi>
                    </strong>{' '}
                    ←{' '}
                    <strong className="font-semibold text-white">
                      <Bdi>{selectedDestNode.nameAr}</Bdi>
                    </strong>
                  </span>
                  <Bdi mono ltr className="text-[12px] text-[#38BDF8]">
                    {selectedPickupNode.code} → {selectedDestNode.code}
                  </Bdi>
                </div>
              </div>

              {/* Search & Book Controls */}
              <div className="p-5 sm:p-6 lg:col-span-7">
                <p className="text-sm text-[#475569]">
                  حدّد نمط الرحلة والمحاور للانتقال مباشرة إلى الخيارات المتاحة
                </p>

                <search className="mt-4 block">
                  <form onSubmit={handleQuickSearch} className="flex flex-col gap-4">
                    <fieldset className="flex flex-col gap-2">
                      <legend className="text-sm font-semibold text-[#0B1F3A]">نوع الخدمة</legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-[#0B1F3A]/15 bg-[#F8FAFC] px-3 text-sm font-medium text-[#0B1F3A] transition-colors duration-fast ease-standard has-[:checked]:border-[#1653A8] has-[:checked]:bg-[#EFF6FF]">
                          <input
                            type="radio"
                            name="landing-trip-kind"
                            value={TripKind.FIXED_ROUTE}
                            checked={tripKind === TripKind.FIXED_ROUTE}
                            onChange={() => setTripKind(TripKind.FIXED_ROUTE)}
                          />
                          <span>الخطوط الثابتة</span>
                        </label>
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-[#0B1F3A]/15 bg-[#F8FAFC] px-3 text-sm font-medium text-[#0B1F3A] transition-colors duration-fast ease-standard has-[:checked]:border-[#1653A8] has-[:checked]:bg-[#EFF6FF]">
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
                        <label htmlFor="landing-pickup" className="text-sm font-semibold text-[#0B1F3A]">
                          منطقة الانطلاق
                        </label>
                        <select
                          id="landing-pickup"
                          value={pickupId}
                          onChange={(event) => setPickupId(event.target.value)}
                          className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-white px-3 text-sm text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                        >
                          {CORRIDOR_NODES.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.nameAr}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex min-w-0 flex-col gap-1.5">
                        <label htmlFor="landing-destination" className="text-sm font-semibold text-[#0B1F3A]">
                          منطقة الوصول
                        </label>
                        <select
                          id="landing-destination"
                          value={destinationId}
                          onChange={(event) => setDestinationId(event.target.value)}
                          className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-white px-3 text-sm text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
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
                      <legend className="text-sm font-semibold text-[#0B1F3A]">نظام الحجز</legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-[#0B1F3A]/15 bg-[#F8FAFC] px-3 text-sm font-medium text-[#0B1F3A] transition-colors duration-fast ease-standard has-[:checked]:border-[#EA580C] has-[:checked]:bg-[#FFF7ED]">
                          <input
                            type="radio"
                            name="landing-booking-type"
                            value={BookingType.SEAT}
                            checked={bookingType === BookingType.SEAT}
                            onChange={() => setBookingType(BookingType.SEAT)}
                          />
                          <span>حجز مقعد</span>
                        </label>
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border border-[#0B1F3A]/15 bg-[#F8FAFC] px-3 text-sm font-medium text-[#0B1F3A] transition-colors duration-fast ease-standard has-[:checked]:border-[#EA580C] has-[:checked]:bg-[#FFF7ED]">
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

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <div className="flex flex-col gap-1.5 sm:w-36">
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
                          className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-white px-3 text-sm font-mono tabular-nums text-[#0B1F3A] disabled:opacity-50"
                        />
                      </div>

                      <Button
                        type="submit"
                        size="lg"
                        className="flex-1 bg-[#EA580C] text-white hover:bg-[#C2410C]"
                      >
                        <DirectionalIcon icon={ArrowRight} directional size={18} />
                        <span>ابحث عن رحلة</span>
                      </Button>
                    </div>
                  </form>
                </search>
              </div>
            </div>
          </div>
        </section>

        {/* CHAPTER 3 — Live Hydrated Fixed Routes Timetable Runway (Midnight Shield Navy) */}
        <section
          id="fixed-routes-runway"
          aria-labelledby="fixed-routes-heading"
          className="border-t border-white/10 bg-[#071426] py-12 text-white lg:py-16"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2
                  id="fixed-routes-heading"
                  className="font-display text-2xl font-semibold text-white sm:text-3xl"
                >
                  جدول رحلات الخطوط الثابتة
                </h2>
                <p className="mt-1.5 max-w-[52ch] text-base text-[#CBD5E1]">
                  مواعيد فعلية محدثة مباشرة من جدول التشغيل بتوقيت القاهرة الكبرى وعملة الجنيه المصري.
                </p>
              </div>
              <Link
                href="/trips"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-control border border-white/20 bg-[#0B1F3A] px-4 text-sm font-medium text-white transition-colors duration-fast ease-standard hover:border-[#38BDF8] hover:text-[#38BDF8]"
              >
                <span>عرض كل الرحلات</span>
                <DirectionalIcon icon={ArrowRight} directional size={16} />
              </Link>
            </div>

            {!scheduleLoaded ? (
              <div className="grid gap-3 md:grid-cols-2" aria-busy="true" aria-label="جارٍ تحميل الرحلات">
                <SkeletonBlock className="h-28 w-full opacity-20" />
                <SkeletonBlock className="h-28 w-full opacity-20" />
              </div>
            ) : trips.length > 0 ? (
              <div data-scroll-reveal className="grid gap-4 md:grid-cols-2">
                {trips.map((trip) => {
                  const isOpenForBooking =
                    trip.availableSeats > 0 &&
                    (trip.status === TripStatus.SCHEDULED ||
                      trip.status === TripStatus.ACCEPTING_REQUESTS ||
                      trip.status === TripStatus.DRIVER_ASSIGNED ||
                      trip.status === TripStatus.READY);

                  return (
                    <article
                      key={trip.id}
                      className="flex flex-col justify-between gap-4 rounded-panel border border-white/15 bg-[#0B1F3A] p-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-lg font-semibold text-white">
                            <Bdi>{trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`}</Bdi>
                          </h3>
                          <p className="mt-1 flex items-center gap-2 text-sm text-[#CBD5E1]">
                            <CalendarClock size={16} strokeWidth={1.5} aria-hidden="true" />
                            <Bdi ltr mono className="tabular-nums">
                              {formatCairoDateTime(trip.scheduledDepartureAt)}
                            </Bdi>
                          </p>
                        </div>

                        <div className="text-end">
                          <Bdi mono ltr className="block text-base font-semibold tabular-nums text-[#38BDF8]">
                            {formatEgpCurrency(trip.seatPrice)}
                          </Bdi>
                          <span className="mt-0.5 block text-[13px] text-[#94A3B8]">
                            سعر المقعد
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
                        <span className="text-sm text-[#CBD5E1]">
                          {trip.availableSeats > 0 ? (
                            <>
                              المقاعد المتاحة:{' '}
                              <strong className="font-mono tabular-nums text-white">
                                {trip.availableSeats} / {trip.totalSeatCapacity}
                              </strong>
                            </>
                          ) : (
                            <span className="text-[#FCA5A5]">مكتملة المقاعد</span>
                          )}
                        </span>

                        {isOpenForBooking ? (
                          <Link
                            href={`/book?mode=FIXED_ROUTE&routeId=${trip.routeId ?? ''}&tripId=${trip.id}`}
                            aria-label={`احجز ${trip.route?.nameAr ?? trip.originNameAr}`}
                            className="inline-flex min-h-[44px] items-center gap-2 rounded-control bg-[#EA580C] px-4 text-sm font-medium text-white transition-colors duration-fast ease-standard hover:bg-[#C2410C]"
                          >
                            <span>احجز</span>
                            <DirectionalIcon icon={ArrowRight} directional size={16} />
                          </Link>
                        ) : (
                          <span className="inline-flex min-h-[44px] items-center rounded-control border border-white/15 px-3 text-sm text-[#94A3B8]">
                            غير متاح للحجز
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div
                data-scroll-reveal
                className="flex flex-col items-start justify-between gap-5 rounded-panel border border-white/15 bg-[#0B1F3A] p-6 sm:flex-row sm:items-center"
              >
                <div className="space-y-2">
                  <p className="text-lg font-medium text-white">
                    تتم جدولة مواعيد الخطوط حاليًا من لوحة التشغيل
                  </p>
                  <p className="max-w-[54ch] text-sm leading-[1.65] text-[#CBD5E1]">
                    لا توجد رحلات ثابتة مجدولة للانطلاق الفوري الآن. يمكنك إرسال طلب رحلة مرنة وسيتم تنسيق أقرب مركبة وسائق عبر فريق التشغيل.
                  </p>
                  {routes.length > 0 ? (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {routes.map((route) => (
                        <span
                          key={route.id}
                          className="inline-flex items-center gap-2 rounded-tag border border-white/15 bg-[#071426] px-3 py-1.5 text-[13px] text-[#CBD5E1]"
                        >
                          <span>{route.nameAr}</span>
                          <Bdi mono ltr className="text-[#38BDF8]">
                            {formatEgpCurrency(route.seatPrice)}
                          </Bdi>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <Link
                  href="/book?mode=FLEXIBLE_TRIP"
                  className="inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-control bg-[#EA580C] px-5 text-sm font-medium text-white transition-colors duration-fast ease-standard hover:bg-[#C2410C]"
                >
                  <span>طلب رحلة مرنة الآن</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </Link>
              </div>
            )}
          </div>
        </section>

        {/* CHAPTER 4 — Asymmetric Operating Models & Fleet Classes (High Speed Ice + Cobalt + Orange) */}
        <section
          aria-labelledby="operating-models-heading"
          className="border-t border-[#0B1F3A]/10 bg-white py-12 text-[#0B1F3A] lg:py-16"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <h2
              id="operating-models-heading"
              className="font-display text-2xl font-semibold text-[#0B1F3A] sm:text-3xl"
            >
              أنظمة التشغيل وفئات الأسطول
            </h2>

            <div data-scroll-reveal className="mt-8 grid gap-6 lg:grid-cols-12">
              <div className="grid gap-6 sm:grid-cols-2 lg:col-span-7">
                <article className="flex flex-col justify-between rounded-panel border border-[#0B1F3A]/12 bg-[#F8FAFC] p-5 shadow-card">
                  <div>
                    <div className="inline-flex h-10 w-10 items-center justify-center rounded-control bg-[#EFF6FF] text-[#1653A8]">
                      <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <h3 className="mt-4 text-xl font-semibold text-[#0B1F3A]">
                      الخطوط الثابتة وخط الجامعات
                    </h3>
                    <p className="mt-2 text-sm leading-[1.7] text-[#334155]">
                      نقاط صعود ونزول معروفة ومواعيد ثابتة بتوقيت القاهرة، مع تأكيد آلي للمقعد عند توفر السعة ومنع تضارب الحجوزات داخل قاعدة البيانات.
                    </p>
                  </div>
                  <div className="mt-5 border-t border-[#0B1F3A]/10 pt-3">
                    <Link
                      href="/trips"
                      className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-[#1653A8] hover:underline"
                    >
                      <span>استعراض الخطوط المجدولة</span>
                      <DirectionalIcon icon={ArrowRight} directional size={16} />
                    </Link>
                  </div>
                </article>

                <article className="flex flex-col justify-between rounded-panel border border-[#0B1F3A]/12 bg-[#F8FAFC] p-5 shadow-card">
                  <div>
                    <div className="inline-flex h-10 w-10 items-center justify-center rounded-control bg-[#FFF7ED] text-[#EA580C]">
                      <ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <h3 className="mt-4 text-xl font-semibold text-[#0B1F3A]">
                      الرحلات المرنة وحجز المركبة بالكامل
                    </h3>
                    <p className="mt-2 text-sm leading-[1.7] text-[#334155]">
                      تحديد نقطة الانطلاق والوجهة على الخريطة مع مطابقة يدوية أو مباشرة للأسطول الجاهز، وقفل تشغيل كامل للمركبة دون تداخل مع حجوزات المقاعد.
                    </p>
                  </div>
                  <div className="mt-5 border-t border-[#0B1F3A]/10 pt-3">
                    <Link
                      href="/book?mode=FLEXIBLE_TRIP"
                      className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-[#EA580C] hover:underline"
                    >
                      <span>إنشاء طلب رحلة مرنة</span>
                      <DirectionalIcon icon={ArrowRight} directional size={16} />
                    </Link>
                  </div>
                </article>
              </div>

              {/* Interactive Fleet Class Selector Tabs */}
              <div className="rounded-panel border border-[#0B1F3A]/15 bg-[#F8FAFC] p-5 shadow-card lg:col-span-5">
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
                            ? 'border-[#1653A8] bg-white text-[#1653A8]'
                            : 'border-transparent text-[#475569] hover:text-[#0B1F3A]',
                        )}
                      >
                        {tier.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  role="tabpanel"
                  id={`tier-panel-${activeTier.id}`}
                  aria-labelledby={`tier-tab-${activeTier.id}`}
                  className="pt-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-semibold text-[#0B1F3A]">{activeTier.label}</h3>
                    <span className="inline-flex items-center gap-1.5 rounded-tag bg-white px-2.5 py-1 text-[13px] font-medium text-[#0B1F3A] border border-[#0B1F3A]/10">
                      <Users size={15} strokeWidth={1.5} aria-hidden="true" />
                      <Bdi mono ltr>{activeTier.capacitySeats} مقاعد</Bdi>
                    </span>
                  </div>

                  <dl className="mt-4 space-y-3 text-sm">
                    <div className="flex items-start gap-2.5">
                      <Bus size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-[#1653A8]" aria-hidden="true" />
                      <div>
                        <dt className="font-semibold text-[#0B1F3A]">نطاق الاستخدام</dt>
                        <dd className="text-[#334155]">{activeTier.serviceFit}</dd>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-[#1653A8]" aria-hidden="true" />
                      <div>
                        <dt className="font-semibold text-[#0B1F3A]">قواعد المقاعد والإسناد</dt>
                        <dd className="text-[#334155]">{activeTier.seatingRule}</dd>
                        <dd className="mt-0.5 text-[13px] text-[#475569]">{activeTier.dispatchPolicy}</dd>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <CreditCard size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-[#EA580C]" aria-hidden="true" />
                      <div>
                        <dt className="font-semibold text-[#0B1F3A]">السداد المتاح</dt>
                        <dd className="text-[#334155]">{activeTier.paymentSummary}</dd>
                      </div>
                    </div>
                  </dl>

                  <div className="mt-5 pt-2">
                    <Link
                      href={activeTier.bookingHref}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control bg-[#1653A8] px-4 text-sm font-medium text-white transition-colors duration-fast ease-standard hover:bg-[#0B1F3A]"
                    >
                      <span>{activeTier.ctaLabel}</span>
                      <DirectionalIcon icon={ArrowRight} directional size={16} />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Architectural Footer — Shield Navy Branding + Discreet Staff Portals */}
      <footer className="border-t border-white/10 bg-[#060E1B] py-10 text-sm text-white">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 sm:px-8 md:grid-cols-12">
          <div className="space-y-3 md:col-span-5">
            <div className="flex items-center gap-2.5">
              <BrandMark size="sm" surface="graphite" />
              <span className="font-display text-base font-semibold text-white">
                {branding.companyName}
              </span>
            </div>
            <p className="max-w-[44ch] text-sm leading-[1.65] text-[#CBD5E1]">
              منصة حجز وتشغيل الخطوط الثابتة والرحلات المرنة داخل القاهرة الكبرى بتوقيت{' '}
              <Bdi ltr>Africa/Cairo</Bdi> وعملة <Bdi ltr>EGP</Bdi>.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-[13px]">
              {branding.contactPhone ? (
                <a
                  href={`tel:${branding.contactPhone}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[#CBD5E1] transition-colors duration-fast ease-standard hover:text-[#38BDF8]"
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
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[#CBD5E1] transition-colors duration-fast ease-standard hover:text-[#38BDF8]"
                >
                  <DirectionalIcon icon={Mail} size={16} />
                  <Bdi ltr>{branding.contactEmail}</Bdi>
                </a>
              ) : null}
              {branding.supportWhatsapp &&
              branding.supportWhatsapp !== branding.contactPhone ? (
                <span className="inline-flex min-h-[44px] items-center gap-1.5 text-[#CBD5E1]">
                  <span>واتساب الدعم:</span>
                  <Bdi ltr mono>
                    {branding.supportWhatsapp}
                  </Bdi>
                </span>
              ) : null}
            </div>
          </div>

          <nav aria-label="روابط الركاب" className="flex flex-col gap-1 md:col-span-4">
            <span className="mb-1 text-[13px] font-medium text-[#93C5FD]">خدمات الركاب</span>
            <Link
              href="/book"
              className="inline-flex min-h-[44px] items-center text-[#CBD5E1] transition-colors duration-fast ease-standard hover:text-white"
            >
              حجز رحلة جديدة
            </Link>
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center text-[#CBD5E1] transition-colors duration-fast ease-standard hover:text-white"
            >
              الخطوط الثابتة
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center text-[#CBD5E1] transition-colors duration-fast ease-standard hover:text-white"
            >
              حجوزاتي وطلباتي
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center text-[#CBD5E1] transition-colors duration-fast ease-standard hover:text-white"
            >
              تسجيل الدخول
            </Link>
          </nav>

          <nav aria-label="بوابات التشغيل" className="flex flex-col gap-1 md:col-span-3">
            <span className="mb-1 text-[13px] font-medium text-[#93C5FD]">فريق التشغيل</span>
            <Link
              href="/driver"
              className="inline-flex min-h-[44px] items-center text-[13px] text-[#94A3B8] transition-colors duration-fast ease-standard hover:text-white"
            >
              بوابة السائق
            </Link>
            <Link
              href="/login?redirect=%2Fadmin"
              prefetch={false}
              className="inline-flex min-h-[44px] items-center text-[13px] text-[#94A3B8] transition-colors duration-fast ease-standard hover:text-white"
            >
              دخول الإدارة
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

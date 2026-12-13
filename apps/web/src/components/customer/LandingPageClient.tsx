'use client';

import {
  BookingType,
  formatCairoDateTime,
  formatEgpCurrency,
  PaymentMethod,
} from '@smart-fleet/shared';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  Bus,
  CalendarClock,
  Check,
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
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { CAIRO_PRESETS } from '@/components/map/map-geometry';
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
  createFixedBooking,
  createIdempotencyKey,
  fetchPublicRoutes,
  fetchPublicTrips,
  getCairoTodayDateString,
  isBookableFixedTrip,
  requestBookingQuote,
  resolveCustomerErrorMessage,
  type BookingQuoteResponseDto,
  type PublicRouteDto,
  type PublicTripDto,
} from '@/lib/customer-api';
import { usePersistentDraft } from '@/lib/draft-storage';
import { useLandingMotion } from './useLandingMotion';

interface FleetTierSpec {
  id: 'sedan' | 'microbus' | 'minibus';
  label: string;
  capacitySeats: number;
  summary: string;
  bookingType: BookingType;
}

interface DirectBookingDraft extends Record<string, unknown> {
  pickupId: string;
  destinationId: string;
  travelDate: string;
  bookingType: BookingType;
  seatCount: number;
  selectedTripId: string | null;
  paymentMethod: PaymentMethod;
  notes: string;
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
  { label: 'تغطية واسعة لجميع المحافظات', icon: MapPin },
  { label: 'دعم متواصل', icon: Headphones },
  { label: 'رحلات آمنة', icon: ShieldCheck },
] as const;

const SYSTEM_CAPABILITIES = [
  { label: 'حجز موثوق ومنع التعارض', icon: ShieldCheck },
  { label: 'تتبع الأسطول يدويًا أو GPS', icon: Bus },
  { label: 'دفع نقدي وإلكتروني', icon: CreditCard },
  { label: 'أمان وصلاحيات', icon: Lock },
  { label: 'رحلات يومية منتظمة', icon: CalendarClock },
] as const;

const DEFAULT_PICKUP_NODE =
  CAIRO_PRESETS.find((node) => node.code === 'MAADI') ?? CAIRO_PRESETS[0]!;
const DEFAULT_DEST_NODE =
  CAIRO_PRESETS.find((node) => node.code === 'FIFTH_SETTLEMENT') ?? CAIRO_PRESETS[1]!;

function computeLocalTotalEgp(
  trip: PublicTripDto,
  bookingType: BookingType,
  seatCount: number,
): string {
  const unitPrice = Number(
    bookingType === BookingType.FULL_VEHICLE ? trip.fullVehiclePrice : trip.seatPrice,
  );
  if (!Number.isFinite(unitPrice)) return '0.00';
  const multiplier = bookingType === BookingType.FULL_VEHICLE ? 1 : Math.max(1, seatCount);
  return (unitPrice * multiplier).toFixed(2);
}

function sanitizeDirectDraft(raw: DirectBookingDraft): DirectBookingDraft {
  return {
    pickupId: typeof raw.pickupId === 'string' && raw.pickupId ? raw.pickupId : DEFAULT_PICKUP_NODE.id,
    destinationId:
      typeof raw.destinationId === 'string' && raw.destinationId
        ? raw.destinationId
        : DEFAULT_DEST_NODE.id,
    travelDate: typeof raw.travelDate === 'string' && raw.travelDate ? raw.travelDate : getCairoTodayDateString(),
    bookingType:
      raw.bookingType === BookingType.FULL_VEHICLE ? BookingType.FULL_VEHICLE : BookingType.SEAT,
    seatCount:
      typeof raw.seatCount === 'number' && Number.isFinite(raw.seatCount)
        ? Math.max(1, Math.min(14, Math.round(raw.seatCount)))
        : 1,
    selectedTripId: typeof raw.selectedTripId === 'string' ? raw.selectedTripId : null,
    paymentMethod:
      raw.paymentMethod === PaymentMethod.ONLINE ? PaymentMethod.ONLINE : PaymentMethod.CASH,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : '',
  };
}

export function LandingPageClient() {
  const router = useRouter();
  const { user, isAuthenticated, branding, logout, getDefaultRedirectPath } = useAuth();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);

  useLandingMotion(rootRef);

  const todayCairo = useMemo(() => getCairoTodayDateString(), []);

  const initialDraft = useMemo<DirectBookingDraft>(
    () => ({
      pickupId: DEFAULT_PICKUP_NODE.id,
      destinationId: DEFAULT_DEST_NODE.id,
      travelDate: todayCairo,
      bookingType: BookingType.SEAT,
      seatCount: 1,
      selectedTripId: null,
      paymentMethod: PaymentMethod.CASH,
      notes: '',
    }),
    [todayCairo],
  );

  const {
    draft,
    updateDraft,
    clearDraft,
    restoredFromDraft,
  } = usePersistentDraft<DirectBookingDraft>('customer-booking', initialDraft, {
    sanitize: sanitizeDirectDraft,
  });

  const [activeTierId, setActiveTierId] = useState<FleetTierSpec['id']>('microbus');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [searchApplied, setSearchApplied] = useState<boolean>(false);

  const [routes, setRoutes] = useState<PublicRouteDto[]>([]);
  const [trips, setTrips] = useState<PublicTripDto[]>([]);
  const [scheduleLoaded, setScheduleLoaded] = useState<boolean>(false);

  const [quote, setQuote] = useState<BookingQuoteResponseDto | null>(null);
  const [settledQuoteKey, setSettledQuoteKey] = useState<string | null>(null);
  const [bookingSubmitting, setBookingSubmitting] = useState<boolean>(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const urlHydratedRef = useRef(false);

  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey();
  }, [draft.selectedTripId, draft.bookingType, draft.seatCount, draft.paymentMethod]);

  useEffect(() => {
    if (urlHydratedRef.current || typeof window === 'undefined') return;
    urlHydratedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const paramTripId = params.get('tripId');
    const paramType = params.get('bookingType');
    const paramPickup = params.get('pickupId');
    const paramDest = params.get('destinationId');

    const patch: Partial<DirectBookingDraft> = {};
    if (paramTripId) patch.selectedTripId = paramTripId;
    if (paramType === BookingType.FULL_VEHICLE || paramType === BookingType.SEAT) {
      patch.bookingType = paramType;
    }
    if (paramPickup && CAIRO_PRESETS.some((p) => p.id === paramPickup)) {
      patch.pickupId = paramPickup;
    }
    if (paramDest && CAIRO_PRESETS.some((p) => p.id === paramDest)) {
      patch.destinationId = paramDest;
    }
    if (Object.keys(patch).length > 0) {
      updateDraft(patch);
    }
  }, [updateDraft]);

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
        fetchPublicTrips({ limit: 20 }, controller.signal),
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
    () => CAIRO_PRESETS.find((node) => node.id === draft.pickupId) ?? DEFAULT_PICKUP_NODE,
    [draft.pickupId],
  );
  const selectedDestNode = useMemo(
    () => CAIRO_PRESETS.find((node) => node.id === draft.destinationId) ?? DEFAULT_DEST_NODE,
    [draft.destinationId],
  );

  const selectedTrip = useMemo(
    () => trips.find((t) => t.id === draft.selectedTripId) ?? null,
    [draft.selectedTripId, trips],
  );

  const currentQuoteKey =
    selectedTrip && isAuthenticated
      ? `${selectedTrip.id}:${draft.bookingType}:${draft.seatCount}`
      : null;
  const isQuoteLoading = Boolean(currentQuoteKey && settledQuoteKey !== currentQuoteKey);

  // Sync verified backend quote asynchronously without synchronous setState in effect body
  useEffect(() => {
    if (!selectedTrip || !isAuthenticated || !currentQuoteKey) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    requestBookingQuote(
      {
        tripId: selectedTrip.id,
        bookingType: draft.bookingType,
        ...(draft.bookingType === BookingType.SEAT ? { seatCount: draft.seatCount } : {}),
      },
      controller.signal,
    )
      .then((res) => {
        if (!active) return;
        setQuote(res);
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return;
        setQuote(null);
      })
      .finally(() => {
        if (active) setSettledQuoteKey(currentQuoteKey);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [currentQuoteKey, draft.bookingType, draft.seatCount, isAuthenticated, selectedTrip]);

  // Prioritize trips matching the customer's chosen origin/destination while preserving visibility
  const orderedTrips = useMemo(() => {
    const pickupKeyword = selectedPickupNode.nameAr.split(' - ')[0] ?? selectedPickupNode.nameAr;
    const destKeyword = selectedDestNode.nameAr.split(' - ')[0] ?? selectedDestNode.nameAr;

    const scored = trips.map((trip) => {
      const routeTitle = trip.route?.nameAr ?? `${trip.originNameAr} ${trip.destinationNameAr}`;
      const matchesOrigin =
        trip.originNameAr.includes(pickupKeyword) || routeTitle.includes(pickupKeyword);
      const matchesDest =
        trip.destinationNameAr.includes(destKeyword) || routeTitle.includes(destKeyword);
      const exactScore = (matchesOrigin ? 2 : 0) + (matchesDest ? 2 : 0);
      return { trip, exactScore };
    });

    scored.sort((a, b) => b.exactScore - a.exactScore);
    return scored.map((entry) => entry.trip);
  }, [selectedDestNode.nameAr, selectedPickupNode.nameAr, trips]);

  const activeTier = useMemo(
    () => FLEET_TIERS.find((tier) => tier.id === activeTierId) ?? FLEET_TIERS[1]!,
    [activeTierId],
  );

  const handleSwapEndpoints = () => {
    updateDraft({
      pickupId: draft.destinationId,
      destinationId: draft.pickupId,
    });
  };

  const scrollToSection = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleQuickSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSearchApplied(true);
    // If exactly one open bookable trip matches cleanly and none selected yet, open checkout immediately
    const bookableMatches = orderedTrips.filter((t) =>
      isBookableFixedTrip(t, draft.bookingType, draft.seatCount),
    );
    if (bookableMatches.length === 1) {
      updateDraft({ selectedTripId: bookableMatches[0]!.id });
    } else {
      updateDraft({ selectedTripId: null });
    }
    scrollToSection('fixed-routes-runway');
  };

  const handleSelectTripForDirectBooking = (trip: PublicTripDto) => {
    setBookingError(null);
    updateDraft({ selectedTripId: trip.id });
    scrollToSection('fixed-routes-runway');
  };

  const handleConfirmDirectBooking = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTrip) return;

    setBookingError(null);

    if (!isAuthenticated) {
      router.push('/login?redirect=%2F');
      return;
    }

    if (!isBookableFixedTrip(selectedTrip, draft.bookingType, draft.seatCount)) {
      setBookingError('هذه الرحلة لم تعد متاحة بالسعة المطلوبة، يرجى اختيار رحلة أخرى.');
      return;
    }

    setBookingSubmitting(true);
    try {
      const created = await createFixedBooking(
        {
          tripId: selectedTrip.id,
          bookingType: draft.bookingType,
          ...(draft.bookingType === BookingType.SEAT ? { seatCount: draft.seatCount } : {}),
          paymentMethod: draft.paymentMethod,
          ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
        },
        idempotencyKeyRef.current,
      );
      idempotencyKeyRef.current = createIdempotencyKey();
      clearDraft();
      router.push(
        draft.paymentMethod === PaymentMethod.ONLINE
          ? `/bookings/${created.id}?pay=1`
          : `/bookings/${created.id}`,
      );
    } catch (err) {
      setBookingError(resolveCustomerErrorMessage(err, 'تعذر تأكيد الحجز، يرجى المحاولة مرة أخرى'));
    } finally {
      setBookingSubmitting(false);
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

  const computedDirectPrice = useMemo(() => {
    if (!selectedTrip) return '0.00';
    if (quote && quote.tripId === selectedTrip.id && quote.bookingType === draft.bookingType) {
      return quote.totalAmount;
    }
    return computeLocalTotalEgp(selectedTrip, draft.bookingType, draft.seatCount);
  }, [draft.bookingType, draft.seatCount, quote, selectedTrip]);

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
            <span className="min-w-0 leading-tight">
              <span className="block truncate font-display text-lg font-extrabold text-white">
                {branding.companyName}
              </span>
              <Bdi ltr className="block text-[11px] font-semibold text-[#38BDF8]">
                High Speed
              </Bdi>
            </span>
          </Link>

          <nav aria-label="التنقل الرئيسي" className="hidden items-center gap-1 md:flex">
            <Link
              href="/"
              aria-current="page"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-bold text-white underline decoration-[#EA580C] decoration-2 underline-offset-8"
            >
              الرئيسية
            </Link>
            <Link
              href="/trips"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              الرحلات
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              حجوزاتي
            </Link>
            <a
              href="#about-company"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              عن الشركة
            </a>
            <a
              href="#contact-footer"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] hover:bg-white/10 hover:text-white"
            >
              تواصل معنا
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 md:flex">
              <a
                href="#quick-book"
                className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-control bg-[#EA580C] px-4 text-sm font-bold text-white hover:bg-[#C2410C]"
              >
                احجز الآن
              </a>
              {isAuthenticated && user ? (
                <>
                  <Link
                    href={getDefaultRedirectPath(user.primaryRole)}
                    className="inline-flex min-h-[44px] items-center rounded-control border border-white/25 bg-white/10 px-3 text-sm font-semibold text-white hover:bg-white/20"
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
                  className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-control border border-white/25 bg-white/5 px-4 text-sm font-semibold text-white hover:bg-white/15"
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
            className="inline-flex min-h-[48px] items-center font-display text-2xl font-bold text-white hover:text-[#38BDF8]"
          >
            الرحلات
          </Link>
          <a
            href="#quick-book"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center font-display text-2xl font-bold text-white hover:text-[#38BDF8]"
          >
            احجز الآن
          </a>
          <Link
            href="/bookings"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex min-h-[48px] items-center font-display text-2xl font-bold text-white hover:text-[#38BDF8]"
          >
            حجوزاتي
          </Link>
          {isAuthenticated && user ? (
            <Link
              href={getDefaultRedirectPath(user.primaryRole)}
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-[48px] items-center text-xl font-bold text-[#38BDF8] underline"
            >
              <Bdi>{user.fullName}</Bdi>
            </Link>
          ) : (
            <Link
              href="/login"
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-[48px] items-center font-display text-2xl font-bold text-[#FB923C] underline"
            >
              تسجيل الدخول
            </Link>
          )}
        </nav>
      </div>

      <main id="main-content">
        {/* SECTION 1 — Authoritative Hero Banner & 4 Feature Pillars */}
        <section
          aria-labelledby="landing-hero-title"
          className="relative flex min-h-[440px] flex-col justify-between bg-[#0B1F3A] text-white md:min-h-[500px]"
        >
          {/* Dusk Highway Fleet Visual */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <Image
              src="/hero-fleet.jpg"
              alt=""
              fill
              priority
              sizes="100vw"
              className="object-cover object-[22%_45%] sm:object-left"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(270deg, rgba(6, 14, 27, 0.94) 0%, rgba(11, 31, 58, 0.78) 46%, rgba(11, 31, 58, 0.22) 100%)',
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

          <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-between px-4 pb-16 pt-10 sm:px-6 md:pb-24 md:pt-14">
            <div data-hero-reveal className="max-w-xl space-y-4">
              <p className="font-display text-sm font-bold text-[#38BDF8] sm:text-base">
                {branding.companyName}
              </p>
              <h1
                id="landing-hero-title"
                className="font-display text-[clamp(2.25rem,1.4rem+3.4vw,3.75rem)] font-black leading-[1.2] text-white"
              >
                توصّل إلى وجهتك
              </h1>
              <p className="max-w-md text-base font-medium leading-[1.65] text-[#E2E8F0] sm:text-lg">
                احجز رحلتك بسهولة بين محافظات مصر بمقاعد مريحة وأسعار مناسبة.
              </p>
              <div className="pt-2">
                <a
                  href="#quick-book"
                  className="inline-flex min-h-[50px] items-center gap-2 rounded-control bg-[#EA580C] px-7 text-base font-bold text-white shadow-floating hover:bg-[#C2410C]"
                >
                  <span>احجز رحلتك الآن</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </a>
              </div>
            </div>

            {/* 4 Hero Value Pillars above Floating Search Bar */}
            <div className="mt-10 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              {HERO_PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.label}
                    className="flex items-center gap-2.5 rounded-card border border-white/15 bg-[#071426]/85 px-3.5 py-3 text-xs font-bold text-white sm:text-sm"
                  >
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-[#1653A8] text-white">
                      <Icon size={16} strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="leading-snug">{pillar.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* FLOATING OVERLAPPING WHITE DIRECT BOOKING SEARCH BAR */}
        <div
          id="quick-book"
          data-corridor-pickup={draft.pickupId}
          data-corridor-destination={draft.destinationId}
          className="relative z-20 mx-auto -mt-10 max-w-6xl scroll-mt-20 px-4 sm:-mt-12 sm:px-6"
        >
          <section
            aria-label="البحث المباشر عن رحلة"
            className="rounded-panel border border-[#0B1F3A]/12 bg-white shadow-floating"
          >
            <search className="block">
              <form onSubmit={handleQuickSearch}>
                {/* Mode Selector Tabs Strip */}
                <fieldset className="flex flex-wrap items-center justify-center gap-2 border-b border-[#0B1F3A]/10 bg-[#EFF4FA]/70 px-4 py-3 sm:justify-start sm:px-5">
                  <legend className="sr-only">نوع الحجز</legend>
                  <label
                    className={cn(
                      'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border px-5 text-sm font-bold transition-colors duration-fast ease-standard',
                      draft.bookingType === BookingType.SEAT
                        ? 'border-[#1653A8] bg-[#1653A8] text-white'
                        : 'border-[#0B1F3A]/15 bg-white text-[#0B1F3A] hover:border-[#1653A8]',
                    )}
                  >
                    <input
                      type="radio"
                      name="landing-booking-type"
                      value={BookingType.SEAT}
                      checked={draft.bookingType === BookingType.SEAT}
                      onChange={() => updateDraft({ bookingType: BookingType.SEAT })}
                      className="sr-only"
                    />
                    <Ticket size={16} strokeWidth={2} aria-hidden="true" />
                    <span>حجز مقعد</span>
                  </label>

                  <label
                    className={cn(
                      'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-control border px-5 text-sm font-bold transition-colors duration-fast ease-standard',
                      draft.bookingType === BookingType.FULL_VEHICLE
                        ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                        : 'border-[#0B1F3A]/15 bg-white text-[#0B1F3A] hover:border-[#0B1F3A]',
                    )}
                  >
                    <input
                      type="radio"
                      name="landing-booking-type"
                      value={BookingType.FULL_VEHICLE}
                      checked={draft.bookingType === BookingType.FULL_VEHICLE}
                      onChange={() => updateDraft({ bookingType: BookingType.FULL_VEHICLE })}
                      className="sr-only"
                    />
                    <Users size={16} strokeWidth={2} aria-hidden="true" />
                    <span>العربية بالكامل</span>
                  </label>
                </fieldset>

                {/* Horizontal Search Bar Fields */}
                <div className="grid grid-cols-1 gap-3 p-4 sm:p-5 lg:grid-cols-12 lg:items-end">
                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-3">
                    <label htmlFor="landing-pickup" className="text-sm font-bold text-[#0B1F3A]">
                      من
                    </label>
                    <select
                      id="landing-pickup"
                      value={draft.pickupId}
                      onChange={(event) => updateDraft({ pickupId: event.target.value })}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm font-semibold text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                    >
                      {CAIRO_PRESETS.map((preset) => (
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
                      <ArrowLeftRight size={17} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-3">
                    <label htmlFor="landing-destination" className="text-sm font-bold text-[#0B1F3A]">
                      إلى
                    </label>
                    <select
                      id="landing-destination"
                      value={draft.destinationId}
                      onChange={(event) => updateDraft({ destinationId: event.target.value })}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm font-semibold text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                    >
                      {CAIRO_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-2">
                    <label htmlFor="landing-travel-date" className="text-sm font-bold text-[#0B1F3A]">
                      تاريخ السفر
                    </label>
                    <input
                      id="landing-travel-date"
                      type="date"
                      min={todayCairo}
                      value={draft.travelDate}
                      onChange={(event) => updateDraft({ travelDate: event.target.value })}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 font-mono text-sm font-semibold text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                    />
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-1">
                    <label htmlFor="landing-seat-count" className="text-sm font-bold text-[#0B1F3A]">
                      عدد المقاعد
                    </label>
                    <input
                      id="landing-seat-count"
                      type="number"
                      min={1}
                      max={14}
                      disabled={draft.bookingType === BookingType.FULL_VEHICLE}
                      value={draft.seatCount}
                      onChange={(event) => {
                        const nextVal = Number(event.target.value);
                        updateDraft({
                          seatCount: Number.isFinite(nextVal) ? Math.max(1, Math.min(14, nextVal)) : 1,
                        });
                      }}
                      className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 font-mono text-sm font-bold tabular-nums text-[#0B1F3A] disabled:opacity-50"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <Button
                      type="submit"
                      size="lg"
                      className="w-full whitespace-nowrap bg-[#EA580C] font-bold text-white hover:bg-[#C2410C]"
                    >
                      <Search size={17} strokeWidth={2} aria-hidden="true" />
                      <span>بحث عن الرحلات</span>
                    </Button>
                  </div>
                </div>
              </form>
            </search>
          </section>
        </div>

        {/* SECTION 2 — Direct Inline Booking & Today's Trips + Brand Spotlight */}
        <section className="mx-auto grid max-w-6xl items-start gap-6 px-4 py-10 sm:px-6 sm:py-12 lg:grid-cols-12">
          {/* Direct Booking & Available Departures */}
          <section
            id="fixed-routes-runway"
            aria-labelledby="fixed-routes-heading"
            className="scroll-mt-20 rounded-panel border border-[#0B1F3A]/12 bg-white p-5 shadow-card sm:p-6 lg:col-span-7"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h2
                  id="fixed-routes-heading"
                  className="font-display text-xl font-extrabold text-[#0B1F3A]"
                >
                  {selectedTrip ? 'تأكيد الحجز المباشر' : 'المواعيد المتاحة اليوم'}
                </h2>
                {searchApplied && !selectedTrip ? (
                  <p className="text-xs font-semibold text-[#1653A8]">
                    نتائج البحث لمسار {selectedPickupNode.nameAr} ← {selectedDestNode.nameAr}
                  </p>
                ) : null}
              </div>

              {selectedTrip ? (
                <button
                  type="button"
                  onClick={() => {
                    setBookingError(null);
                    updateDraft({ selectedTripId: null });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-[#0B1F3A]/15 bg-[#EFF4FA] px-3.5 text-sm font-bold text-[#0B1F3A] hover:bg-[#DBEAFE]"
                >
                  <DirectionalIcon icon={ArrowLeft} directional size={15} />
                  <span>تغيير الرحلة</span>
                </button>
              ) : (
                <Link
                  href="/trips"
                  className="inline-flex min-h-[44px] items-center gap-1 text-sm font-bold text-[#1653A8] hover:underline"
                >
                  <span>عرض الكل</span>
                  <DirectionalIcon icon={ArrowRight} directional size={15} />
                </Link>
              )}
            </div>

            {selectedTrip ? (
              <form
                data-testid="direct-booking-checkout"
                onSubmit={handleConfirmDirectBooking}
                className="flex flex-col gap-4"
              >
                {restoredFromDraft ? (
                  <p className="rounded-control border border-[#1653A8]/20 bg-[#EFF4FA] px-3 py-2 text-xs font-semibold text-[#1653A8]">
                    تم استعادة اختيارك لإتمام الحجز مباشرة.
                  </p>
                ) : null}

                {/* Selected Trip Summary Banner */}
                <div className="rounded-card border border-[#0B1F3A]/12 bg-[#F8FAFC] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                        <Bdi>
                          {selectedTrip.route?.nameAr ??
                            `${selectedTrip.originNameAr} — ${selectedTrip.destinationNameAr}`}
                        </Bdi>
                      </h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-sm font-medium text-[#334155]">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarClock size={15} aria-hidden="true" />
                          <Bdi ltr mono className="tabular-nums font-semibold">
                            {formatCairoDateTime(selectedTrip.scheduledDepartureAt)}
                          </Bdi>
                        </span>
                        <span className="rounded-tag bg-[#E8F0FC] px-2 py-0.5 text-xs font-bold text-[#1653A8]">
                          {draft.bookingType === BookingType.FULL_VEHICLE
                            ? 'العربية بالكامل'
                            : `${draft.seatCount} ${draft.seatCount > 2 ? 'مقاعد' : draft.seatCount === 2 ? 'مقعدان' : 'مقعد'}`}
                        </span>
                      </div>
                    </div>

                    <div className="text-end">
                      <span className="block text-xs font-semibold text-[#64748B]">الإجمالي</span>
                      <Bdi mono ltr className="font-display text-xl font-black text-[#1653A8] tabular-nums">
                        {formatEgpCurrency(computedDirectPrice)}
                      </Bdi>
                      {isQuoteLoading ? (
                        <span className="block text-[11px] font-medium text-[#64748B]">
                          جارٍ مراجعة السعر
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Simple 2-Button Payment Method */}
                <fieldset className="space-y-2">
                  <legend className="text-sm font-bold text-[#0B1F3A]">طريقة الدفع</legend>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label
                      className={cn(
                        'flex min-h-[52px] cursor-pointer items-center gap-3 rounded-card border px-4 py-2.5 transition-colors duration-fast ease-standard',
                        draft.paymentMethod === PaymentMethod.CASH
                          ? 'border-[#1653A8] bg-[#EFF4FA] text-[#0B1F3A]'
                          : 'border-[#0B1F3A]/15 bg-white text-[#334155] hover:border-[#1653A8]',
                      )}
                    >
                      <input
                        type="radio"
                        name="direct-payment-method"
                        value={PaymentMethod.CASH}
                        checked={draft.paymentMethod === PaymentMethod.CASH}
                        onChange={() => updateDraft({ paymentMethod: PaymentMethod.CASH })}
                      />
                      <Banknote size={18} className="shrink-0 text-[#1653A8]" aria-hidden="true" />
                      <span className="text-sm font-bold">نقدي (عند الركوب)</span>
                    </label>

                    <label
                      className={cn(
                        'flex min-h-[52px] cursor-pointer items-center gap-3 rounded-card border px-4 py-2.5 transition-colors duration-fast ease-standard',
                        draft.paymentMethod === PaymentMethod.ONLINE
                          ? 'border-[#EA580C] bg-[#FFF7ED] text-[#0B1F3A]'
                          : 'border-[#0B1F3A]/15 bg-white text-[#334155] hover:border-[#EA580C]',
                      )}
                    >
                      <input
                        type="radio"
                        name="direct-payment-method"
                        value={PaymentMethod.ONLINE}
                        checked={draft.paymentMethod === PaymentMethod.ONLINE}
                        onChange={() => updateDraft({ paymentMethod: PaymentMethod.ONLINE })}
                      />
                      <CreditCard size={18} className="shrink-0 text-[#EA580C]" aria-hidden="true" />
                      <span className="text-sm font-bold">دفع إلكتروني</span>
                    </label>
                  </div>
                </fieldset>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="direct-booking-notes" className="text-sm font-bold text-[#0B1F3A]">
                    ملاحظات (اختياري)
                  </label>
                  <input
                    id="direct-booking-notes"
                    type="text"
                    maxLength={500}
                    placeholder="أي نقطة تجمع أو ملاحظة للسائق"
                    value={draft.notes}
                    onChange={(event) => updateDraft({ notes: event.target.value })}
                    className="min-h-[44px] w-full rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm text-[#0B1F3A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                  />
                </div>

                {bookingError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-control border border-[#B91C1C]/20 bg-[#FEE2E2] px-3.5 py-2.5 text-sm font-semibold text-[#B91C1C]"
                  >
                    <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{bookingError}</span>
                  </div>
                ) : null}

                <Button
                  type="submit"
                  size="lg"
                  disabled={bookingSubmitting}
                  className="min-h-[50px] w-full bg-[#EA580C] text-base font-bold text-white hover:bg-[#C2410C]"
                >
                  {bookingSubmitting
                    ? 'جارٍ تأكيد الحجز...'
                    : isAuthenticated
                      ? 'تأكيد الحجز الآن'
                      : 'تسجيل الدخول وتأكيد الحجز'}
                </Button>
              </form>
            ) : !scheduleLoaded ? (
              <div className="space-y-2.5" aria-busy="true" aria-label="جارٍ التحميل">
                <SkeletonBlock className="h-16 w-full" />
                <SkeletonBlock className="h-16 w-full" />
              </div>
            ) : orderedTrips.length > 0 ? (
              <div className="flex flex-col gap-3">
                {orderedTrips.slice(0, 5).map((trip) => {
                  const isOpenForBooking = isBookableFixedTrip(
                    trip,
                    draft.bookingType,
                    draft.seatCount,
                  );
                  const estimatedTripTotal = computeLocalTotalEgp(
                    trip,
                    draft.bookingType,
                    draft.seatCount,
                  );

                  return (
                    <article
                      key={trip.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[#0B1F3A]/10 bg-[#F8FAFC] p-3.5"
                    >
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                          <Bdi>{trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`}</Bdi>
                        </h3>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[13px] font-medium text-[#334155]">
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock size={14} strokeWidth={1.75} aria-hidden="true" />
                            <Bdi ltr mono className="font-semibold tabular-nums">
                              {formatCairoDateTime(trip.scheduledDepartureAt)}
                            </Bdi>
                          </span>
                          <Bdi mono ltr className="font-bold text-[#1653A8] tabular-nums">
                            {formatEgpCurrency(estimatedTripTotal)}
                          </Bdi>
                          <span className="font-semibold text-[#0B1F3A]">
                            {trip.availableSeats > 0
                              ? `متبقي ${trip.availableSeats}`
                              : 'مكتملة المقاعد'}
                          </span>
                        </div>
                      </div>

                      {isOpenForBooking ? (
                        <button
                          type="button"
                          onClick={() => handleSelectTripForDirectBooking(trip)}
                          aria-label={`احجز ${trip.route?.nameAr ?? trip.originNameAr}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-control bg-[#EA580C] px-4 text-sm font-bold text-white hover:bg-[#C2410C]"
                        >
                          <span>احجز الآن</span>
                          <DirectionalIcon icon={ArrowRight} directional size={15} />
                        </button>
                      ) : (
                        <span className="inline-flex min-h-[44px] items-center rounded-control border border-[#0B1F3A]/15 px-3 text-xs font-semibold text-[#64748B]">
                          مكتملة
                        </span>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-start justify-between gap-4 rounded-card border border-[#0B1F3A]/10 bg-[#F8FAFC] p-5 sm:flex-row sm:items-center">
                <div className="space-y-1.5">
                  <p className="font-display text-base font-bold text-[#0B1F3A]">
                    لا توجد رحلات مجدولة حاليًا
                  </p>
                  {routes.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {routes.slice(0, 3).map((route) => (
                        <span
                          key={route.id}
                          className="inline-flex items-center gap-1.5 rounded-tag border border-[#0B1F3A]/10 bg-white px-2.5 py-1 text-xs font-semibold text-[#0B1F3A]"
                        >
                          <span>{route.nameAr}</span>
                          <Bdi mono ltr className="font-bold text-[#1653A8]">
                            {formatEgpCurrency(route.seatPrice)}
                          </Bdi>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <Link
                  href="/trips"
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control bg-[#1653A8] px-4 text-sm font-bold text-white hover:bg-[#0B1F3A]"
                >
                  <span>عرض الخطوط</span>
                  <DirectionalIcon icon={ArrowRight} directional size={15} />
                </Link>
              </div>
            )}
          </section>

          {/* Company Typography Spotlight Card */}
          <aside className="rounded-panel border border-[#0B1F3A]/15 bg-[#0B1F3A] p-6 text-white shadow-panel lg:col-span-5">
            <div className="flex items-center gap-3">
              <BrandMark size="md" surface="graphite" />
              <div>
                <p className="font-display text-base font-extrabold text-white">
                  {branding.companyName}
                </p>
                <Bdi ltr className="text-xs font-semibold text-[#38BDF8]">
                  High Speed Transportation
                </Bdi>
              </div>
            </div>

            <h2 className="mt-5 font-display text-2xl font-black leading-[1.35] text-white">
              منصة النقل الذكية لشركات المواصلات في مصر
            </h2>

            <ul className="mt-5 space-y-2.5 text-sm font-medium text-[#CBD5E1]">
              <li className="flex items-center gap-2.5">
                <Check size={16} strokeWidth={2.5} className="shrink-0 text-[#EA580C]" aria-hidden="true" />
                <span>حجز فوري مباشر من الرئيسية بدون خطوات معقدة</span>
              </li>
              <li className="flex items-center gap-2.5">
                <Check size={16} strokeWidth={2.5} className="shrink-0 text-[#38BDF8]" aria-hidden="true" />
                <span>تأكيد مباشر للرحلات ومتابعة حالة الدفع</span>
              </li>
              <li className="flex items-center gap-2.5">
                <Check size={16} strokeWidth={2.5} className="shrink-0 text-[#38BDF8]" aria-hidden="true" />
                <span>إدارة منتظمة للأسطول والسائقين</span>
              </li>
            </ul>

            <div className="mt-6 flex flex-wrap gap-2.5">
              <a
                href="#quick-book"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-control bg-[#EA580C] px-4 text-sm font-bold text-white hover:bg-[#C2410C]"
              >
                <span>ابدأ الحجز</span>
                <DirectionalIcon icon={ArrowRight} directional size={16} />
              </a>
              <Link
                href="/bookings"
                className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-control border border-white/25 bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/20"
              >
                حجوزاتي
              </Link>
            </div>
          </aside>
        </section>

        {/* SECTION 3 — About Company & Interactive Fleet Tiers */}
        <section
          id="about-company"
          aria-labelledby="fleet-tiers-heading"
          className="border-t border-[#0B1F3A]/10 bg-white py-10 sm:py-12"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <h2
                  id="fleet-tiers-heading"
                  className="font-display text-xl font-extrabold text-[#0B1F3A] sm:text-2xl"
                >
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
                        'min-h-[44px] shrink-0 border-b-2 px-4 py-2 text-sm font-bold transition-colors duration-fast ease-standard',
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
              className="mt-5 flex flex-col justify-between gap-4 rounded-panel border border-[#0B1F3A]/12 bg-[#F8FAFC] p-5 sm:flex-row sm:items-center"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <Bus size={20} strokeWidth={2} className="text-[#1653A8]" aria-hidden="true" />
                  <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                    {activeTier.label}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-tag border border-[#0B1F3A]/10 bg-white px-2.5 py-0.5 text-xs font-bold text-[#0B1F3A]">
                    <Users size={13} strokeWidth={1.75} aria-hidden="true" />
                    <Bdi mono ltr>{activeTier.capacitySeats} مقاعد</Bdi>
                  </span>
                </div>
                <p className="text-sm font-medium text-[#475569]">{activeTier.summary}</p>
              </div>

              <button
                type="button"
                onClick={() => {
                  updateDraft({ bookingType: activeTier.bookingType });
                  scrollToSection('quick-book');
                }}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control bg-[#EA580C] px-6 text-sm font-bold text-white hover:bg-[#C2410C]"
              >
                <span>اختر هذه الفئة</span>
                <DirectionalIcon icon={ArrowRight} directional size={16} />
              </button>
            </div>

            {/* Bottom 5 Capabilities Strip */}
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {SYSTEM_CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.label}
                    className="flex items-center gap-2.5 rounded-card border border-[#0B1F3A]/10 bg-[#EFF4FA]/70 px-3 py-3 text-xs font-bold text-[#0B1F3A]"
                  >
                    <Icon size={16} strokeWidth={2} className="shrink-0 text-[#1653A8]" aria-hidden="true" />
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
              <span className="font-display text-base font-extrabold text-white">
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
            <a href="#quick-book" className="inline-flex min-h-[44px] items-center font-semibold text-[#CBD5E1] hover:text-white">
              احجز رحلة
            </a>
            <Link href="/trips" className="inline-flex min-h-[44px] items-center font-semibold text-[#CBD5E1] hover:text-white">
              الخطوط
            </Link>
            <Link href="/bookings" className="inline-flex min-h-[44px] items-center font-semibold text-[#CBD5E1] hover:text-white">
              حجوزاتي
            </Link>
            <Link href="/login" className="inline-flex min-h-[44px] items-center font-semibold text-[#CBD5E1] hover:text-white">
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
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-bold text-[#1653A8]"
        >
          <Home size={18} strokeWidth={2} aria-hidden="true" />
          <span>الرئيسية</span>
        </Link>
        <Link
          href="/trips"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-semibold text-[#475569] hover:text-[#1653A8]"
        >
          <Bus size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>الرحلات</span>
        </Link>
        <a
          href="#quick-book"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-bold text-[#EA580C]"
        >
          <Ticket size={18} strokeWidth={2} aria-hidden="true" />
          <span>احجز</span>
        </a>
        <Link
          href="/bookings"
          className="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-xs font-semibold text-[#475569] hover:text-[#1653A8]"
        >
          <CalendarClock size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>حجوزاتي</span>
        </Link>
      </nav>
    </div>
  );
}

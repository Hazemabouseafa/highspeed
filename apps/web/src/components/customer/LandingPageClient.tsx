'use client';

import * as Dialog from '@radix-ui/react-dialog';
import * as RadioGroup from '@radix-ui/react-radio-group';
import * as Select from '@radix-ui/react-select';
import * as Tabs from '@radix-ui/react-tabs';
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
  ChevronDown,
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
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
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
} from 'react';
import { toast } from 'sonner';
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
  { label: 'تنقل آمن وموثوق', icon: ShieldCheck },
] as const;

const SYSTEM_CAPABILITIES = [
  { label: 'حجز موثوق ومنع التعارض', icon: ShieldCheck },
  { label: 'تتبع الأسطول لحظيًا', icon: Bus },
  { label: 'دفع نقدي وإلكتروني', icon: CreditCard },
  { label: 'أمان وصلاحيات', icon: Lock },
  { label: 'مواعيد يومية منتظمة', icon: CalendarClock },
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
  const [swapCount, setSwapCount] = useState<number>(0);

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

  const handleSwapEndpoints = () => {
    setSwapCount((c) => c + 1);
    updateDraft({
      pickupId: draft.destinationId,
      destinationId: draft.pickupId,
    });
    toast.info('تم تبديل محطة الانطلاق والوجهة');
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
    const bookableMatches = orderedTrips.filter((t) =>
      isBookableFixedTrip(t, draft.bookingType, draft.seatCount),
    );
    if (bookableMatches.length === 1) {
      updateDraft({ selectedTripId: bookableMatches[0]!.id });
      toast.success('تم اختيار الموعد المتاح للمسار المحدد');
    } else if (bookableMatches.length > 1) {
      updateDraft({ selectedTripId: null });
      toast.success(`تتوفر ${bookableMatches.length} مواعيد متاحة لهذا البحث`);
    } else {
      updateDraft({ selectedTripId: null });
      toast.info('لا توجد مواعيد متاحة حاليًا، يمكنك متابعة الخطوط العاملة');
    }
    scrollToSection('fixed-routes-runway');
  };

  const handleSelectTripForDirectBooking = (trip: PublicTripDto) => {
    setBookingError(null);
    updateDraft({ selectedTripId: trip.id });
    toast.info('تم اختيار الموعد، حدد وسيلة الدفع وأكد الحجز');
    scrollToSection('fixed-routes-runway');
  };

  const handleConfirmDirectBooking = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTrip) return;

    setBookingError(null);

    if (!isAuthenticated) {
      toast.info('سجّل دخولك أولًا لإتمام الحجز مباشرة');
      router.push('/login?redirect=%2F');
      return;
    }

    if (!isBookableFixedTrip(selectedTrip, draft.bookingType, draft.seatCount)) {
      const msg = 'هذا الموعد لم يعد متاحًا بالسعة المطلوبة، يرجى اختيار موعد آخر.';
      setBookingError(msg);
      toast.error(msg);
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
      toast.success('تم تأكيد الحجز بنجاح');
      router.push(
        draft.paymentMethod === PaymentMethod.ONLINE
          ? `/bookings/${created.id}?pay=1`
          : `/bookings/${created.id}`,
      );
    } catch (err) {
      const msg = resolveCustomerErrorMessage(err, 'تعذر تأكيد الحجز، يرجى المحاولة مرة أخرى');
      setBookingError(msg);
      toast.error(msg);
    } finally {
      setBookingSubmitting(false);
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
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white"
            >
              المواعيد
            </Link>
            <Link
              href="/bookings"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white"
            >
              حجوزاتي
            </Link>
            <a
              href="#about-company"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white"
            >
              الأسطول
            </a>
            <a
              href="#contact-footer"
              className="inline-flex min-h-[44px] items-center rounded-control px-3 text-sm font-semibold text-[#CBD5E1] transition-colors hover:bg-white/10 hover:text-white"
            >
              تواصل معنا
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 md:flex">
              <a
                href="#quick-book"
                className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-control bg-[#EA580C] px-4 text-sm font-bold text-white transition-colors hover:bg-[#C2410C]"
              >
                احجز الآن
              </a>
              {isAuthenticated && user ? (
                <>
                  <Link
                    href={getDefaultRedirectPath(user.primaryRole)}
                    className="inline-flex min-h-[44px] items-center rounded-control border border-white/25 bg-white/10 px-3 text-sm font-semibold text-white transition-colors hover:bg-white/20"
                  >
                    <Bdi>{user.fullName}</Bdi>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-white hover:bg-white/10"
                    onClick={() => {
                      void logout().then(() => {
                        toast.info('تم تسجيل الخروج بنجاح');
                      });
                    }}
                  >
                    <DirectionalIcon icon={LogOut} directional size={18} />
                    <span>خروج</span>
                  </Button>
                </>
              ) : (
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-control border border-white/25 bg-white/5 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/15"
                >
                  تسجيل الدخول
                </Link>
              )}
            </div>

            {/* Mobile Radix Dialog Navigation Trigger */}
            <Dialog.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <Dialog.Trigger asChild>
                <button
                  type="button"
                  aria-label={mobileMenuOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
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
              </Dialog.Trigger>

              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-[#060E1B]/75 backdrop-blur-sm md:hidden" />
                <Dialog.Content
                  dir="rtl"
                  className="fixed inset-y-0 start-0 z-50 flex w-[85vw] max-w-sm flex-col justify-between bg-[#0B1F3A] p-6 text-white shadow-floating focus:outline-none md:hidden"
                >
                  <div>
                    <div className="flex items-center justify-between border-b border-white/10 pb-4">
                      <Dialog.Title className="font-display text-lg font-extrabold text-white">
                        {branding.companyName}
                      </Dialog.Title>
                      <Dialog.Close asChild>
                        <button
                          type="button"
                          aria-label="إغلاق القائمة"
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control border border-white/15 bg-white/5 text-white hover:bg-white/15"
                        >
                          <X size={20} aria-hidden="true" />
                        </button>
                      </Dialog.Close>
                    </div>
                    <Dialog.Description className="sr-only">
                      القائمة الرئيسية للتنقل السريع وحجز المواعيد
                    </Dialog.Description>

                    <nav aria-label="قائمة الهاتف" className="mt-6 flex flex-col gap-2">
                      <Link
                        href="/trips"
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex min-h-[48px] items-center rounded-control px-3 font-display text-xl font-bold text-white hover:bg-white/10 hover:text-[#38BDF8]"
                      >
                        المواعيد
                      </Link>
                      <a
                        href="#quick-book"
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex min-h-[48px] items-center rounded-control px-3 font-display text-xl font-bold text-white hover:bg-white/10 hover:text-[#38BDF8]"
                      >
                        احجز الآن
                      </a>
                      <Link
                        href="/bookings"
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex min-h-[48px] items-center rounded-control px-3 font-display text-xl font-bold text-white hover:bg-white/10 hover:text-[#38BDF8]"
                      >
                        حجوزاتي
                      </Link>
                      <a
                        href="#about-company"
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex min-h-[48px] items-center rounded-control px-3 font-display text-xl font-bold text-white hover:bg-white/10 hover:text-[#38BDF8]"
                      >
                        الأسطول
                      </a>
                    </nav>
                  </div>

                  <div className="border-t border-white/10 pt-4">
                    {isAuthenticated && user ? (
                      <Link
                        href={getDefaultRedirectPath(user.primaryRole)}
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex min-h-[48px] w-full items-center justify-center rounded-control bg-[#1653A8] px-4 text-base font-bold text-white"
                      >
                        <Bdi>{user.fullName}</Bdi>
                      </Link>
                    ) : (
                      <Link
                        href="/login"
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex min-h-[48px] w-full items-center justify-center rounded-control bg-[#EA580C] px-4 text-base font-bold text-white"
                      >
                        تسجيل الدخول
                      </Link>
                    )}
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </div>
        </div>
        <div
          aria-hidden="true"
          data-motion-progress="high-speed-route"
          className="h-[2px] w-full scale-x-0 bg-[#EA580C]"
        />
      </header>

      <main id="main-content">
        {/* SECTION 1 — Authoritative Hero Banner & 4 Feature Pillars */}
        <section
          aria-labelledby="landing-hero-title"
          className="relative flex min-h-[460px] flex-col justify-between bg-[#0B1F3A] text-white md:min-h-[520px]"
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

          <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-between px-4 pb-20 pt-10 sm:px-6 md:pb-24 md:pt-14">
            <motion.div
              data-hero-reveal
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="max-w-xl space-y-4"
            >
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
                احجز مقعدك أو مركبتك بسهولة بين محافظات مصر بمواعيد منتظمة وأسعار واضحة.
              </p>
              <div className="pt-2">
                <a
                  href="#quick-book"
                  className="inline-flex min-h-[50px] items-center gap-2 rounded-control bg-[#EA580C] px-7 text-base font-bold text-white shadow-floating transition-colors hover:bg-[#C2410C]"
                >
                  <span>احجز الآن</span>
                  <DirectionalIcon icon={ArrowRight} directional size={18} />
                </a>
              </div>
            </motion.div>

            {/* 4 Hero Value Pillars */}
            <div className="mt-10 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              {HERO_PILLARS.map((pillar, idx) => {
                const Icon = pillar.icon;
                return (
                  <motion.div
                    key={pillar.label}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, delay: idx * 0.05 }}
                    className="flex items-center gap-2.5 rounded-card border border-white/15 bg-[#071426]/85 px-3.5 py-3 text-xs font-bold text-white sm:text-sm"
                  >
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-[#1653A8] text-white">
                      <Icon size={16} strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="leading-snug">{pillar.label}</span>
                  </motion.div>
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
          className="relative z-20 mx-auto -mt-12 max-w-6xl scroll-mt-20 px-4 sm:-mt-14 sm:px-6"
        >
          <section
            aria-label="البحث المباشر عن المواعيد"
            className="overflow-hidden rounded-panel border border-[#0B1F3A]/12 bg-white shadow-floating"
          >
            <search className="block">
              <form onSubmit={handleQuickSearch}>
                {/* Radix UI RadioGroup Booking Mode Switch with animated Motion pill */}
                <div className="overflow-hidden border-b border-[#0B1F3A]/10 bg-[#EFF4FA]/70 px-4 py-3 sm:px-5">
                  <RadioGroup.Root
                    dir="rtl"
                    aria-label="نوع الحجز"
                    value={draft.bookingType}
                    onValueChange={(value) => {
                      updateDraft({
                        bookingType:
                          value === BookingType.FULL_VEHICLE
                            ? BookingType.FULL_VEHICLE
                            : BookingType.SEAT,
                      });
                    }}
                    className="relative flex flex-wrap items-center justify-center gap-2 overflow-hidden sm:justify-start"
                  >
                    {[
                      {
                        value: BookingType.SEAT,
                        label: 'حجز مقعد',
                        icon: Ticket,
                        activeClass: 'text-white',
                        pillColor: 'bg-[#1653A8]',
                      },
                      {
                        value: BookingType.FULL_VEHICLE,
                        label: 'العربية بالكامل',
                        icon: Users,
                        activeClass: 'text-white',
                        pillColor: 'bg-[#0B1F3A]',
                      },
                    ].map((opt) => {
                      const active = draft.bookingType === opt.value;
                      const Icon = opt.icon;
                      return (
                        <RadioGroup.Item
                          key={opt.value}
                          value={opt.value}
                          className={cn(
                            'relative inline-flex min-h-[44px] cursor-pointer items-center gap-2 overflow-hidden rounded-control border px-5 text-sm font-bold transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]',
                            active
                              ? `border-transparent ${opt.activeClass}`
                              : 'border-[#0B1F3A]/15 bg-white text-[#0B1F3A] hover:border-[#1653A8]',
                          )}
                        >
                          {active ? (
                            <motion.span
                              layoutId="booking-mode-pill"
                              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                              aria-hidden="true"
                              className={cn('absolute inset-0 z-0', opt.pillColor)}
                            />
                          ) : null}
                          <Icon size={16} strokeWidth={2} className="relative z-10" aria-hidden="true" />
                          <span className="relative z-10">{opt.label}</span>
                        </RadioGroup.Item>
                      );
                    })}
                  </RadioGroup.Root>
                </div>

                {/* Horizontal Search Bar Fields using Radix UI Select */}
                <div className="grid grid-cols-1 gap-3 p-4 sm:p-5 lg:grid-cols-12 lg:items-end">
                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-3">
                    <span id="landing-pickup-label" className="text-sm font-bold text-[#0B1F3A]">
                      من
                    </span>
                    <Select.Root
                      dir="rtl"
                      value={draft.pickupId}
                      onValueChange={(value) => updateDraft({ pickupId: value })}
                    >
                      <Select.Trigger
                        id="landing-pickup"
                        aria-labelledby="landing-pickup-label"
                        className="inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm font-semibold text-[#0B1F3A] transition-colors hover:border-[#1653A8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                      >
                        <Select.Value placeholder="اختر نقطة الانطلاق" />
                        <Select.Icon className="text-[#475569]">
                          <ChevronDown size={16} aria-hidden="true" />
                        </Select.Icon>
                      </Select.Trigger>
                      <Select.Portal>
                        <Select.Content
                          position="popper"
                          sideOffset={6}
                          className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-card border border-[#0B1F3A]/15 bg-white p-1.5 shadow-floating"
                        >
                          <Select.Viewport>
                            {CAIRO_PRESETS.map((preset) => (
                              <Select.Item
                                key={preset.id}
                                value={preset.id}
                                className="relative flex min-h-[44px] cursor-pointer select-none items-center justify-between gap-2 rounded-control px-3 text-sm font-semibold text-[#0B1F3A] outline-none data-[highlighted]:bg-[#EFF4FA] data-[highlighted]:text-[#1653A8]"
                              >
                                <Select.ItemText>{preset.nameAr}</Select.ItemText>
                                <Select.ItemIndicator>
                                  <Check size={15} className="text-[#1653A8]" aria-hidden="true" />
                                </Select.ItemIndicator>
                              </Select.Item>
                            ))}
                          </Select.Viewport>
                        </Select.Content>
                      </Select.Portal>
                    </Select.Root>
                  </div>

                  <div className="flex items-end justify-center lg:col-span-1">
                    <button
                      type="button"
                      onClick={handleSwapEndpoints}
                      aria-label="تبديل محطة الانطلاق والوجهة"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-input border border-[#0B1F3A]/15 bg-[#EFF4FA] text-[#1653A8] transition-colors hover:bg-[#DBEAFE]"
                    >
                      <motion.span
                        animate={{ rotate: swapCount * 180 }}
                        transition={{ duration: 0.25 }}
                        className="inline-flex"
                      >
                        <ArrowLeftRight size={17} strokeWidth={2} aria-hidden="true" />
                      </motion.span>
                    </button>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5 lg:col-span-3">
                    <span id="landing-destination-label" className="text-sm font-bold text-[#0B1F3A]">
                      إلى
                    </span>
                    <Select.Root
                      dir="rtl"
                      value={draft.destinationId}
                      onValueChange={(value) => updateDraft({ destinationId: value })}
                    >
                      <Select.Trigger
                        id="landing-destination"
                        aria-labelledby="landing-destination-label"
                        className="inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-input border border-[#0B1F3A]/20 bg-[#F8FAFC] px-3 text-sm font-semibold text-[#0B1F3A] transition-colors hover:border-[#1653A8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]"
                      >
                        <Select.Value placeholder="اختر الوجهة" />
                        <Select.Icon className="text-[#475569]">
                          <ChevronDown size={16} aria-hidden="true" />
                        </Select.Icon>
                      </Select.Trigger>
                      <Select.Portal>
                        <Select.Content
                          position="popper"
                          sideOffset={6}
                          className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-card border border-[#0B1F3A]/15 bg-white p-1.5 shadow-floating"
                        >
                          <Select.Viewport>
                            {CAIRO_PRESETS.map((preset) => (
                              <Select.Item
                                key={preset.id}
                                value={preset.id}
                                className="relative flex min-h-[44px] cursor-pointer select-none items-center justify-between gap-2 rounded-control px-3 text-sm font-semibold text-[#0B1F3A] outline-none data-[highlighted]:bg-[#EFF4FA] data-[highlighted]:text-[#1653A8]"
                              >
                                <Select.ItemText>{preset.nameAr}</Select.ItemText>
                                <Select.ItemIndicator>
                                  <Check size={15} className="text-[#1653A8]" aria-hidden="true" />
                                </Select.ItemIndicator>
                              </Select.Item>
                            ))}
                          </Select.Viewport>
                        </Select.Content>
                      </Select.Portal>
                    </Select.Root>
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
                      <span>عرض المواعيد</span>
                    </Button>
                  </div>
                </div>
              </form>
            </search>
          </section>
        </div>

        {/* SECTION 2 — Full-Width Clean Departures & Direct Inline Checkout */}
        <section
          id="fixed-routes-runway"
          aria-labelledby="fixed-routes-heading"
          className="mx-auto max-w-6xl scroll-mt-20 px-4 py-10 sm:px-6 sm:py-12"
        >
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#0B1F3A]/10 pb-4">
            <div className="space-y-1">
              <h2
                id="fixed-routes-heading"
                className="font-display text-xl font-extrabold text-[#0B1F3A] sm:text-2xl"
              >
                {selectedTrip ? 'تأكيد الحجز المباشر' : 'المواعيد المتاحة اليوم'}
              </h2>
              <p className="text-sm font-medium text-[#475569]">
                {searchApplied && !selectedTrip
                  ? `عرض النتائج لمسار ${selectedPickupNode.nameAr} ← ${selectedDestNode.nameAr}`
                  : 'اختر الموعد المناسب وأكمل الحجز مباشرة من هنا في خطوة واحدة.'}
              </p>
            </div>

            {selectedTrip ? (
              <button
                type="button"
                onClick={() => {
                  setBookingError(null);
                  updateDraft({ selectedTripId: null });
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-[#0B1F3A]/15 bg-white px-4 text-sm font-bold text-[#0B1F3A] shadow-control transition-colors hover:bg-[#EFF4FA]"
              >
                <DirectionalIcon icon={ArrowLeft} directional size={15} />
                <span>تغيير الموعد</span>
              </button>
            ) : (
              <Link
                href="/trips"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-[#0B1F3A]/12 bg-white px-4 text-sm font-bold text-[#1653A8] transition-colors hover:border-[#1653A8] hover:bg-[#EFF4FA]"
              >
                <span>عرض كل الخطوط</span>
                <DirectionalIcon icon={ArrowRight} directional size={15} />
              </Link>
            )}
          </div>

          {selectedTrip ? (
            <motion.form
              key={`checkout-${selectedTrip.id}`}
              data-testid="direct-booking-checkout"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              onSubmit={handleConfirmDirectBooking}
              className="grid gap-6 lg:grid-cols-12"
            >
                <div className="space-y-4 rounded-panel border border-[#0B1F3A]/12 bg-white p-5 shadow-card sm:p-6 lg:col-span-7">
                  {restoredFromDraft ? (
                    <p className="rounded-control border border-[#1653A8]/20 bg-[#EFF4FA] px-3.5 py-2.5 text-xs font-semibold text-[#1653A8]">
                      تم استعادة اختيارك لإتمام الحجز مباشرة.
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#0B1F3A]/10 pb-4">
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
                          <Bdi ltr mono className="font-semibold tabular-nums">
                            {formatCairoDateTime(selectedTrip.scheduledDepartureAt)}
                          </Bdi>
                        </span>
                        <span className="rounded-tag bg-[#E8F0FC] px-2.5 py-0.5 text-xs font-bold text-[#1653A8]">
                          {draft.bookingType === BookingType.FULL_VEHICLE
                            ? 'العربية بالكامل'
                            : `${draft.seatCount} ${draft.seatCount > 2 ? 'مقاعد' : draft.seatCount === 2 ? 'مقعدان' : 'مقعد'}`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Radix UI Payment Method RadioGroup */}
                  <div className="space-y-2">
                    <span id="direct-payment-label" className="block text-sm font-bold text-[#0B1F3A]">
                      طريقة الدفع
                    </span>
                    <RadioGroup.Root
                      dir="rtl"
                      aria-labelledby="direct-payment-label"
                      value={draft.paymentMethod}
                      onValueChange={(value) => {
                        updateDraft({
                          paymentMethod:
                            value === PaymentMethod.ONLINE ? PaymentMethod.ONLINE : PaymentMethod.CASH,
                        });
                      }}
                      className="relative grid grid-cols-1 gap-3 overflow-hidden sm:grid-cols-2"
                    >
                      <RadioGroup.Item
                        value={PaymentMethod.CASH}
                        className={cn(
                          'flex min-h-[52px] cursor-pointer items-center gap-3 rounded-card border px-4 py-2.5 text-start transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]',
                          draft.paymentMethod === PaymentMethod.CASH
                            ? 'border-[#1653A8] bg-[#EFF4FA] text-[#0B1F3A]'
                            : 'border-[#0B1F3A]/15 bg-white text-[#334155] hover:border-[#1653A8]',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            draft.paymentMethod === PaymentMethod.CASH
                              ? 'border-[#1653A8] bg-[#1653A8]'
                              : 'border-[#94A3B8] bg-white',
                          )}
                        >
                          {draft.paymentMethod === PaymentMethod.CASH ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          ) : null}
                        </span>
                        <Banknote size={18} className="shrink-0 text-[#1653A8]" aria-hidden="true" />
                        <span className="text-sm font-bold">نقدي (عند الركوب)</span>
                      </RadioGroup.Item>

                      <RadioGroup.Item
                        value={PaymentMethod.ONLINE}
                        className={cn(
                          'flex min-h-[52px] cursor-pointer items-center gap-3 rounded-card border px-4 py-2.5 text-start transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#EA580C]',
                          draft.paymentMethod === PaymentMethod.ONLINE
                            ? 'border-[#EA580C] bg-[#FFF7ED] text-[#0B1F3A]'
                            : 'border-[#0B1F3A]/15 bg-white text-[#334155] hover:border-[#EA580C]',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            draft.paymentMethod === PaymentMethod.ONLINE
                              ? 'border-[#EA580C] bg-[#EA580C]'
                              : 'border-[#94A3B8] bg-white',
                          )}
                        >
                          {draft.paymentMethod === PaymentMethod.ONLINE ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          ) : null}
                        </span>
                        <CreditCard size={18} className="shrink-0 text-[#EA580C]" aria-hidden="true" />
                        <span className="text-sm font-bold">دفع إلكتروني</span>
                      </RadioGroup.Item>
                    </RadioGroup.Root>
                  </div>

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
                </div>

                {/* Clean Summary & Confirm Column */}
                <div className="flex flex-col justify-between gap-4 rounded-panel border border-[#0B1F3A]/15 bg-[#0B1F3A] p-6 text-white shadow-panel lg:col-span-5">
                  <div className="space-y-4">
                    <p className="text-xs font-bold text-[#38BDF8]">ملخص الحجز</p>
                    <div className="flex items-baseline justify-between gap-2 border-b border-white/15 pb-4">
                      <span className="text-sm font-medium text-[#CBD5E1]">الإجمالي المستحق</span>
                      <div className="text-end">
                        <Bdi mono ltr className="font-display text-2xl font-black text-white tabular-nums">
                          {formatEgpCurrency(computedDirectPrice)}
                        </Bdi>
                        {isQuoteLoading ? (
                          <span className="block text-[11px] font-medium text-[#94A3B8]">
                            جارٍ مراجعة السعر
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <ul className="space-y-2 text-sm text-[#CBD5E1]">
                      <li className="flex items-center justify-between gap-2">
                        <span>نوع الحجز</span>
                        <span className="font-bold text-white">
                          {draft.bookingType === BookingType.FULL_VEHICLE ? 'العربية بالكامل' : 'مقعد'}
                        </span>
                      </li>
                      <li className="flex items-center justify-between gap-2">
                        <span>طريقة الدفع</span>
                        <span className="font-bold text-white">
                          {draft.paymentMethod === PaymentMethod.ONLINE ? 'دفع إلكتروني' : 'نقدي'}
                        </span>
                      </li>
                    </ul>
                  </div>

                  <div className="space-y-3">
                    {bookingError ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-control border border-[#FCA5A5]/40 bg-[#B91C1C]/20 px-3.5 py-2.5 text-sm font-semibold text-white"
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
                  </div>
                </div>
              </motion.form>
            ) : !scheduleLoaded ? (
              <motion.div
                key="loading-trips"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="grid gap-3 md:grid-cols-2"
                aria-busy="true"
                aria-label="جارٍ التحميل"
              >
                <SkeletonBlock className="h-24 w-full" />
                <SkeletonBlock className="h-24 w-full" />
              </motion.div>
            ) : orderedTrips.length > 0 ? (
              <motion.div
                key="trips-grid"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="grid gap-3 md:grid-cols-2"
              >
                {orderedTrips.slice(0, 6).map((trip, index) => {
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
                    <motion.article
                      key={trip.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: Math.min(index * 0.04, 0.2) }}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-card-lg border border-[#0B1F3A]/12 bg-white p-4 shadow-control transition-shadow hover:shadow-card"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                            <Bdi>
                              {trip.route?.nameAr ?? `${trip.originNameAr} — ${trip.destinationNameAr}`}
                            </Bdi>
                          </h3>
                          <span
                            className={cn(
                              'rounded-tag px-2 py-0.5 text-xs font-bold',
                              trip.availableSeats > 0
                                ? 'bg-[#E8F0FC] text-[#1653A8]'
                                : 'bg-[#F1F5F9] text-[#64748B]',
                            )}
                          >
                            {trip.availableSeats > 0
                              ? `متبقي ${trip.availableSeats}`
                              : 'مكتملة المقاعد'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[13px] font-medium text-[#334155]">
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock size={14} strokeWidth={1.75} aria-hidden="true" />
                            <Bdi ltr mono className="font-semibold tabular-nums">
                              {formatCairoDateTime(trip.scheduledDepartureAt)}
                            </Bdi>
                          </span>
                          <Bdi mono ltr className="font-bold text-[#1653A8] tabular-nums">
                            {formatEgpCurrency(estimatedTripTotal)}
                          </Bdi>
                        </div>
                      </div>

                      {isOpenForBooking ? (
                        <button
                          type="button"
                          onClick={() => handleSelectTripForDirectBooking(trip)}
                          aria-label={`احجز ${trip.route?.nameAr ?? trip.originNameAr}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-control bg-[#EA580C] px-4 text-sm font-bold text-white transition-colors hover:bg-[#C2410C]"
                        >
                          <span>احجز الآن</span>
                          <DirectionalIcon icon={ArrowRight} directional size={15} />
                        </button>
                      ) : (
                        <span className="inline-flex min-h-[44px] items-center rounded-control border border-[#0B1F3A]/15 px-3.5 text-xs font-semibold text-[#64748B]">
                          مكتملة
                        </span>
                      )}
                    </motion.article>
                  );
                })}
              </motion.div>
            ) : (
              <motion.div
                key="empty-trips"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex flex-col items-start justify-between gap-4 rounded-panel border border-[#0B1F3A]/12 bg-white p-6 shadow-control sm:flex-row sm:items-center"
              >
                <div className="space-y-2">
                  <p className="font-display text-base font-extrabold text-[#0B1F3A]">
                    لا توجد مواعيد مجدولة حاليًا
                  </p>
                  {routes.length > 0 ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {routes.slice(0, 4).map((route) => (
                        <span
                          key={route.id}
                          className="inline-flex items-center gap-1.5 rounded-tag border border-[#0B1F3A]/10 bg-[#EFF4FA] px-3 py-1 text-xs font-bold text-[#0B1F3A]"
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
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control bg-[#1653A8] px-5 text-sm font-bold text-white transition-colors hover:bg-[#0B1F3A]"
                >
                  <span>عرض الخطوط</span>
                  <DirectionalIcon icon={ArrowRight} directional size={15} />
                </Link>
              </motion.div>
            )}
        </section>

        {/* SECTION 3 — Fleet Tiers with Radix UI Tabs & Clean Capabilities */}
        <section
          id="about-company"
          aria-labelledby="fleet-tiers-heading"
          className="border-t border-[#0B1F3A]/10 bg-white py-10 sm:py-12"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <Tabs.Root
              dir="rtl"
              value={activeTierId}
              onValueChange={(value) => setActiveTierId(value as FleetTierSpec['id'])}
            >
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2
                    id="fleet-tiers-heading"
                    className="font-display text-xl font-extrabold text-[#0B1F3A] sm:text-2xl"
                  >
                    فئات الأسطول المتاحة
                  </h2>
                  <p className="mt-1 text-sm font-medium text-[#475569]">
                    اختر الفئة المناسبة لعدد الركاب وطريقة الحجز
                  </p>
                </div>

                <Tabs.List
                  aria-label="فئات الأسطول"
                  className="flex flex-nowrap gap-1 overflow-x-auto border-b border-[#0B1F3A]/10 pb-1"
                >
                  {FLEET_TIERS.map((tier) => {
                    const selected = tier.id === activeTierId;
                    return (
                      <Tabs.Trigger
                        key={tier.id}
                        value={tier.id}
                        onClick={() => setActiveTierId(tier.id)}
                        className={cn(
                          'relative min-h-[44px] shrink-0 px-4 py-2 text-sm font-bold transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1653A8]',
                          selected
                            ? 'text-[#1653A8]'
                            : 'text-[#475569] hover:text-[#0B1F3A]',
                        )}
                      >
                        <span>{tier.label}</span>
                        {selected ? (
                          <motion.span
                            layoutId="fleet-tier-underline"
                            transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                            aria-hidden="true"
                            className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-full bg-[#1653A8]"
                          />
                        ) : null}
                      </Tabs.Trigger>
                    );
                  })}
                </Tabs.List>
              </div>

              {FLEET_TIERS.map((tier) => (
                <Tabs.Content
                  key={tier.id}
                  value={tier.id}
                  className="mt-5 rounded-panel border border-[#0B1F3A]/12 bg-[#F8FAFC] p-5 focus:outline-none"
                >
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-3">
                        <Bus size={20} strokeWidth={2} className="text-[#1653A8]" aria-hidden="true" />
                        <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                          {tier.label}
                        </h3>
                        <span className="inline-flex items-center gap-1 rounded-tag border border-[#0B1F3A]/10 bg-white px-2.5 py-0.5 text-xs font-bold text-[#0B1F3A]">
                          <Users size={13} strokeWidth={1.75} aria-hidden="true" />
                          <Bdi mono ltr>{tier.capacitySeats} مقاعد</Bdi>
                        </span>
                      </div>
                      <p className="text-sm font-medium text-[#475569]">{tier.summary}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        updateDraft({ bookingType: tier.bookingType });
                        toast.success(`تم تحديد ${tier.label} للحجز`);
                        scrollToSection('quick-book');
                      }}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control bg-[#EA580C] px-6 text-sm font-bold text-white transition-colors hover:bg-[#C2410C]"
                    >
                      <span>اختر هذه الفئة</span>
                      <DirectionalIcon icon={ArrowRight} directional size={16} />
                    </button>
                  </motion.div>
                </Tabs.Content>
              ))}
            </Tabs.Root>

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
              احجز الآن
            </a>
            <Link href="/trips" className="inline-flex min-h-[44px] items-center font-semibold text-[#CBD5E1] hover:text-white">
              المواعيد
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
          <span>المواعيد</span>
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

'use client';

import {
  BookingStatus,
  formatEgpCurrency,
  GpsSource,
  LocationFreshness,
  PaymentStatus,
  TelemetryMode,
  TripRequestStatus,
  TripStatus,
} from '@smart-fleet/shared';
import { ArrowLeft, ChevronRight, Compass, MapPin, Phone, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  AdminDrawerShell,
  Bdi,
  BookingStickyCta,
  BottomSheet,
  Button,
  ConnectionBanner,
  DirectionalIcon,
  DriverBottomNav,
  EmptyState,
  ErrorState,
  FreshnessBadge,
  ResponsiveDataView,
  SkeletonBlock,
  StatusBadge,
  SuccessState,
  type BottomSheetSnap,
  type ConnectionBannerState,
  type DataColumn,
} from '@/components/primitives';
import { BrandMark } from '@/components/ui/BrandMark';

interface SampleFleetRow {
  id: string;
  plate: string;
  route: string;
  freshness: LocationFreshness;
  positionSource?: GpsSource | null;
  manualZoneNameAr?: string | null;
  telemetryMode: TelemetryMode;
  tripStatus: TripStatus;
  bookingStatus: BookingStatus;
  fareEgp: string;
  recordedAt: string | null;
}

const REFERENCE_NOW = '2026-12-12T12:15:30Z';

const PALETTE_SWATCHES = [
  { name: 'أرضية الخرسانة النهارية', hex: '#F4F5F3', token: '--bg-canvas' },
  { name: 'شريط الجرافيت الداكن', hex: '#111413', token: '--bg-sidebar' },
  { name: 'الزمرد التشغيلي النهاري', hex: '#0D6B4F', token: '--accent-primary' },
  { name: 'الزمرد التشغيلي الليلي', hex: '#22A87E', token: '--accent-primary (dark)' },
] as const;

const SAMPLE_FLEET_ROWS: readonly SampleFleetRow[] = [
  {
    id: 'trip-101',
    plate: 'أ ب ج 4821',
    route: 'المعادي — التجمع الخامس',
    freshness: LocationFreshness.LIVE,
    positionSource: GpsSource.MANUAL_ADMIN,
    manualZoneNameAr: 'محطة المعادي',
    telemetryMode: TelemetryMode.MANUAL,
    tripStatus: TripStatus.IN_PROGRESS,
    bookingStatus: BookingStatus.CONFIRMED,
    fareEgp: '145.00',
    recordedAt: '2026-12-12T12:10:00Z',
  },
  {
    id: 'trip-102',
    plate: 'س ص ع 9104',
    route: 'مدينة نصر — 6 أكتوبر',
    freshness: LocationFreshness.LIVE,
    positionSource: GpsSource.MANUAL_DRIVER,
    manualZoneNameAr: 'محطة رمسيس',
    telemetryMode: TelemetryMode.MANUAL,
    tripStatus: TripStatus.READY,
    bookingStatus: BookingStatus.PENDING,
    fareEgp: '210.50',
    recordedAt: '2026-12-12T12:13:30Z',
  },
  {
    id: 'trip-103',
    plate: 'ق ط ن 3370',
    route: 'الزمالك — مطار القاهرة',
    freshness: LocationFreshness.LIVE,
    positionSource: GpsSource.ITRACK_POLL,
    manualZoneNameAr: null,
    telemetryMode: TelemetryMode.GPS,
    tripStatus: TripStatus.SCHEDULED,
    bookingStatus: BookingStatus.AWAITING_APPROVAL,
    fareEgp: '680.00',
    recordedAt: '2026-12-12T12:15:16Z',
  },
];

const FLEET_COLUMNS: readonly DataColumn<SampleFleetRow>[] = [
  {
    key: 'plate',
    header: 'المركبة',
    primary: true,
    render: (row) => (
      <div className="flex flex-col gap-0.5">
        <Bdi mono className="font-semibold text-primary">
          {row.plate}
        </Bdi>
        <span className="text-[13px] text-secondary">{row.route}</span>
      </div>
    ),
  },
  {
    key: 'freshness',
    header: 'حالة الموقع والتتبع',
    render: (row) => (
      <FreshnessBadge
        freshness={row.freshness}
        positionSource={row.positionSource}
        manualZoneNameAr={row.manualZoneNameAr}
        telemetryMode={row.telemetryMode}
        recordedAt={row.recordedAt}
        now={REFERENCE_NOW}
        showCairoTime={false}
      />
    ),
  },
  {
    key: 'tripStatus',
    header: 'حالة الرحلة',
    render: (row) => <StatusBadge domain="trip" status={row.tripStatus} />,
  },
  {
    key: 'bookingStatus',
    header: 'الحجز',
    render: (row) => <StatusBadge domain="booking" status={row.bookingStatus} />,
  },
  {
    key: 'fareEgp',
    header: 'الأجرة',
    numeric: true,
    render: (row) => (
      <Bdi mono className="font-semibold">
        {formatEgpCurrency(row.fareEgp, 'ar-EG')}
      </Bdi>
    ),
  },
];

export function DesignSystemShowcase() {
  const [globalTheme, setGlobalTheme] = useState<'light' | 'dark'>('light');
  const [driverDark, setDriverDark] = useState(false);
  const [activeAdminHref, setActiveAdminHref] = useState('/admin/trips');
  const [activeDriverHref, setActiveDriverHref] = useState('/driver');
  const [sheetSnap, setSheetSnap] = useState<BottomSheetSnap>('half');
  const [connectionState, setConnectionState] = useState<ConnectionBannerState>('reconnecting');
  const [phoneInput, setPhoneInput] = useState('01012345678');
  const [lastActionNote, setLastActionNote] = useState('لم يُنفذ إجراء تجريبي بعد');

  useEffect(() => {
    const root = document.documentElement;
    if (globalTheme === 'dark') {
      root.setAttribute('data-theme', 'dark');
    } else {
      root.removeAttribute('data-theme');
    }
    return () => {
      root.removeAttribute('data-theme');
    };
  }, [globalTheme]);

  return (
    <AdminDrawerShell
      activeHref={activeAdminHref}
      pageTitle="نظام التصميم والمكونات الأساسية"
      onNavigate={(href) => {
        setActiveAdminHref(href);
        setLastActionNote(`تم اختيار القسم الإداري: ${href}`);
      }}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-tag px-2.5 py-1 text-[13px] font-medium"
            style={{
              backgroundColor: 'var(--status-info-bg)',
              color: 'var(--status-info)',
            }}
          >
            <DirectionalIcon icon={Compass} size={18} />
            <span>وضع التشغيل: يدوي</span>
          </span>
          <Button
            size="sm"
            variant={globalTheme === 'light' && !driverDark ? 'primary' : 'outline'}
            onClick={() => {
              setGlobalTheme('light');
              setDriverDark(false);
            }}
          >
            الوضع النهاري
          </Button>
          <Button
            size="sm"
            variant={globalTheme === 'dark' ? 'primary' : 'outline'}
            onClick={() => {
              setGlobalTheme('dark');
              setDriverDark(true);
            }}
          >
            الوضع الليلي
          </Button>
          <Button
            size="sm"
            variant={driverDark ? 'signal' : 'outline'}
            onClick={() => {
              setDriverDark(true);
            }}
          >
            الوضع الليلي للسائق
          </Button>
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-hairline bg-raised px-3 text-sm font-medium text-primary transition-colors duration-fast ease-standard hover:bg-card"
          >
            <DirectionalIcon icon={ArrowLeft} directional size={18} />
            <span>الرئيسية</span>
          </Link>
        </div>
      }
    >
      <main id="main-content" className="mx-auto flex max-w-6xl flex-col gap-8">
        <ConnectionBanner
          state={connectionState}
          showWhenOnline
          onRetry={() => {
            setConnectionState('online');
            setLastActionNote('تمت استعادة الاتصال اللحظي');
          }}
        />

        {/* Honed Concrete & Transit Emerald Identity & BrandMark */}
        <section
          aria-labelledby="identity-tokens-heading"
          className="rounded-panel border border-hairline bg-card p-5 shadow-card"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <h2
                id="identity-tokens-heading"
                className="font-display text-2xl font-semibold leading-[1.3] text-primary"
              >
                منظومة الخرسانة المصقولة والزمرد التشغيلي
              </h2>
              <p className="mt-2 text-sm text-secondary">
                تباين واضح تحت ضوء النهار والوضع الليلي مع تشغيل يدوي صريح وإحداثيات خطوط القاهرة الكبرى.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 rounded-card border border-hairline bg-canvas px-3 py-2">
                <BrandMark size="sm" surface="concrete" alt="شعار هاي سبيد على الخلفية الفاتحة" />
                <span className="text-[13px] font-medium text-primary">خلفية نهارية</span>
              </div>
              <div className="flex items-center gap-2 rounded-card border border-sidebar-border bg-sidebar px-3 py-2">
                <BrandMark size="sm" surface="graphite" alt="شعار هاي سبيد على الجرافيت الداكن" />
                <span className="text-[13px] font-medium text-sidebar-text">جرافيت داكن</span>
              </div>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PALETTE_SWATCHES.map((swatch) => (
              <div
                key={swatch.hex}
                className="flex items-center gap-3 rounded-card border border-hairline bg-canvas p-3"
              >
                <span
                  aria-hidden="true"
                  className="h-10 w-10 shrink-0 rounded-control border border-hairline"
                  style={{ backgroundColor: swatch.hex }}
                />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-primary">{swatch.name}</div>
                  <div className="text-[13px] text-muted">
                    <Bdi ltr mono>
                      {swatch.hex}
                    </Bdi>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Operational QA Feedback Strip */}
        <section
          aria-labelledby="qa-status-heading"
          className="rounded-card border border-hairline bg-card p-4 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="qa-status-heading" className="text-base font-semibold text-primary">
                لوحة فحص المظهر والاتصال
              </h2>
              <p className="mt-1 text-sm text-secondary">{lastActionNote}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setConnectionState('online')}>
                متصل
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConnectionState('reconnecting')}>
                إعادة المزامنة
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConnectionState('offline')}>
                غير متصل
              </Button>
            </div>
          </div>
        </section>

        {/* Typography, Bdi, Icons & Scoped LTR Inputs */}
        <section
          aria-labelledby="rtl-typography-heading"
          className="rounded-card border border-hairline bg-card p-5 shadow-card"
        >
          <h2 id="rtl-typography-heading" className="text-lg font-semibold text-primary">
            الخطوط العربية، العزل ثنائي الاتجاه والأيقونات
          </h2>
          <div className="mt-4 grid gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              <p className="font-display text-lg font-normal text-primary">
                خط العناوين العام (<Bdi ltr>Noto Kufi Arabic</Bdi>) لصفحة الانطلاق
              </p>
              <p className="text-sm text-secondary">
                رمز الحجز <Bdi mono ltr>#BK-1042</Bdi> للخط المتجه من المعادي إلى التجمع الخامس،
                ومؤشر التغيير اليومي <Bdi mono ltr>+12%</Bdi> مع رقم لوحة <Bdi mono>أ ب ج 4821</Bdi>.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <Button variant="primary" size="md">
                  <DirectionalIcon icon={ArrowLeft} directional size={18} />
                  <span>عودة مع عكس RTL</span>
                </Button>
                <Button variant="secondary" size="md">
                  <span>متابعة</span>
                  <DirectionalIcon icon={ChevronRight} directional size={18} />
                </Button>
                <Button variant="outline" size="md">
                  <DirectionalIcon icon={MapPin} size={18} />
                  <span>أيقونة غير معكوسة</span>
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="qa-phone" className="text-sm font-medium text-primary">
                رقم الهاتف المصري (<Bdi ltr>dir=&quot;ltr&quot;</Bdi> بمحاذاة البداية اليمنى)
              </label>
              <span id="qa-phone-hint" className="text-[13px] text-muted">
                مثال: <Bdi ltr mono>01012345678</Bdi> — يبقى الإدخال من اليسار لليمين مع محاذاة يمين
                في RTL
              </span>
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute start-3 text-muted">
                  <DirectionalIcon icon={Phone} size={18} />
                </span>
                <input
                  id="qa-phone"
                  type="tel"
                  dir="ltr"
                  inputMode="tel"
                  aria-describedby="qa-phone-hint"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-input border border-hairline bg-card pe-3 ps-10 font-mono text-base text-primary tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2 border-t border-hairline pt-4">
            <Button variant="primary">أساسي</Button>
            <Button variant="signal">إجراء عاجل</Button>
            <Button variant="secondary">ثانوي</Button>
            <Button variant="outline">محدد</Button>
            <Button variant="ghost">شفاف</Button>
            <Button variant="danger">إلغاء الحجز</Button>
          </div>
        </section>

        {/* Honest Manual Telemetry & Decoupled Status Pills */}
        <section
          aria-labelledby="status-tokens-heading"
          className="rounded-card border border-hairline bg-card p-5 shadow-card"
        >
          <h2 id="status-tokens-heading" className="text-lg font-semibold text-primary">
            شارات التتبع والتحديث اليدوي والحالات التشغيلية المنفصلة
          </h2>

          <div className="mt-4 flex flex-wrap gap-2">
            <FreshnessBadge
              freshness={LocationFreshness.LIVE}
              positionSource={GpsSource.MANUAL_ADMIN}
              manualZoneNameAr="محطة المعادي"
              lastUpdatedAt="2026-12-12T12:10:00Z"
              now={REFERENCE_NOW}
            />
            <FreshnessBadge
              freshness={LocationFreshness.LIVE}
              positionSource={GpsSource.MANUAL_DRIVER}
              manualZoneNameAr="محطة رمسيس"
              lastUpdatedAt="2026-12-12T12:13:30Z"
              now={REFERENCE_NOW}
            />
            <FreshnessBadge
              freshness={LocationFreshness.LIVE}
              telemetryMode={TelemetryMode.GPS}
              positionSource={GpsSource.ITRACK_POLL}
              recordedAt="2026-12-12T12:15:16Z"
              now={REFERENCE_NOW}
            />
            <FreshnessBadge
              freshness={LocationFreshness.UNKNOWN}
              telemetryMode={TelemetryMode.UNPINNED}
              recordedAt={null}
              now={REFERENCE_NOW}
            />
            <FreshnessBadge
              freshness={LocationFreshness.STALE}
              telemetryMode={TelemetryMode.GPS}
              recordedAt="2026-12-12T12:11:30Z"
              now={REFERENCE_NOW}
            />
            <FreshnessBadge
              freshness={LocationFreshness.OFFLINE}
              telemetryMode={TelemetryMode.GPS}
              recordedAt="2026-12-12T11:45:00Z"
              now={REFERENCE_NOW}
            />
          </div>

          <div className="mt-4 grid gap-4 border-t border-hairline pt-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-muted">مصدر الموقع</span>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge domain="telemetry" status="MANUAL_ADMIN" />
                <StatusBadge domain="telemetry" status="MANUAL_DRIVER" />
                <StatusBadge domain="telemetry" status="GPS" />
                <StatusBadge domain="telemetry" status="UNPINNED" />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-muted">حالة الحجز</span>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge domain="booking" status={BookingStatus.PENDING} />
                <StatusBadge domain="booking" status={BookingStatus.AWAITING_APPROVAL} />
                <StatusBadge domain="booking" status={BookingStatus.CONFIRMED} />
                <StatusBadge domain="booking" status={BookingStatus.CANCELLED} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-muted">حالة الدفع</span>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge domain="payment" status={PaymentStatus.UNPAID} />
                <StatusBadge domain="payment" status={PaymentStatus.PENDING} />
                <StatusBadge domain="payment" status={PaymentStatus.PAID} />
                <StatusBadge domain="payment" status={PaymentStatus.FAILED} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-muted">حالة الرحلة</span>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge domain="trip" status={TripStatus.SCHEDULED} />
                <StatusBadge domain="trip" status={TripStatus.READY} />
                <StatusBadge domain="trip" status={TripStatus.IN_PROGRESS} />
                <StatusBadge domain="trip" status={TripStatus.COMPLETED} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-muted">الطلب المرن</span>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge domain="tripRequest" status={TripRequestStatus.OPEN} />
                <StatusBadge domain="tripRequest" status={TripRequestStatus.ACCEPTED} />
                <StatusBadge domain="tripRequest" status={TripRequestStatus.EXPIRED} />
              </div>
            </div>
          </div>
        </section>

        {/* Customer Primitives: BottomSheet & BookingStickyCta */}
        <section id="customer-primitives" aria-labelledby="customer-primitives-heading">
          <h2 id="customer-primitives-heading" className="text-lg font-semibold text-primary">
            مكونات العميل: اللوح السفلي وشريط التأكيد المثبت
          </h2>
          <div className="mt-4 overflow-hidden rounded-card-lg border border-hairline bg-raised p-4">
            <BottomSheet
              snap={sheetSnap}
              onSnapChange={setSheetSnap}
              title="المركبات المتاحة نحو التجمع الخامس"
              subtitle="3 مركبات"
              footer={
                <BookingStickyCta
                  position="static"
                  amount="145.00"
                  ctaLabel="متابعة حجز المقعد"
                  hintText="حجز مؤقت لمدة 10 دقائق"
                  onConfirm={() => setLastActionNote('تم الضغط على متابعة الحجز (145.00 ج.م)')}
                />
              }
            >
              <div className="flex flex-col gap-3">
                {SAMPLE_FLEET_ROWS.slice(0, 2).map((item) => (
                  <article
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-card p-4 shadow-control"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-tag bg-accent-primary-subtle px-2 py-0.5 text-[13px] font-medium text-accent-primary">
                          خط ثابت
                        </span>
                        <Bdi mono className="text-sm font-medium text-primary">
                          {item.plate}
                        </Bdi>
                      </div>
                      <div className="mt-1 text-sm text-secondary">{item.route}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <FreshnessBadge
                        freshness={item.freshness}
                        positionSource={item.positionSource}
                        manualZoneNameAr={item.manualZoneNameAr}
                        telemetryMode={item.telemetryMode}
                        recordedAt={item.recordedAt}
                        now={REFERENCE_NOW}
                        showCairoTime={false}
                      />
                      <span className="text-base font-semibold text-primary tabular-nums">
                        <Bdi mono>{formatEgpCurrency(item.fareEgp, 'ar-EG')}</Bdi>
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </BottomSheet>
          </div>
        </section>

        {/* Driver Surface & 4-Tab BottomNav */}
        <section id="driver-primitives" aria-labelledby="driver-primitives-heading">
          <h2 id="driver-primitives-heading" className="text-lg font-semibold text-primary">
            بيئة السائق: تباين المقصورة والتنقل السفلي
          </h2>
          <div
            data-testid="driver-surface-preview"
            data-surface="driver"
            data-theme={driverDark ? 'dark' : undefined}
            className="mt-4 overflow-hidden rounded-card-lg border border-hairline bg-canvas text-primary shadow-card"
          >
            <div className="flex flex-col gap-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-card p-4">
                <div>
                  <div className="text-[13px] text-muted">الرحلة النشطة</div>
                  <div className="mt-1 text-base font-semibold text-primary">
                    المعادي ← التجمع الخامس (<Bdi mono>أ ب ج 4821</Bdi>)
                  </div>
                </div>
                <StatusBadge domain="trip" status={TripStatus.READY} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Button
                  size="driver"
                  variant="primary"
                  fullWidth
                  onClick={() => setLastActionNote('تم تفعيل إجراء السائق: بدء الرحلة')}
                >
                  بدء الرحلة
                </Button>
                <Button
                  size="driver"
                  variant="signal"
                  fullWidth
                  onClick={() => setLastActionNote('تم تفعيل إجراء السائق: تأكيد استلام النقدية')}
                >
                  تأكيد استلام النقدية
                </Button>
              </div>
            </div>

            <DriverBottomNav
              fixed={false}
              activeHref={activeDriverHref}
              requestsCount={3}
              onNavigate={(href) => {
                setActiveDriverHref(href);
                setLastActionNote(`تم التبديل في قائمة السائق إلى: ${href}`);
              }}
            />
          </div>
        </section>

        {/* Admin ResponsiveDataView (@container Table -> Mobile Cards) */}
        <section id="admin-primitives" aria-labelledby="admin-table-heading">
          <h2 id="admin-table-heading" className="mb-3 text-lg font-semibold text-primary">
            جدول الإدارة المتجاوب (<Bdi ltr>@container</Bdi> من جدول إلى بطاقات)
          </h2>
          <ResponsiveDataView
            caption="متابعة المركبات والرحلات الجارية"
            columns={FLEET_COLUMNS}
            rows={SAMPLE_FLEET_ROWS}
            getRowKey={(row) => row.id}
            renderRowActions={(row) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setLastActionNote(`عرض تفاصيل المركبة: ${row.plate}`)}
              >
                <DirectionalIcon icon={Search} size={18} />
                <span>معاينة</span>
              </Button>
            )}
          />
        </section>

        {/* Skeleton & Feedback States */}
        <section aria-labelledby="states-heading">
          <h2 id="states-heading" className="mb-3 text-lg font-semibold text-primary">
            حالات التحميل والفراغ والخطأ والنجاح
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-3 rounded-card border border-hairline bg-card p-5 shadow-card">
              <span className="text-sm font-semibold text-primary">
                حافظة مساحة التحميل (<Bdi ltr>SkeletonBlock</Bdi>)
              </span>
              <SkeletonBlock variant="text" lines={2} />
              <SkeletonBlock variant="row" />
              <SkeletonBlock variant="card" />
            </div>

            <div className="flex flex-col gap-4">
              <EmptyState
                title="لا توجد رحلات مطابقة لهذا المسار حالياً"
                description="يمكنك تعديل وقت الانطلاق أو إرسال طلب رحلة مرنة للسائقين القريبين."
                actionLabel="تعديل البحث"
                onAction={() => setLastActionNote('تم اختيار تعديل البحث')}
              />
              <ErrorState
                title="تم حجز آخر مقعد متاح للتو"
                description="حدّث قائمة المركبات لعرض المقاعد والرحلات البديلة المتاحة الآن."
                retryLabel="تحديث المركبات المتاحة"
                onRetry={() => setLastActionNote('تم تحديث المركبات المتاحة')}
              />
              <SuccessState
                title="تم تأكيد الحجز بنجاح"
                description="يمكنك متابعة موقع المركبة الفعلي من شاشة تتبع الرحلة."
              />
            </div>
          </div>
        </section>
      </main>
    </AdminDrawerShell>
  );
}

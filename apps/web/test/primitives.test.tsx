import { act, fireEvent, render, screen } from '@testing-library/react';
import { ArrowLeft, MapPin } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import {
  BOOKING_STATUS_META,
  BookingStatus,
  LOCATION_FRESHNESS_META,
  LocationFreshness,
  PAYMENT_STATUS_META,
  PaymentStatus,
  TRIP_REQUEST_STATUS_META,
  TRIP_STATUS_META,
  TripRequestStatus,
  TripStatus,
} from '@smart-fleet/shared';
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
} from '../src/components/primitives';

describe('Button & Bdi & DirectionalIcon', () => {
  it('renders all Button variants and enforces >=44px touch safety', () => {
    const variants = ['primary', 'signal', 'secondary', 'outline', 'ghost', 'danger'] as const;
    for (const variant of variants) {
      const { unmount } = render(<Button variant={variant}>حجز</Button>);
      const btn = screen.getByRole('button', { name: 'حجز' });
      expect(btn).toHaveAttribute('type', 'button');
      expect(btn.className).toContain('min-h-[44px]');
      unmount();
    }

    render(<Button size="driver">بدء الرحلة</Button>);
    expect(screen.getByRole('button', { name: 'بدء الرحلة' }).className).toContain('min-h-[56px]');
  });

  it('isolates mixed directional values in Bdi with optional ltr and tabular mono', () => {
    render(
      <p>
        نسبة التغيير <Bdi ltr mono>+12%</Bdi>
      </p>,
    );
    const bdi = screen.getByText('+12%');
    expect(bdi.tagName.toLowerCase()).toBe('bdi');
    expect(bdi).toHaveAttribute('dir', 'ltr');
    expect(bdi.className).toContain('font-mono');
    expect(bdi.className).toContain('tabular-nums');
  });

  it('renders DirectionalIcon with 1.5px stroke and applies .icon-directional only when directional', () => {
    const { container } = render(
      <div>
        <DirectionalIcon icon={ArrowLeft} directional label="رجوع" />
        <DirectionalIcon icon={MapPin} />
      </div>,
    );

    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(2);
    expect(svgs[0]).toHaveAttribute('stroke-width', '1.5');
    expect(svgs[0]?.getAttribute('class')).toContain('icon-directional');
    expect(svgs[0]).toHaveAttribute('aria-label', 'رجوع');

    expect(svgs[1]).toHaveAttribute('aria-hidden', 'true');
    expect(svgs[1]?.getAttribute('class') ?? '').not.toContain('icon-directional');
  });
});

describe('FreshnessBadge & StatusBadge & ConnectionBanner', () => {
  it('renders all 4 LocationFreshness badges from @smart-fleet/shared without duplicate UNKNOWN text or 12px mono on Arabic prose', () => {
    const now = new Date('2026-12-08T12:00:30Z');
    const recordedAt = new Date('2026-12-08T12:00:10Z');

    for (const freshness of Object.values(LocationFreshness)) {
      const { container, unmount } = render(
        <FreshnessBadge freshness={freshness} recordedAt={recordedAt} now={now} />,
      );
      expect(screen.getByText(LOCATION_FRESHNESS_META[freshness].labelAr)).toBeInTheDocument();
      expect(container.innerHTML).not.toContain('animate-pulse');

      const relativeEl = screen.getByText('منذ 20 ثانية');
      expect(relativeEl.className).not.toContain('font-mono');
      expect(relativeEl.className).not.toContain('text-[12px]');
      expect(relativeEl.closest('span')?.className ?? '').toContain('text-[13px]');

      const monoBdis = container.querySelectorAll('bdi.font-mono');
      expect(monoBdis.length).toBeGreaterThan(0);
      unmount();
    }

    const { unmount } = render(
      <FreshnessBadge freshness={LocationFreshness.UNKNOWN} recordedAt={null} now={now} />,
    );
    expect(screen.getAllByText(/لا توجد إشارة/)).toHaveLength(1);
    unmount();
  });

  it('renders Booking, Payment, Trip, and TripRequest statuses using shared Arabic labels', () => {
    render(
      <div>
        <StatusBadge domain="booking" status={BookingStatus.CONFIRMED} />
        <StatusBadge domain="payment" status={PaymentStatus.PAID} />
        <StatusBadge domain="trip" status={TripStatus.IN_PROGRESS} />
        <StatusBadge domain="tripRequest" status={TripRequestStatus.OPEN} />
      </div>,
    );

    expect(screen.getByText(BOOKING_STATUS_META.CONFIRMED.labelAr)).toBeInTheDocument();
    expect(screen.getByText(PAYMENT_STATUS_META.PAID.labelAr)).toBeInTheDocument();
    expect(screen.getByText(TRIP_STATUS_META.IN_PROGRESS.labelAr)).toBeInTheDocument();
    expect(screen.getByText(TRIP_REQUEST_STATUS_META.OPEN.labelAr)).toBeInTheDocument();
  });

  it('announces reconnecting politely and offline assertively with retry callback', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ConnectionBanner state="reconnecting" />);
    const polite = screen.getByRole('status');
    expect(polite).toHaveAttribute('aria-live', 'polite');

    rerender(<ConnectionBanner state="offline" onRetry={onRetry} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('aria-live', 'assertive');
    fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('BottomSheet & BookingStickyCta & DriverBottomNav', () => {
  it('cycles BottomSheet snaps via tap and ArrowUp/ArrowDown keys with WCAG 2.5.7 live announcements', () => {
    const onSnapChange = vi.fn();
    render(
      <BottomSheet title="الرحلات المتاحة" onSnapChange={onSnapChange}>
        <p>محتوى النتائج</p>
      </BottomSheet>,
    );

    const sheet = screen.getByTestId('bottom-sheet');
    expect(sheet).toHaveAttribute('data-snap', 'half');
    expect(sheet.className).toContain('max-h-[90svh]');
    expect(sheet.className).not.toContain('transition-[height]');
    expect(sheet.className).not.toContain('min-h-[300px]');
    expect(sheet.className).not.toContain('min-h-[420px]');

    const handle = screen.getByRole('button', { name: /تغيير ارتفاع/ });
    expect(handle.className).toContain('min-h-[44px]');
    const chevronClass = handle.querySelector('svg')?.getAttribute('class') ?? '';
    expect(chevronClass).toContain('motion-safe:transition-transform');

    // Tap cycles half -> expanded -> collapsed -> half
    fireEvent.click(handle);
    expect(sheet).toHaveAttribute('data-snap', 'expanded');
    expect(onSnapChange).toHaveBeenLastCalledWith('expanded');

    fireEvent.click(handle);
    expect(sheet).toHaveAttribute('data-snap', 'collapsed');

    // Keyboard stepping ArrowUp steps collapsed -> half -> expanded
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(sheet).toHaveAttribute('data-snap', 'half');
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(sheet).toHaveAttribute('data-snap', 'collapsed');
  });

  it('renders BookingStickyCta with Western-digit EGP fare, 48px primary button, and avoids double safe-area inset when static', () => {
    const onConfirm = vi.fn();
    const { rerender } = render(
      <BookingStickyCta
        amount="145.00"
        ctaLabel="تأكيد الحجز"
        hintText="حجز مؤقت لمدة 10 دقائق"
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText(/145\.00/)).toBeInTheDocument();
    expect(screen.getByText('حجز مؤقت لمدة 10 دقائق')).toBeInTheDocument();
    expect(screen.getByTestId('booking-sticky-cta').style.paddingBlockEnd).toContain(
      'env(safe-area-inset-bottom',
    );
    const cta = screen.getByRole('button', { name: 'تأكيد الحجز' });
    expect(cta.className).toContain('min-h-[48px]');
    fireEvent.click(cta);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rerender(
      <BookingStickyCta
        position="static"
        amount="145.00"
        ctaLabel="تأكيد الحجز"
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByTestId('booking-sticky-cta').style.paddingBlockEnd).not.toContain(
      'env(safe-area-inset-bottom',
    );
  });

  it('renders DriverBottomNav with all 4 Arabic tabs, >=44px targets, and aria-current="page"', () => {
    render(<DriverBottomNav activeHref="/driver/requests" requestsCount={3} />);

    const nav = screen.getByRole('navigation', { name: 'تنقل السائق' });
    expect(nav).toBeInTheDocument();

    const labels = ['الرحلة الحالية', 'الطلبات', 'التحصيل', 'حسابي'];
    for (const label of labels) {
      const link = screen.getByRole('link', { name: new RegExp(label) });
      expect(link.className).toContain('min-h-[44px]');
      expect(link.className).toContain('min-w-[44px]');
    }

    expect(screen.getByRole('link', { name: /الطلبات/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: /الرحلة الحالية/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('3')).toBeInTheDocument();
  });
});

describe('AdminDrawerShell & ResponsiveDataView & SkeletonStates', () => {
  it('renders all 19 Admin nav items across 4 groups, keeps desktop aside outside dialog without width transition, and handles Escape, drag-out guard, and >=1024px resize', () => {
    const showModalSpy = vi.fn(function mockShowModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    const closeSpy = vi.fn(function mockClose(this: HTMLDialogElement) {
      this.removeAttribute('open');
    });
    HTMLDialogElement.prototype.showModal = showModalSpy;
    HTMLDialogElement.prototype.close = closeSpy;

    const mediaChangeHandlers: Array<(event: MediaQueryListEvent) => void> = [];
    const matchMediaMock = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn((_type: string, cb: (event: MediaQueryListEvent) => void) => {
        mediaChangeHandlers.push(cb);
      }),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMediaMock);

    try {
      render(
        <AdminDrawerShell activeHref="/admin/trips" pageTitle="الرحلات">
          <div>محتوى الصفحة</div>
        </AdminDrawerShell>,
      );

      const aside = document.querySelector('aside');
      expect(aside).not.toBeNull();
      expect(aside?.className).not.toContain('transition-[width]');
      expect(aside?.closest('dialog')).toBeNull();
      expect(aside?.closest('[role="dialog"]')).toBeNull();

      // 19 admin routes exist inside the desktop rail
      const desktopLinks = aside?.querySelectorAll('a') ?? [];
      expect(desktopLinks).toHaveLength(19);

      // Desktop collapse toggle updates aria-expanded
      const collapseBtn = screen.getByRole('button', { name: /طي القائمة|توسيع القائمة/ });
      expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(collapseBtn);
      expect(collapseBtn).toHaveAttribute('aria-expanded', 'false');

      // Mobile trigger opens dialog via showModal and syncs aria-expanded + aria-controls
      const mobileMenuBtn = screen.getByRole('button', { name: 'فتح قائمة الإدارة' });
      const controlsId = mobileMenuBtn.getAttribute('aria-controls');
      expect(controlsId).toBeTruthy();
      expect(mobileMenuBtn).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(mobileMenuBtn);
      expect(showModalSpy).toHaveBeenCalledTimes(1);
      expect(mobileMenuBtn).toHaveAttribute('aria-expanded', 'true');

      const dialog = document.getElementById(controlsId!) as HTMLDialogElement;
      expect(dialog?.tagName.toLowerCase()).toBe('dialog');
      expect(dialog).toHaveAttribute('open');

      // Dragging from inside sheet to outside backdrop MUST NOT close the drawer on trailing click
      const sheetNav = screen.getByRole('navigation', { name: 'تنقل الإدارة على الجوال' });
      fireEvent.pointerDown(sheetNav);
      fireEvent.pointerUp(dialog);
      fireEvent.click(dialog);
      expect(dialog).toHaveAttribute('open');
      expect(mobileMenuBtn).toHaveAttribute('aria-expanded', 'true');

      // Pure outside backdrop click closes the drawer
      fireEvent.pointerDown(dialog);
      fireEvent.pointerUp(dialog);
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(mobileMenuBtn).toHaveAttribute('aria-expanded', 'false');

      // Re-open and verify Escape (cancel event) closes it
      fireEvent.click(mobileMenuBtn);
      expect(dialog).toHaveAttribute('open');
      fireEvent(dialog, new Event('cancel', { cancelable: true }));
      expect(mobileMenuBtn).toHaveAttribute('aria-expanded', 'false');

      // Re-open and verify resize across >=1024px closes mobile dialog
      fireEvent.click(mobileMenuBtn);
      expect(dialog).toHaveAttribute('open');
      expect(mediaChangeHandlers.length).toBeGreaterThan(0);
      act(() => {
        mediaChangeHandlers.at(-1)?.({ matches: true } as MediaQueryListEvent);
      });
      expect(mobileMenuBtn).toHaveAttribute('aria-expanded', 'false');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('renders ResponsiveDataView as accessible semantic table with --col-label mobile card metadata', () => {
    interface SampleRow {
      id: string;
      plate: string;
      fare: string;
    }

    render(
      <ResponsiveDataView<SampleRow>
        caption="مركبات الأسطول"
        getRowKey={(row) => row.id}
        rows={[{ id: 'v1', plate: 'أ ب ج 4821', fare: '145.00' }]}
        columns={[
          { key: 'plate', header: 'اللوحة', primary: true, render: (r) => <Bdi mono>{r.plate}</Bdi> },
          { key: 'fare', header: 'الأجرة', numeric: true, render: (r) => <Bdi mono>{r.fare}</Bdi> },
        ]}
        renderRowActions={() => <Button size="sm">تعديل</Button>}
      />,
    );

    const region = screen.getByRole('region', { name: 'مركبات الأسطول' });
    expect(region).toHaveAttribute('tabindex', '0');

    const colHeaders = screen.getAllByRole('columnheader');
    expect(colHeaders.length).toBeGreaterThanOrEqual(2);
    const rowHeader = screen.getByRole('rowheader');
    expect(rowHeader).toHaveTextContent('أ ب ج 4821');

    const fareCell = screen.getByText('145.00').closest('td');
    expect(fareCell?.className).toContain('tabular-nums');
    expect(fareCell?.className).toContain('text-end');
    expect(fareCell?.getAttribute('data-col-label')).toBe('الأجرة');
  });

  it('renders SkeletonBlock without animate-pulse and renders Empty, Error, and Success states', () => {
    const onAction = vi.fn();
    const { container } = render(
      <div>
        <SkeletonBlock variant="card" />
        <EmptyState
          title="لا توجد رحلات"
          description="جرّب تغيير وقت المغادرة"
          actionLabel="تعديل البحث"
          onAction={onAction}
        />
        <ErrorState title="تعذر الحجز" description="تم حجز المقعد للتو" retryLabel="تحديث" onRetry={onAction} />
        <SuccessState title="تم تأكيد الحجز" description="تم تسجيل حجزك بنجاح" />
      </div>,
    );

    expect(container.innerHTML).not.toContain('animate-pulse');
    expect(container.querySelector('.skeleton-shimmer')).not.toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('تعذر الحجز');
    expect(screen.getByRole('status')).toHaveTextContent('تم تأكيد الحجز');

    fireEvent.click(screen.getByRole('button', { name: 'تعديل البحث' }));
    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));
    expect(onAction).toHaveBeenCalledTimes(2);
  });
});

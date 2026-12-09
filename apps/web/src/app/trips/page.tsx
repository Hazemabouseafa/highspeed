import { TripKind } from '@smart-fleet/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CustomerBookingPortal } from '@/components/customer/CustomerBookingPortal';
import { SkeletonBlock } from '@/components/primitives';

export const metadata: Metadata = {
  title: 'الخطوط والرحلات المتاحة | منصة الأسطول الذكي',
  description: 'استعراض مواعيد الخطوط الثابتة وحجز المقاعد والمركبات المتاحة',
};

export default function TripsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl p-6">
          <SkeletonBlock variant="card" label="جارٍ تحميل الرحلات" />
        </div>
      }
    >
      <CustomerBookingPortal
        defaultTripKind={TripKind.FIXED_ROUTE}
        pageSubtitle="الخطوط والرحلات"
        draftKey="customer-trips"
      />
    </Suspense>
  );
}

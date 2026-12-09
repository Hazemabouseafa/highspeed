import { TripKind } from '@smart-fleet/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CustomerBookingPortal } from '@/components/customer/CustomerBookingPortal';
import { SkeletonBlock } from '@/components/primitives';

export const metadata: Metadata = {
  title: 'حجز رحلة | منصة الأسطول الذكي',
  description: 'حجز الخطوط الثابتة أو طلب رحلة مرنة عبر الخريطة التفاعلية',
};

export default function BookPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl p-6">
          <SkeletonBlock variant="card" label="جارٍ تحميل بوابة الحجز" />
        </div>
      }
    >
      <CustomerBookingPortal defaultTripKind={TripKind.FIXED_ROUTE} pageSubtitle="بوابة الحجز" />
    </Suspense>
  );
}

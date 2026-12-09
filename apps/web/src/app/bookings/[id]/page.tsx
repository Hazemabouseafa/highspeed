import { Suspense } from 'react';
import { BookingDetailClient } from '@/components/customer/BookingDetailClient';
import { SkeletonBlock } from '@/components/primitives';

export default function BookingDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-5xl p-6">
          <SkeletonBlock variant="card" label="جارٍ تحميل تفاصيل الحجز" />
        </div>
      }
    >
      <BookingDetailClient />
    </Suspense>
  );
}

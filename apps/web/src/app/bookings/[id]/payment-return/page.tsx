import { Suspense } from 'react';
import { PaymentReturnClient } from '@/components/customer/PaymentReturnClient';
import { SkeletonBlock } from '@/components/primitives';

export default function PaymentReturnPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-xl p-6">
          <SkeletonBlock variant="card" label="جارٍ التحقق من حالة الدفع" />
        </div>
      }
    >
      <PaymentReturnClient />
    </Suspense>
  );
}

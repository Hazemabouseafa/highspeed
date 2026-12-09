import type { Metadata } from 'next';
import { DriverPaymentsClient } from '@/components/driver/DriverPaymentsClient';

export const metadata: Metadata = {
  title: 'التحصيل النقدي | بوابة السائق',
  description: 'تحصيل الحجوزات النقدية وتأكيد استلام المدفوعات',
};

export default function DriverPaymentsPage() {
  return <DriverPaymentsClient />;
}

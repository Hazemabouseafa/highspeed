import type { Metadata } from 'next';
import { CustomerBookingsListClient } from '@/components/customer/CustomerBookingsListClient';

export const metadata: Metadata = {
  title: 'حجوزاتي | هاي سبيد للنقل',
  description: 'متابعة حالة الحجوزات والمدفوعات وتفاصيل المواعيد',
};

export default function BookingsPage() {
  return <CustomerBookingsListClient />;
}

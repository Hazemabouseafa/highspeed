import type { Metadata } from 'next';
import { CustomerBookingsListClient } from '@/components/customer/CustomerBookingsListClient';

export const metadata: Metadata = {
  title: 'حجوزاتي وطلباتي | هاي سبيد للنقل',
  description: 'متابعة حجوزات الخطوط الثابتة والرحلات المرنة وحالة الدفع',
};

export default function BookingsPage() {
  return <CustomerBookingsListClient />;
}

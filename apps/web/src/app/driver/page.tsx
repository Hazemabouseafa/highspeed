import type { Metadata } from 'next';
import { DriverDashboardClient } from '@/components/driver/DriverDashboardClient';

export const metadata: Metadata = {
  title: 'بوابة السائق — الرحلة الحالية | منصة الأسطول الذكي',
  description: 'إدارة الرحلة الحالية، تحديث الحالة التشغيلية، وكشف الركاب',
};

export default function DriverHomePage() {
  return <DriverDashboardClient />;
}

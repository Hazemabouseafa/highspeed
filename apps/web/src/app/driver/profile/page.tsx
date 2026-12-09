import type { Metadata } from 'next';
import { DriverProfileClient } from '@/components/driver/DriverProfileClient';

export const metadata: Metadata = {
  title: 'حسابي والمركبة | بوابة السائق',
  description: 'ملف السائق، بيانات المركبة المعينة، الإشعارات، وسجل الرحلات',
};

export default function DriverProfilePage() {
  return <DriverProfileClient />;
}

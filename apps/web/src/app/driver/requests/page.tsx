import type { Metadata } from 'next';
import { DriverRequestsClient } from '@/components/driver/DriverRequestsClient';

export const metadata: Metadata = {
  title: 'طلبات الرحلات المرنة | بوابة السائق',
  description: 'استعراض وقبول طلبات الرحلات المرنة المفتوحة لحظياً',
};

export default function DriverRequestsPage() {
  return <DriverRequestsClient />;
}

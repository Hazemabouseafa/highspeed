import type { Metadata } from 'next';
import { TripsCatalogClient } from '@/components/customer/TripsCatalogClient';

export const metadata: Metadata = {
  title: 'الخطوط والرحلات المتاحة | هاي سبيد للنقل',
  description: 'استعراض مواعيد الخطوط العاملة والحجز المباشر من الرئيسية',
};

export default function TripsPage() {
  return <TripsCatalogClient />;
}

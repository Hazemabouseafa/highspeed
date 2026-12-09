import type { Metadata } from 'next';
import { AdminTripsClient } from '@/components/admin/AdminTripsClient';

export const metadata: Metadata = {
  title: 'إدارة الرحلات | لوحة الإدارة',
};

export default function AdminTripsPage() {
  return <AdminTripsClient />;
}

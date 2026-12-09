import type { Metadata } from 'next';
import { AdminBookingsClient } from '@/components/admin/AdminBookingsClient';

export const metadata: Metadata = {
  title: 'إدارة الحجوزات | لوحة الإدارة',
};

export default function AdminBookingsPage() {
  return <AdminBookingsClient />;
}

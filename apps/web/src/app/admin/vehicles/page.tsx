import type { Metadata } from 'next';
import { AdminVehiclesClient } from '@/components/admin/AdminVehiclesClient';

export const metadata: Metadata = {
  title: 'إدارة المركبات | لوحة الإدارة',
};

export default function AdminVehiclesPage() {
  return <AdminVehiclesClient />;
}

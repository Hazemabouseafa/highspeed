import type { Metadata } from 'next';
import { AdminRoutesClient } from '@/components/admin/AdminRoutesClient';

export const metadata: Metadata = {
  title: 'إدارة الخطوط الثابتة | لوحة الإدارة',
};

export default function AdminRoutesPage() {
  return <AdminRoutesClient />;
}

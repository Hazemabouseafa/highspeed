import type { Metadata } from 'next';
import { AdminDriversClient } from '@/components/admin/AdminDriversClient';

export const metadata: Metadata = {
  title: 'إدارة السائقين | لوحة الإدارة',
};

export default function AdminDriversPage() {
  return <AdminDriversClient />;
}

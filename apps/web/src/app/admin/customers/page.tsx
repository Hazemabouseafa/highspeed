import type { Metadata } from 'next';
import { AdminCustomersClient } from '@/components/admin/AdminCustomersClient';

export const metadata: Metadata = {
  title: 'إدارة العملاء | لوحة الإدارة',
};

export default function AdminCustomersPage() {
  return <AdminCustomersClient />;
}

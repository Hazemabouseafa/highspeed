import type { Metadata } from 'next';
import { AdminRolesClient } from '@/components/admin/AdminRolesClient';

export const metadata: Metadata = {
  title: 'الأدوار والصلاحيات | لوحة الإدارة',
};

export default function AdminRolesPage() {
  return <AdminRolesClient />;
}

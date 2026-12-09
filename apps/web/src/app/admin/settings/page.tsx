import type { Metadata } from 'next';
import { AdminSettingsClient } from '@/components/admin/AdminSettingsClient';

export const metadata: Metadata = {
  title: 'إعدادات المنصة | لوحة الإدارة',
};

export default function AdminSettingsPage() {
  return <AdminSettingsClient />;
}

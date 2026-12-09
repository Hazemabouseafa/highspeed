import type { Metadata } from 'next';
import { AdminNotificationsClient } from '@/components/admin/AdminNotificationsClient';

export const metadata: Metadata = {
  title: 'إدارة الإشعارات | لوحة الإدارة',
};

export default function AdminNotificationsPage() {
  return <AdminNotificationsClient />;
}

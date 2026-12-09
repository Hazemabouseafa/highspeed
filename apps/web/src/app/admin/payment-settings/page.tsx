import type { Metadata } from 'next';
import { AdminPaymentSettingsClient } from '@/components/admin/AdminPaymentSettingsClient';

export const metadata: Metadata = {
  title: 'إعدادات بوابات الدفع | لوحة الإدارة',
};

export default function AdminPaymentSettingsPage() {
  return <AdminPaymentSettingsClient />;
}

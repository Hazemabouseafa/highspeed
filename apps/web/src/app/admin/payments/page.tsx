import type { Metadata } from 'next';
import { AdminPaymentsClient } from '@/components/admin/AdminPaymentsClient';

export const metadata: Metadata = {
  title: 'المدفوعات والتحصيل | لوحة الإدارة',
};

export default function AdminPaymentsPage() {
  return <AdminPaymentsClient />;
}

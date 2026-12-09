import type { Metadata } from 'next';
import { AdminReportsClient } from '@/components/admin/AdminReportsClient';

export const metadata: Metadata = {
  title: 'التقارير التشغيلية والمالية | لوحة الإدارة',
};

export default function AdminReportsPage() {
  return <AdminReportsClient />;
}

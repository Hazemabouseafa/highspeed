import type { Metadata } from 'next';
import { AdminGpsIntegrationClient } from '@/components/admin/AdminGpsIntegrationClient';

export const metadata: Metadata = {
  title: 'تكامل تتبع GPS | لوحة الإدارة',
};

export default function AdminGpsIntegrationPage() {
  return <AdminGpsIntegrationClient />;
}

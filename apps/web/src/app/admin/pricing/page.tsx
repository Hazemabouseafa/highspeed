import type { Metadata } from 'next';
import { AdminPricingClient } from '@/components/admin/AdminPricingClient';

export const metadata: Metadata = {
  title: 'التسعير وخوارزمية المطابقة | لوحة الإدارة',
};

export default function AdminPricingPage() {
  return <AdminPricingClient />;
}

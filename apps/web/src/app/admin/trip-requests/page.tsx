import type { Metadata } from 'next';
import { AdminTripRequestsClient } from '@/components/admin/AdminTripRequestsClient';

export const metadata: Metadata = {
  title: 'طلبات الرحلات الخاصة | لوحة الإدارة',
};

export default function AdminTripRequestsPage() {
  return <AdminTripRequestsClient />;
}

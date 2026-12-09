import type { Metadata } from 'next';
import { AdminRouteStopsClient } from '@/components/admin/AdminRouteStopsClient';

export const metadata: Metadata = {
  title: 'إدارة نقاط التوقف | لوحة الإدارة',
};

export default function AdminRouteStopsPage() {
  return <AdminRouteStopsClient />;
}
